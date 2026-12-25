import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  Notification,
  protocol,
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type WebContents,
} from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NOTIFICATION_CLICK_CHANNEL, NOTIFY_CHANNEL, type DesktopNotification } from './bridge';
import { createReloadLimit } from './crashRecovery';
import { isAppUrl, isExternalWebUrl, isPopOutUrl } from './navigation';
import { parseNotification } from './notifications';
import { APP_DOCUMENT_URL, APP_SCHEME, rendererFile } from './rendererFiles';
import { parseServerUrl, SERVER_URL_ARGUMENT } from './serverUrl';

/**
 * Electron main process: owns the windows and locks down what their pages may do. The renderer is a
 * plain web app with no Node access; it talks to the backend over HTTP and WebSocket and reaches the
 * desktop only through the small preload bridge.
 */

const DEV_RENDERER_URL = process.env.ELECTRON_RENDERER_URL;
const APP_URL = DEV_RENDERER_URL ?? APP_DOCUMENT_URL;
const RENDERER_FOLDER = fileURLToPath(new URL('../renderer', import.meta.url));
const PRELOAD_PATH = fileURLToPath(new URL('../preload/preload.cjs', import.meta.url));

const SERVER_URL = parseServerUrl(process.env.APERTURE_SERVER_URL);
if (process.env.APERTURE_SERVER_URL && SERVER_URL === null) {
  console.warn('APERTURE_SERVER_URL must be an http address on this computer. Using the default server.');
}

/** Turns the smoke test on (see runSmokeTest) and names a folder for its settings, so it can't touch the user's. */
const SMOKE_TEST_FOLDER = process.env.APERTURE_SMOKE_TEST;
if (SMOKE_TEST_FOLDER) app.setPath('userData', SMOKE_TEST_FOLDER);

/** Shared by the main window and pop-outs, so a pop-out is never less locked down than its opener. */
const WINDOW_OPTIONS: BrowserWindowConstructorOptions = {
  width: 1440,
  height: 900,
  minWidth: 960,
  minHeight: 640,
  title: 'Aperture',
  // ** Alt shows the menu. Its shortcuts, such as zoom and full screen, work either way.
  autoHideMenuBar: true,
  backgroundColor: '#0b0f14',
  show: false,
  webPreferences: {
    preload: PRELOAD_PATH,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    additionalArguments: SERVER_URL === null ? [] : [`${SERVER_URL_ARGUMENT}${SERVER_URL}`],
  },
};

// ** Must run before the app is ready. A standard, secure scheme gets a real origin, storage and fetch.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

/** Serves the built renderer's own files, and nothing else, on the app's scheme. */
function serveRenderer(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = rendererFile(request.url, RENDERER_FOLDER);
    if (file === null) return new Response(null, { status: 404 });
    return await net.fetch(pathToFileURL(file).href).catch(() => new Response(null, { status: 404 }));
  });
}

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow(WINDOW_OPTIONS);
  mainWindow = window;
  window.once('ready-to-show', () => {
    window.show();
  });
  void window.loadURL(APP_URL);
  return window;
}

function bringForward(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.focus();
}

/** Brings the main window forward, or opens it again when only pop-outs are left. */
function showMainWindow(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) createMainWindow();
  else bringForward(mainWindow);
}

/**
 * Every page, including pop-outs, may only show the app itself. App pop-out routes open as native
 * windows with the same settings, web links open in the system browser, and everything else is blocked.
 */
function hardenContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    recoverFromCrashes(contents);
    contents.setWindowOpenHandler(({ url }) => {
      if (isPopOutUrl(url, APP_URL)) return { action: 'allow', overrideBrowserWindowOptions: WINDOW_OPTIONS };
      if (isExternalWebUrl(url) && !isAppUrl(url, APP_URL)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    // Pop-outs inherit `show: false`, so each one appears once its page is ready, like the main window.
    contents.on('did-create-window', (child) => {
      child.once('ready-to-show', () => {
        child.show();
      });
    });
    contents.on('will-navigate', (event, url) => {
      if (isAppUrl(url, APP_URL)) return;
      event.preventDefault();
      if (isExternalWebUrl(url)) void shell.openExternal(url);
    });
  });
  // The app needs no camera, microphone, location or other browser permissions.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
}

