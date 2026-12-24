import type { ApiErrorBody } from '@aperture/shared/errors';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDataSource } from '../db/dataSource.js';
import { testConfig } from '../test/database.js';

let app: FastifyInstance;

beforeEach(() => {
  // ** Never opened: these requests are answered before anything reads the database.
  const dataSource = createDataSource(testConfig.databaseUrl);
  app = buildApp({ config: testConfig, dataSource, marketData: null }, { logger: false });
});

afterEach(() => app.close());

describe('origin policy', () => {
  it.each(['http://localhost:5173', 'http://127.0.0.1:5173', 'app://aperture'])(
    'lets the app at %s read answers, errors included',
    async (origin) => {
      const ok = await app.inject({ url: '/market-data/status', headers: { origin } });
      expect([ok.statusCode, ok.headers['access-control-allow-origin']]).toEqual([200, origin]);
      const missing = await app.inject({ url: '/nowhere', headers: { origin } });
      expect([missing.statusCode, missing.headers['access-control-allow-origin']]).toEqual([404, origin]);
      const invalid = await app.inject({ url: '/quotes', headers: { origin } });
      expect([invalid.statusCode, invalid.headers['access-control-allow-origin']]).toEqual([400, origin]);
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'answers the browser asking whether it may %s',
    async (method) => {
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/alerts',
        headers: {
          origin: 'app://aperture',
          'access-control-request-method': method,
          'access-control-request-headers': 'content-type',
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-methods']).toContain(method);
    },
  );

  it.each(['https://example.com', 'http://localhost:3000', 'null', 'file://'])(
    'refuses a page from %s, for reads and writes, and gives its preflight no permission',
    async (origin) => {
      for (const method of ['GET', 'POST'] as const) {
        const refused = await app.inject({ method, url: '/watchlist/symbols', headers: { origin } });
        expect(refused.statusCode).toBe(403);
        expect(refused.json<ApiErrorBody>().error.code).toBe('FORBIDDEN');
        expect(refused.headers['access-control-allow-origin']).toBeUndefined();
      }
      const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/watchlist/symbols',
        headers: { origin, 'access-control-request-method': 'POST' },
      });
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    },
  );

  it('accepts clients that are not web pages, which send no origin', async () => {
    expect((await app.inject({ url: '/market-data/status' })).statusCode).toBe(200);
  });
});
