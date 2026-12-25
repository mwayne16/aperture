import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  NOTIFICATION_CLICK_CHANNEL,
  NOTIFY_CHANNEL,
  type DesktopBridge,
  type NotificationClick,
} from './bridge';
import { SERVER_URL_ARGUMENT } from './serverUrl';

// Runs sandboxed with context isolation: the renderer sees only this plain object, never Node or Electron.
const bridge: DesktopBridge = {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  serverUrl:
    process.argv.find((arg) => arg.startsWith(SERVER_URL_ARGUMENT))?.slice(SERVER_URL_ARGUMENT.length) ??
    null,
  notify(notification) {
    ipcRenderer.send(NOTIFY_CHANNEL, notification);
  },
  onNotificationClick(listener) {
    // ** The renderer gets the click, never the IPC event, which would expose the sender.
    const handler = (_event: IpcRendererEvent, click: NotificationClick) => {
      listener(click);
    };
    ipcRenderer.on(NOTIFICATION_CLICK_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(NOTIFICATION_CLICK_CHANNEL, handler);
    };
  },
};

contextBridge.exposeInMainWorld('aperture', bridge);