/** Asks what to do with a window that keeps crashing. */
async function offerReload(window: BrowserWindow): Promise<void> {
  const { response } = await dialog.showMessageBox(window, {
    type: 'error',
    title: 'Aperture',
    message: 'This window keeps crashing.',
    detail: 'Your watchlist and alerts are saved. Reload to try again, or close the window.',
    buttons: ['Reload', 'Close window'],
    defaultId: 0,
    cancelId: 1,
  });
  if (window.isDestroyed()) return;
  if (response === 0) window.webContents.reload();
  else window.destroy();
}

/** Reloads a window whose page process died. Without this it would stay blank until the app restarts. */
function recoverFromCrashes(contents: WebContents): void {
  const mayReload = createReloadLimit();
  contents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit') return;
    console.warn(`A window's page process stopped (${reason}).`);
    // ** Wait until Electron has finished handling the crash; the window may be closing too.
    setImmediate(() => {
      const window = contents.isDestroyed() ? null : BrowserWindow.fromWebContents(contents);
      if (window === null) return;
      if (mayReload()) contents.reload();
      else void offerReload(window);
    });
  });
}

/**
 * Windows shows notifications only for an app with an App User Model ID that matches a Start Menu
 * shortcut. The installer must create its shortcut with this id; a development run uses Electron's own
 * executable, which shows notifications once it is pinned to the Start Menu.
 */
const APP_USER_MODEL_ID = 'com.aperture.desktop';

/** Notifications already asked for. Every open window hears about a trigger, but it is shown once. */
const handled = new Set<string>();
const MAX_HANDLED = 200;

/** Notifications still on screen. Holding them keeps their click handlers alive; the oldest go first. */
const onScreen = new Set<Notification>();
const MAX_ON_SCREEN = 20;

function dropOldest<T>(items: Set<T>, max: number): void {
  for (const oldest of items) {
    if (items.size <= max) break;
    items.delete(oldest);
  }
}

interface NotificationPolicy {
  /** True while an app window has focus; the app then shows its own toast instead. */
  appHasFocus(): boolean;
  /** Puts the notification on screen and calls `onClick` when the user clicks it. */
  present(notification: DesktopNotification, onClick: () => void): void;
}

function presentNative(request: DesktopNotification, onClick: () => void): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title: request.title, body: request.body });
  const forget = () => onScreen.delete(notification);
  notification.on('click', () => {
    forget();
    onClick();
  });
  notification.on('close', forget);
  notification.on('failed', (_event, error) => {
    forget();
    console.warn(`A desktop notification could not be shown: ${error}`);
  });
  onScreen.add(notification);
  dropOldest(onScreen, MAX_ON_SCREEN);
  notification.show();
}

/**
 * Shows the notifications the renderer asks for. Requests are accepted only from the app's own pages and
 * checked field by field. A click brings the asking window forward and tells it which notification it was,
 * so it can open the stock page.
 */
function handleNotifications(policy: NotificationPolicy): void {
  ipcMain.on(NOTIFY_CHANNEL, (event, payload: unknown) => {
    if (!isAppUrl(event.senderFrame?.url ?? '', APP_URL)) return;
    const request = parseNotification(payload);
    if (request === null || handled.has(request.id)) return;
    handled.add(request.id);
    dropOldest(handled, MAX_HANDLED);
    if (policy.appHasFocus()) return;
    const window = BrowserWindow.fromWebContents(event.sender);
    policy.present(request, () => {
      if (!window || window.isDestroyed()) return;
      bringForward(window);
      window.webContents.send(NOTIFICATION_CLICK_CHANNEL, { id: request.id, symbol: request.symbol });
    });
  });
}

/** What the smoke test reads from the renderer. */
interface RendererProbe {
  rootChildren: number;
  bridgePlatform: string | null;
  /** The connection label in the top bar. */
  connection: string | null;
}

const PROBE_SCRIPT = `({
  rootChildren: document.getElementById('root')?.childElementCount ?? 0,
  bridgePlatform: window.aperture?.platform ?? null,
  connection: document.querySelector('.shell-connection')?.textContent ?? null,
})`;

