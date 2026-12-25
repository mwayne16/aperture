import type { HealthResponse } from '@aperture/shared/health';
import { REALTIME_PATH } from '@aperture/shared/realtime';
import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { openTestDatabase } from './test/database.js';
import { FaultyProxy } from './test/faultyProxy.js';
import { RealtimeTestClient } from './test/realtimeClient.js';

const SERVER_FOLDER = fileURLToPath(new URL('..', import.meta.url));
const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

/** Windows can't deliver a signal that a process handles, so the test asks and the server raises it itself. */
const RAISE_SIGNALS = 'data:text/javascript,process.on("message",(signal)=>process.emit(signal))';

interface ServerProcess {
  child: ChildProcess;
  /** Everything the process printed so far. */
  output(): string;
  exitCode: Promise<number | null>;
}

const running: ServerProcess[] = [];

/** Runs the built server as its own process, on the tests' database and Redis and without provider keys. */
function run(settings: Record<string, string>): ServerProcess {
  let printed = '';
  const child = fork(MAIN, [], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_URL: inject('databaseUrl'),
      REDIS_URL: inject('redisUrl'),
      ALPACA_API_KEY_ID: '',
      ALPACA_API_SECRET_KEY: '',
      ...settings,
    },
    execArgv: ['--import', RAISE_SIGNALS],
    silent: true,
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (data: Buffer) => {
      printed += data.toString('utf8');
    });
  }
  const server = {
    child,
    output: () => printed,
    exitCode: new Promise<number | null>((resolve) => child.once('close', resolve)),
  };
  running.push(server);
  return server;
}

/** A port nothing listens on, or one that a listener keeps busy until the returned function is called. */
async function reservePort(): Promise<{ port: number; release: () => Promise<void> }> {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  return {
    port: (listener.address() as AddressInfo).port,
    release: () =>
      new Promise((resolve) => {
        listener.close(() => {
          resolve();
        });
      }),
  };
}

async function freePort(): Promise<number> {
  const { port, release } = await reservePort();
  await release();
  return port;
}

/** Waits until the server answers, and returns what it says about itself. */
function healthOf(port: number): Promise<HealthResponse> {
  return vi.waitFor(
    async () => {
      const response = await fetch(`http://127.0.0.1:${String(port)}/health`);
      expect(response.status).toBe(200);
      return (await response.json()) as HealthResponse;
    },
    { timeout: 20_000, interval: 100 },
  );
}

beforeAll(async () => {
  // ** These tests run the compiled server, so compile it first; this takes a second when nothing changed.
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  const build = spawnSync(process.execPath, [tsc, '-b', 'tsconfig.build.json'], { cwd: SERVER_FOLDER });
  if (build.status !== 0) throw new Error(`The server did not compile:\n${build.stdout.toString()}`);
  await (await openTestDatabase()).destroy();
});

afterEach(async () => {
  for (const { child, exitCode } of running.splice(0)) {
    child.kill();
    await exitCode;
  }
});

describe('the server process', { timeout: 30_000 }, () => {
  it('starts, and on Ctrl+C says goodbye to the app and exits with 0', async () => {
    const port = await freePort();
    const server = run({ SERVER_PORT: String(port) });
    expect(await healthOf(port)).toMatchObject({ status: 'ok', database: 'up' });
    const app = await RealtimeTestClient.open(`ws://127.0.0.1:${String(port)}${REALTIME_PATH}`);

    server.child.send('SIGINT');
    expect(await server.exitCode).toBe(0);
    // ** 1006 would mean the connection broke off because the process died.
    await vi.waitFor(() => {
      expect(app.closeCode).not.toBeNull();
    });
    expect(app.closeCode).not.toBe(1006);
  });

  it('stops within its time limit when the database no longer answers', async () => {
    const proxy = await FaultyProxy.start(inject('databaseUrl'));
    const port = await freePort();
    const server = run({ SERVER_PORT: String(port), DATABASE_URL: proxy.url });
    await healthOf(port);
    proxy.freeze();
    // ** A request that waits for the database, which a graceful stop would wait for too.
    const waiting = fetch(`http://127.0.0.1:${String(port)}/watchlist`).catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const asked = Date.now();
    server.child.send('SIGINT');
    expect(await server.exitCode).toBe(1);
    expect(Date.now() - asked).toBeLessThan(12_000);
    expect(server.output()).toContain('Some connections did not close in time; stopping anyway');
    await waiting;
    await proxy.cut();
  });

  it('explains that its port is taken and exits with 1', async () => {
    const { port, release } = await reservePort();
    const server = run({ SERVER_PORT: String(port) });
    expect(await server.exitCode).toBe(1);
    await release();
    expect(server.output()).toContain(`Port ${String(port)} is already in use`);
    expect(server.output()).not.toContain('EADDRINUSE');
  });

  it('lists what is wrong with its settings, without their values, and exits with 1', async () => {
    const server = run({ SERVER_PORT: '99999', DATABASE_URL: 'mysql://user:hunter2@localhost/app' });
    expect(await server.exitCode).toBe(1);
    expect(server.output()).toContain('SERVER_PORT must not be greater than 65535');
    expect(server.output()).toContain('DATABASE_URL must be a URL');
    expect(server.output()).not.toContain('hunter2');
  });
});
