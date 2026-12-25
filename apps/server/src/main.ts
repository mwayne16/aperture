// Decorator metadata must be available before any DTO, entity or config class is defined.
import 'reflect-metadata';
import { buildApp } from './app.js';
import type { AppConfig } from './config/appConfig.js';
import { ConfigError, describeConfig, loadConfig } from './config/loadConfig.js';
import { createDataSource } from './db/dataSource.js';
import { closeDatabase, openDatabase } from './db/database.js';
import { describeDatabaseError } from './db/errors.js';
import { describeListenError } from './http/listenErrors.js';
import { createMarketDataSources } from './marketData/createProvider.js';
import { RedisNewsCache } from './news/redisNewsCache.js';
import { RedisConnection } from './redis/redisConnection.js';
import { closeInOrder } from './resilience/closeInOrder.js';

/** Within the time Windows gives a closed console window, and Docker a stopped container. */
const SHUTDOWN_LIMIT_MS = 8_000;

function readConfig(): AppConfig {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(
      ['The server configuration is invalid:', ...error.problems.map((problem) => `  - ${problem}`)].join(
        '\n',
      ) + '\nSet these in the repository .env file (see .env.example) or the environment.',
    );
    process.exit(1);
  }
}

const config = readConfig();
const dataSource = createDataSource(config.databaseUrl);
const { marketData, news } = createMarketDataSources(config);
const redis = new RedisConnection(config.redisUrl);
const app = buildApp({ config, dataSource, marketData, news, newsCache: new RedisNewsCache(redis), redis });
// ** Redis only holds caches, so it connects in the background and startup never waits for it.
redis.start(app.log);

/** Finishes requests, closes every connection and exits. */
async function shutDown(): Promise<never> {
  const steps = [
    () => app.close(),
    () => closeDatabase(dataSource),
    () => {
      redis.close();
    },
  ];
  const clean = await closeInOrder(steps, { limitMs: SHUTDOWN_LIMIT_MS, log: app.log });
  process.exit(clean ? 0 : 1);
}

// ** SIGHUP is a closed terminal window. Each signal is handled once, so a second Ctrl+C stops at once.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    void shutDown();
  });
}

try {
  await openDatabase(dataSource, app.log);
} catch (error) {
  app.log.fatal(
    `Could not open the database: ${describeDatabaseError(error)}. Check that PostgreSQL is running ` +
      '(docker compose up -d) and that .env has the password it was created with.',
  );
  process.exit(1);
}

try {
  await app.listen({ host: config.serverHost, port: config.serverPort });
} catch (error) {
  app.log.fatal(describeListenError(error, config.serverHost, config.serverPort));
  process.exit(1);
}
app.log.info(describeConfig(config));
if (marketData === null) {
  app.log.warn(
    'Market data is off: set ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY in .env (paper-trading keys), then start the server again.',
  );
}