/** Asks for one valid notification twice, as two windows would, and for a malformed one. */
const NOTIFY_SCRIPT = `(() => {
  window.aperture.notify({ id: 'smoke:valid', title: 'Smoke test', body: '', symbol: 'MSFT' });
  window.aperture.notify({ id: 'smoke:valid', title: 'Smoke test', body: '', symbol: 'MSFT' });
  window.aperture.notify({ id: 'smoke:invalid', title: 'Smoke test', body: '', symbol: 'not a symbol' });
  return true;
})()`;

const POP_OUT_SCRIPT = `window.open(location.href.split('#')[0] + '#/window/symbol/AAPL', 'aperture-smoke', 'popup') !== null`;

/** Whether the window shows the app. A page whose process is gone refuses the question. */
async function hasContent(window: BrowserWindow): Promise<boolean> {
  try {
    return ((await window.webContents.executeJavaScript(PROBE_SCRIPT)) as RendererProbe).rootChildren > 0;
  } catch {
    return false;
  }
}

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * `APERTURE_SMOKE_TEST` loads the app and checks that the UI rendered without console errors, the
 * preload bridge is present, the app connected to the server (scripts/smoke.mjs runs a stand-in for it), a
 * notification request makes the round trip (a repeated one is shown once, the malformed one is refused,
 * and clicking the valid one opens its stock page), a pop-out opens as a second window, and both windows
 * come back after a crash. It exits with 0 on success, so a script can prove a build works without a person
 * watching.
 */
function runSmokeTest(window: BrowserWindow, presented: readonly DesktopNotification[]): void {
  const errors: string[] = [];
  window.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message);
  });
  window.webContents.once('did-finish-load', () => {
    void (async () => {
      await wait(2000);
      const probe = (await window.webContents.executeJavaScript(PROBE_SCRIPT)) as RendererProbe;
      await window.webContents.executeJavaScript(NOTIFY_SCRIPT);
      await wait(500);
      const hash = (await window.webContents.executeJavaScript('location.hash')) as string;
      const opened = (await window.webContents.executeJavaScript(POP_OUT_SCRIPT, true)) as boolean;
      await wait(1500);
      const windows = BrowserWindow.getAllWindows().length;
      // ** A pop-out shares its opener's page process, so this takes both windows down.
      window.webContents.forcefullyCrashRenderer();
      await wait(3000);
      const recovered = await Promise.all(BrowserWindow.getAllWindows().map(hasContent));
      const failures = [
        probe.rootChildren > 0 ? null : 'the UI did not render',
        probe.bridgePlatform === process.platform ? null : 'the preload bridge is missing',
        probe.connection?.startsWith('Connected')
          ? null
          : `the server connection reads "${probe.connection ?? 'nothing'}"`,
        presented.map((n) => n.id).join() === 'smoke:valid'
          ? null
          : `notifications presented: ${presented.map((n) => n.id).join() || 'none'}`,
        hash === '#/symbol/MSFT' ? null : `a notification click opened ${hash || 'nothing'}`,
        opened && windows === 2 ? null : `the pop-out did not open (${String(windows)} windows)`,
        recovered.length === windows && recovered.every(Boolean)
          ? null
          : 'a window stayed blank after a crash',
        ...errors.map((error) => `console error: ${error}`),
      ].filter((failure) => failure !== null);
      console.log(failures.length === 0 ? 'Smoke test passed.' : `Smoke test failed: ${failures.join('; ')}`);
      app.exit(failures.length === 0 ? 0 : 1);
    })();
  });
}

function start(): void {
  serveRenderer();
  hardenContents();
  if (SMOKE_TEST_FOLDER) {
    // ** The smoke test records notifications and clicks them at once instead of showing them.
    const presented: DesktopNotification[] = [];
    handleNotifications({
      appHasFocus: () => false,
      present: (notification, onClick) => {
        presented.push(notification);
        onClick();
      },
    });
    runSmokeTest(createMainWindow(), presented);
  } else {
    app.setAppUserModelId(app.isPackaged ? APP_USER_MODEL_ID : process.execPath);
    handleNotifications({
      appHasFocus: () => BrowserWindow.getFocusedWindow() !== null,
      present: presentNative,
    });
    createMainWindow();
  }

  app.on('second-instance', showMainWindow);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ** Starting the installed app again shows the running one, because two would share one settings folder. A
// development run may overlap with the next, as electron-vite replaces it after every change.
if (!app.isPackaged || app.requestSingleInstanceLock()) void app.whenReady().then(start);
else app.quit();
