import { createServer, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { RedisConnection } from '../redis/redisConnection.js';
import { newsArticle } from '../test/fakeNewsSource.js';
import { FaultyProxy } from '../test/faultyProxy.js';
import { RedisNewsCache } from './redisNewsCache.js';

const NOW = Date.parse('2026-11-16T15:00:00Z');
const opened: RedisConnection[] = [];
let warnings: string[] = [];

const log = {
  info: () => undefined,
  warn: (...args: unknown[]) => {
    warnings.push(String(args.at(-1)));
  },
} as never;

function connect(
  url: string,
  options: ConstructorParameters<typeof RedisConnection>[1] = {},
): RedisConnection {
  const redis = new RedisConnection(url, options);
  opened.push(redis);
  redis.start(log);
  return redis;
}

afterEach(() => {
  for (const redis of opened.splice(0)) redis.close();
  warnings = [];
});

describe('RedisNewsCache', () => {
  it('keeps articles in Redis for the given time, readable by a fresh cache', async () => {
    const redis = connect(inject('redisUrl'));
    await vi.waitFor(() => {
      expect(redis.ready).toBe(true);
    });
    const articles = [newsArticle(NOW, { symbols: ['AAPL'] })];
    await new RedisNewsCache(redis).set('news:test:roundtrip', articles, 500);

    // ** A new cache has an empty memory copy, so this read can only come from Redis.
    expect(await new RedisNewsCache(redis).get('news:test:roundtrip')).toEqual(articles);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await new RedisNewsCache(redis).get('news:test:roundtrip')).toBeNull();
  });

  it('ignores cached data it cannot read', async () => {
    const redis = connect(inject('redisUrl'));
    await vi.waitFor(() => {
      expect(redis.ready).toBe(true);
    });
    await redis.set('news:test:broken', '{"not":"a list"}', 10_000);
    expect(await new RedisNewsCache(redis).get('news:test:broken')).toBeNull();
  });

  it('answers from memory while Redis is unreachable, and warns once', async () => {
    const redis = connect('redis://127.0.0.1:1', { maxAttempts: 2, recoveryDelayMs: 60_000 });
    const cache = new RedisNewsCache(redis);
    const articles = [newsArticle(NOW)];
    await cache.set('news:test:offline', articles, 10_000);
    expect(await cache.get('news:test:offline')).toEqual(articles);
    await vi.waitFor(() => {
      expect(warnings).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(warnings).toEqual(['Redis is unavailable; caching in memory until it is back']);
    expect(redis.ready).toBe(false);
  });
});

describe('RedisNewsCache during an outage', () => {
  let proxy: FaultyProxy;
  let redis: RedisConnection;
  let cache: RedisNewsCache;
  const articles = [newsArticle(NOW, { symbols: ['MSFT'] })];

  beforeEach(async () => {
    proxy = await FaultyProxy.start(inject('redisUrl'));
    redis = connect(proxy.url);
    await vi.waitFor(() => {
      expect(redis.ready).toBe(true);
    });
    cache = new RedisNewsCache(redis);
    await cache.set('news:test:outage', articles, 60_000);
  });

  afterEach(async () => {
    await proxy.cut();
  });

  it('answers from memory while Redis is gone, and uses it again once it is back', async () => {
    await proxy.cut();
    await vi.waitFor(() => {
      expect(redis.ready).toBe(false);
    });
    expect(await cache.get('news:test:outage')).toEqual(articles);
    expect(warnings).toEqual(['Redis is unavailable; caching in memory until it is back']);

    await proxy.restore();
    await vi.waitFor(
      () => {
        expect(redis.ready).toBe(true);
      },
      { timeout: 5_000 },
    );
    // ** A new cache has an empty memory copy, so this read can only come from Redis.
    expect(await new RedisNewsCache(redis).get('news:test:outage')).toEqual(articles);
  });

  it('answers from memory while Redis is frozen', async () => {
    proxy.freeze();
    const started = Date.now();
    expect(await cache.get('news:test:outage')).toEqual(articles);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('closes at once while a frozen Redis still owes an answer', async () => {
    proxy.freeze();
    const pending = redis.get('news:test:outage');
    redis.close();
    await expect(pending).rejects.toThrow();
    expect(redis.ready).toBe(false);
  });
});

describe('RedisConnection', () => {
  it('closes cleanly and leaves no retry behind', async () => {
    const redis = connect('redis://127.0.0.1:1', { maxAttempts: 1, recoveryDelayMs: 60_000 });
    await vi.waitFor(() => {
      expect(warnings).toHaveLength(1);
    });
    redis.close();
    expect(redis.ready).toBe(false);
  });
});

describe('RedisConnection recovery', () => {
  it('connects again after it stopped retrying', async () => {
    let connections = 0;
    // ** A server that accepts and drops every connection, so the client exhausts its attempts.
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      connect(`redis://127.0.0.1:${String(port)}`, { maxAttempts: 1, recoveryDelayMs: 50 });
      await vi.waitFor(
        () => {
          expect(connections).toBeGreaterThanOrEqual(5);
        },
        { timeout: 5_000 },
      );
      expect(warnings).toEqual(['Redis is unavailable; caching in memory until it is back']);
    } finally {
      for (const redis of opened.splice(0)) redis.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
