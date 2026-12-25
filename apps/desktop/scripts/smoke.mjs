/**
 * Launches the built desktop app (run `npm run build` first), or the packaged program whose path is given, in
 * smoke-test mode against a stand-in for the server. Exits with 0 when the app passed its own checks and reached
 * the server from its real origin over both HTTP and the WebSocket. A stuck app is killed after 30 seconds.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import electronPath from 'electron';
import { WebSocketServer } from 'ws';

const TIMEOUT_MS = 30_000;
/** Must match the packaged app's entry in the server's origin policy (apps/server/src/http/origins.ts). */
const APP_ORIGIN = 'app://aperture';

const channel = { state: 'idle', reconnectAttempt: 0, error: null, lastMessageAt: null, streamed: [] };
const status = {
  configured: true,
  feedName: 'Smoke feed',
  delayed: false,
  stocks: channel,
  crypto: channel,
  polled: [],
  lastPollAt: null,
  pollError: null,
};
const instrument = { symbol: 'MSFT', name: 'Microsoft', exchange: 'NASDAQ', assetClass: 'stock' };

/** Just enough of the API for every page the smoke test opens to load without errors. */
function answer(path) {
  if (path === '/watchlist') return { symbols: ['MSFT'], updatedAt: new Date().toISOString() };
  if (path === '/alerts') return { alerts: [] };
  if (path === '/alerts/events') return { events: [] };
  if (path === '/quotes') return { quotes: [] };
  if (path === '/sparklines') return { sparklines: [] };
  if (path === '/news') return { news: [] };
  if (path === '/movers')
    return { gainers: [], losers: [], mostActive: [], asOf: Date.now(), simulated: false };
  if (path.endsWith('/history')) {
    return { symbol: 'MSFT', range: '1D', timeframe: '5Min', bars: [], truncated: false, simulated: false };
  }
  return path.startsWith('/instruments/') ? instrument : null;
}

const httpOrigins = new Set();
const socketOrigins = new Set();
const socketMessages = [];

const server = createServer((request, response) => {
  httpOrigins.add(request.headers.origin);
  const body = answer(new URL(request.url, 'http://localhost').pathname);
  response.writeHead(body === null ? 404 : 200, {
    'Access-Control-Allow-Origin': APP_ORIGIN,
    'Content-Type': 'application/json',
  });
  response.end(JSON.stringify(body));
});
new WebSocketServer({ server, path: '/realtime' }).on('connection', (socket, request) => {
  socketOrigins.add(request.headers.origin);
  socket.on('message', (data) => socketMessages.push(JSON.parse(data.toString())));
  socket.send(JSON.stringify({ type: 'status', status }));
});
await new Promise((resolve) => {
  server.listen(0, '127.0.0.1', resolve);
});

const settingsFolder = mkdtempSync(join(tmpdir(), 'aperture-smoke-'));
const env = {
  ...process.env,
  APERTURE_SMOKE_TEST: settingsFolder,
  APERTURE_SERVER_URL: `http://127.0.0.1:${server.address().port}`,
};
// Electron started as plain Node would skip the app entirely.
delete env.ELECTRON_RUN_AS_NODE;

const packagedApp = process.argv[2];
const [program, args] = packagedApp ? [resolve(packagedApp), []] : [electronPath, ['.']];
const child = spawn(program, args, { cwd: new URL('..', import.meta.url), env, stdio: 'inherit' });

const timer = setTimeout(() => {
  console.error(`Smoke test timed out after ${TIMEOUT_MS / 1000}s.`);
  child.kill();
  process.exit(1);
}, TIMEOUT_MS);

child.on('exit', (code) => {
  clearTimeout(timer);
  const failures = [
    [...httpOrigins].join() === APP_ORIGIN
      ? null
      : `HTTP requests came from ${[...httpOrigins].join() || 'nowhere'}`,
    [...socketOrigins].join() === APP_ORIGIN
      ? null
      : `WebSockets came from ${[...socketOrigins].join() || 'nowhere'}`,
    socketMessages.some((m) => m.type === 'subscribe' && m.symbols.includes('MSFT'))
      ? null
      : 'no subscription arrived',
    socketMessages.some((m) => m.type === 'focus' && m.symbol === 'MSFT')
      ? null
      : 'the open page was not sent',
  ].filter((failure) => failure !== null);
  if (failures.length > 0) console.error(`Server side of the smoke test failed: ${failures.join('; ')}`);
  rmSync(settingsFolder, { recursive: true, force: true, maxRetries: 5 });
  process.exit(code === 0 && failures.length === 0 ? 0 : 1);
});
