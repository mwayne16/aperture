# Aperture

A desktop app for **monitoring and analysing** US stocks, ETFs and crypto: a watchlist with live
prices, charts, price alerts and market news. Aperture never places orders or executes trades; Buy and
Sell on alerts are labels only.

The app shows real market data and news from Alpaca, served by its own backend (see
[Market data](#market-data) and [News](#news)). A separate demo mode runs on simulated data that is labelled
as such everywhere; the app never falls back to it by itself. The full spec is
[`stock-app-plan.md`](stock-app-plan.md).

## Repository layout

An npm-workspaces monorepo:

| Path | What it is |
| --- | --- |
| `apps/desktop` | The Electron app: the React renderer in `src/`, the Electron main process and preload script in `electron/` |
| `apps/server` | The Fastify backend: the watchlist and alerts API on PostgreSQL (TypeORM), configuration, request validation, error handling, the market-data provider interface |
| `packages/shared` | Typed contracts shared by the app and the server, such as the API error shape |
| `compose.yaml` | Runs the backend, PostgreSQL and Redis in Docker |

## Prerequisites

- **Node.js 24** and **npm 11** (no pnpm or yarn).
- **Docker Desktop**, which runs the backend with PostgreSQL and Redis. The installed app needs it too: the app
  is only the window, and the backend holds the data and talks to the market-data provider.

## Setup

```bash
npm install
```

Electron downloads its runtime during install. If `apps/desktop` can't find Electron afterwards, run the
download yourself (set `electron_config_cache` first to keep the download off a full system drive):

```bash
node node_modules/electron/install.js
```

Create your local settings file and fill it in:

```bash
cp .env.example .env
```

Replace every `<PLACEHOLDER>` in `.env` with a real value. Optional settings can be deleted instead to use
their defaults (see [Configuration](#configuration)); delete the two Alpaca lines until you have an account.
Without Alpaca keys the server still runs; only the market-data endpoints answer 503.
The server refuses to start while a placeholder is left in place and names the variable.

`.env` holds secrets (the database password, market-data API keys). It is git-ignored; never commit it.
Docker Compose and `npm run dev` both read it.

## Running the backend

The backend runs in Docker next to PostgreSQL and Redis:

```bash
# Start all three. The first time takes a minute or two, because it builds the backend's image.
docker compose up -d

# Check that all three are "healthy"
docker compose ps

# Follow the backend's log
docker compose logs -f server

# Stop all three without deleting data
docker compose down

# WARNING: This also deletes the watchlist, the alerts and their history for good.
docker compose down -v
```

- **After changing the code or `.env`**, run `docker compose up -d` again. It rebuilds and replaces the backend if
  anything changed. `docker compose restart` doesn't: it keeps the old code and settings.
- **After a reboot**, the three start again with Docker Desktop. Turn on "Start Docker Desktop when you sign in" in
  its settings to have the backend ready by itself.
- **Data:** PostgreSQL keeps the watchlist and alerts in the `postgres-data` volume. Redis holds only caches, so it
  keeps nothing on disk.
- **Access:** all three listen on `127.0.0.1` only. The backend has no login, so don't open its port to a network.

## Development

```bash
# Everything: the backend and the app in Electron, from source. Closing the window stops both.
npm run dev

# Afterwards, start the backend in Docker again
docker compose up -d
```

Only one backend can run at a time: they share a port, and Alpaca allows one connection. So the `dev` commands
for the backend stop the one in Docker first. They also start PostgreSQL and Redis if needed.

Or one part at a time:

```bash
# The backend at http://127.0.0.1:4100 (try GET /health), restarting on changes
npm run dev --workspace @aperture/server

# The app in Electron, with hot reload
npm run dev:electron --workspace @aperture/desktop

# The app in a browser at http://localhost:5173. This opens no window of its own.
npm run dev --workspace @aperture/desktop

# The demo in a browser: simulated data, no backend needed
npm run dev:demo --workspace @aperture/desktop
```

The app can start before the backend: it says it can't reach the server and fills in by itself once it can.
The backend's `dev` command reads `.env` when it starts, so restart it after changing that file.

The backend applies pending database migrations when it starts. If PostgreSQL isn't reachable yet it retries
for about 30 seconds, then stops with the reason.

### Database migrations

The schema changes only through migrations in `apps/server/src/db/migrations`, never by syncing it to the
entities. After changing an entity, generate a migration, review it, and add its class to the list in
`apps/server/src/db/dataSource.ts`:

```bash
# Generate a migration from the difference between the entities and your database
npm run db:generate --workspace @aperture/server -- src/db/migrations/AddSomething

# Apply pending migrations, or undo the latest one
npm run db:migrate --workspace @aperture/server
npm run db:revert --workspace @aperture/server
```

### The desktop build

```bash
# Build the app the way it ships, and open it
npm run build --workspace @aperture/desktop
npm run start --workspace @aperture/desktop

# Launch the build against a stand-in server, check the UI, the server connection, notifications, a
# pop-out window and recovery from a crash, and exit
npm run smoke --workspace @aperture/desktop
```

## The Windows installer

```bash
# Build apps/desktop/release/Aperture-Setup-<version>.exe. Takes about two minutes.
npm run installer --workspace @aperture/desktop

# Run the smoke test on the program inside it, without installing it
npm run smoke:installer --workspace @aperture/desktop
```

- **What it installs:** only the app, for 64-bit Windows. The backend has to run on the same computer (see
  [Running the backend](#running-the-backend)); without it, the app opens and says it can't reach the server.
- **Installing:** it asks who the app is for and where to put it, and needs about 310 MB. It isn't signed, so Windows
  may show "Windows protected your PC" first. Choose **More info**, then **Run anyway**.
- **Updating:** there are no automatic updates. Raise `version` in `apps/desktop/package.json`, build the installer
  again and run it over the old version. Settings are kept.
- **Uninstalling:** use "Installed apps" in the Windows settings. The app's own settings stay in
  `%APPDATA%\Aperture`. The watchlist and alerts are in the backend's database, so they stay too.
- **Settings while developing:** a development run keeps its own settings, so both can be open at once.

The configuration is in `apps/desktop/electron-builder.yml` and the icon in `apps/desktop/build/icon.svg`. The first
build downloads about 30 MB of tools to `%LOCALAPPDATA%\electron-builder`; set `ELECTRON_BUILDER_CACHE` to put them
somewhere else.

## Checks

```bash
npm run check
```

Runs typecheck, lint, unused-code detection (knip), tests and builds for every workspace. A green check
is required before merging into `main`. Inside a workspace, `npm run check` checks only that workspace.

The server tests start their own throwaway PostgreSQL and Redis containers (the images from `compose.yaml`), so
**Docker must be running**. They never touch the database or Redis in your `.env`.

CI also builds the backend's image and starts it with PostgreSQL and Redis.

## HTTP API

The backend listens on `127.0.0.1:4100`. Request and response types live in `packages/shared`. Every
error uses one shape, `{ "error": { "code", "message", "details": [{ "field", "message" }] } }`, with
the codes `VALIDATION_ERROR` (400), `FORBIDDEN` (403, a web page other than the app),
`NOT_FOUND` (404), `CONFLICT` (409), `PROVIDER_ERROR` (502, the market-data provider failed or rejected the
keys), `UNAVAILABLE` (503, e.g. the database is down or too slow, or market data isn't configured) and `INTERNAL` (500). Unknown fields and query parameters are rejected.

| Method and path | Does |
| --- | --- |
| `GET /health` | Server, database, Redis and market-data status; 503 while the database is down (Redis is informational) |
| `GET /watchlist` | The watchlist: `{ symbols, updatedAt }` |
| `POST /watchlist/symbols` | Append `{ symbol }`. 409 for a duplicate, 400 once the list holds 30 symbols |
| `DELETE /watchlist/symbols/:symbol` | Remove a symbol. Encode crypto pairs: `BTC%2FUSD` |
| `PUT /watchlist/order` | Reorder with `{ symbols }`, which must list every current symbol once |
| `GET /alerts` | `{ alerts }`, oldest first |
| `POST /alerts` | Create `{ symbol, condition, targetPrice, tag, enabled?, note? }` (201) |
| `PATCH /alerts/:id` | Change any of `condition`, `targetPrice`, `tag`, `enabled`, `note`; `note: null` clears it |
| `DELETE /alerts/:id` | Delete (204) |
| `GET /alerts/events?limit=50` | `{ events }`: the trigger history, newest first (`limit` up to 200); kept after an alert is deleted |
| `GET /instruments` | `{ instruments }` ordered by symbol; `assetClass=stock\|etf\|crypto` filters, `limit` caps |
| `GET /instruments?q=app` | Search: exact symbol, then symbol prefix, then name; 8 results by default, `limit` up to 50 |
| `GET /instruments/:symbol` | One instrument; 404 if the provider doesn't list it |
| `GET /instruments/:symbol/history?range=1M` | Chart bars for `1D`, `1W`, `1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y`, `10Y` or `ALL` |
| `GET /quotes?symbols=AAPL,BTC/USD` | `{ quotes }` in the order asked, up to 200 symbols; unknown ones are `unavailable` |
| `GET /quotes/all?assetClass=stock` | `{ quotes }` for every stock, ETF or crypto pair: last price, change and volume. Refreshed every 30 seconds |
| `GET /sparklines?symbols=AAPL,MSFT` | `{ sparklines }`: the latest day's 15-minute closes, up to 200 symbols |
| `GET /movers?limit=5` | Today's top stock gainers, losers and most active, with quotes (`limit` up to 50) |
| `GET /market-data/status` | Each live connection's state, reconnect attempt and last error, and which symbols are polled; 200 even without keys |
| `GET /news?limit=10` | The curated feed: stories about the watchlist, then top market stories, each with a `reason`; `limit` up to 25 |
| `GET /news?symbols=AAPL` | A stock page's news, newest first (up to 10 symbols) |

Alerts are evaluated on the server against the last trade price, live or polled (see
[Market data](#market-data)), with the same rules as the app:

- An enabled alert fires the first time a price meets its condition, then stays quiet until the price
  leaves the condition; it can then fire again. Changing its condition or target price, or enabling it
  again, re-arms it.
- Each trigger is saved before anything is told about it: the alert records the price and time, and the
  history gets a row. Because the alert's armed state is saved, a server restart doesn't fire it again for
  a condition that still holds.
- A trigger is saved only if the alert is still exactly as it was evaluated, so an edit made at the same
  moment, or two prices arriving together, can't make it fire twice.
- The history keeps the newest 1,000 triggers.

## Configuration

The server validates its settings at startup and stops with a list of problems if any are invalid. The
messages name the variable and never print its value.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SERVER_PORT` | `4100` | API port on this computer |
| `LOG_LEVEL` | `info` | Pino log level |
| `MARKET_DATA_PROVIDER` | `alpaca` | Which market-data adapter to use |
| `ALPACA_DATA_FEED` | `iex` | `iex` (free, IEX exchange only), `sip` (all exchanges, paid) or `delayed_sip` |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | unset | Alpaca **paper-trading** keys; set both or neither |
| `POSTGRES_USER`, `POSTGRES_DB` | `aperture` | Database account and name Docker Compose creates |
| `POSTGRES_PASSWORD` | required | Password for that account; Docker Compose won't start without it |
| `POSTGRES_PORT`, `REDIS_PORT` | `5432`, `6379` | Ports of PostgreSQL and Redis on this computer |

These matter only for `npm run dev`. In Docker, `compose.yaml` sets them itself:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `SERVER_HOST` | `127.0.0.1` | Address the API binds to; keep loopback unless you need network access |
| `DATABASE_URL` | required | PostgreSQL connection URL |
| `REDIS_URL` | required | Redis connection URL |

The desktop app looks for the server at `http://127.0.0.1:4100`. If you change `SERVER_PORT`, start the app with
the environment variable `APERTURE_SERVER_URL` set to the new address. Only addresses on this computer are
accepted.

## Security notes

- The renderer runs sandboxed with context isolation and no Node.js access. It reaches the desktop only
  through a small typed preload bridge, may only show the app itself, and opens web links in the system
  browser. The packaged app sets a strict Content Security Policy.
- Only the app may use the backend from a browser engine. Every HTTP request and realtime connection that
  carries another web page's origin is refused, because browsers let any page call `localhost`.
- API keys live only in the server's environment. They never reach the renderer, and the server's logs
  redact them.

## Desktop notifications

In the desktop app, an alert that fires while Aperture isn't the window in front shows a system
notification; clicking it brings Aperture forward on that stock's page and marks the trigger read. While
Aperture is in front, the in-app toast shows instead. Turn them off under Settings → Notifications.

The app shows each trigger once, however many windows are open. Alerts that fired while the app was closed are
added to the notification inbox the next time it starts.

On Windows, a development build (`npm run dev:electron`) can only show notifications once Electron is pinned to the
Start menu: right-click `node_modules\electron\dist\electron.exe` and choose **Pin to Start**. The installed
app doesn't need this.

## Market data

Market data sits behind a provider interface (`apps/server/src/marketData/provider.ts`). Alpaca is the
first adapter; another source means a new adapter and a change to `MARKET_DATA_PROVIDER`.

Alpaca's free plan allows 200 REST calls a minute and one stream connection with 30 subscriptions, with
real-time prices from the IEX exchange only. A symbol's trades take one subscription and its bid and ask
another. Aperture caps the watchlist at 30 symbols so a full watchlist still gets live prices, and labels
IEX prices as such rather than as consolidated prices.

To connect Alpaca, create a free account at alpaca.markets, open the **paper-trading** dashboard, generate
API keys and put them in `.env` as `ALPACA_API_KEY_ID` and `ALPACA_API_SECRET_KEY`. Paper keys read the same
market data as live ones and can never touch real money. The server reads the instrument list from
Alpaca's paper-trading host, so it needs paper keys. It uses only Alpaca's market-data and read-only asset
APIs and never calls the trading API.

How the server uses the free plan:

- It throttles itself to 180 requests a minute and retries rate-limited or failed reads twice with backoff.
  Quotes for many symbols, and bars for many symbols, each take one request.
- The instrument list is cached for a day, chart history for a minute (intraday ranges) or 15 minutes
  (daily and longer), and movers for a minute. The caches live in memory and hold a bounded number of
  entries.
- With `ALPACA_DATA_FEED=delayed_sip`, quotes come 15 minutes late and are marked `delayed`, and chart
  history comes from SIP and ends 15 minutes ago, which the free plan allows.
- Alpaca has no fund flag, so ETFs are recognized by name ("ETF", "ETN" or "Trust, Series"). A fund whose
  name has none of these shows as a stock. OTC listings are left out because the IEX feed has no prices
  for them.
- Alpaca provides no fundamentals (market cap, P/E, EPS), so Aperture doesn't show them.
- A quote is `stale` once nothing new (trade or bid/ask) has arrived for 15 minutes, e.g. after the 4 PM
  close. Crypto pairs keep updating their bid/ask around the clock, so they stay live.
- Chart history on the free IEX feed starts on 2020-07-27 (SIP: 2016; crypto: 2021). Longer ranges are
  marked as cut short.
- Many crypto pairs trade rarely on Alpaca. A last trade more than 24 hours old isn't shown as a price and
  can't fire an alert.
- The app knows the NYSE's regular holidays and early closes by rule. A one-off closure isn't known.
- Movers list ordinary stocks and ETFs priced at $1 or more that traded in the latest session, ordered by the
  change shown. Warrants, units, rights and listings without a current price are left out.

Live prices:

- The server keeps one stream connection for stocks and ETFs and one for crypto, each opened when it first
  has symbols. The watchlist's prices always stream (it holds at most 30 symbols, the per-connection limit);
  spare room goes to the open stock page with its bid and ask, then to symbols of enabled alerts.
- What doesn't fit, or whose connection is down, is polled: one batched snapshot request every 15 seconds.
  Streamed symbols also get a snapshot once a minute for the day's volume, range and previous close.
- A symbol counts as streamed only after Alpaca confirms the subscription; anything Alpaca refuses stays
  polled. `/quotes` serves current live values directly and fetches the rest.
- After a drop, a connection retries 10 times with backoff (1 s doubling to 64 s). If it still can't connect,
  for example because another app holds the one connection the plan allows, the server tries again every five
  minutes. Rejected keys aren't retried until you fix them and restart. `GET /market-data/status` explains
  each case in plain words.

## When something is down

Each part can fail without taking the rest with it, and nothing needs a restart afterwards.

| What is down | What you notice | How it recovers |
| --- | --- | --- |
| PostgreSQL | The watchlist and alerts can't be changed, or loaded if the app has just started. Prices, charts and news keep working. `GET /health` answers 503 | The app tries again every 10 seconds. Alerts can't fire meanwhile; one whose price is still past its target fires once the database is back |
| Redis | Nothing. News is served from memory | The server reconnects by itself |
| Alpaca, or your internet connection | Prices turn stale and the status bar says why. Charts that weren't loaded yet show an error | The server reconnects (see [Live prices](#market-data)). Failed charts and details then load by themselves |
| The server | The last prices stay on screen, marked stale | The app reconnects with growing delays, up to 30 seconds, and loads everything again |
| One page or chart | Only that part shows an error, with a button to try again | Opening another page also clears it |
| A whole window | It goes blank for a moment | It reloads by itself and shows the same page, at most three times a minute. After that it asks first |

- **Time limits:** a request gets an answer within 18 seconds and a health check within 2, even if
  PostgreSQL accepts connections but no longer responds. A change that takes too long is
  undone instead of being saved after the app has reported a failure.
- **Starting:** an invalid setting, a database that can't be reached or a port that is already in use stops the
  server with a line that says what to do.
- **Stopping:** Ctrl+C finishes running requests and closes every connection, for at most 8 seconds. A second
  Ctrl+C stops at once. The exit code is 0 after a clean stop and 1 otherwise.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The app can't reach the server | Check that Docker Desktop is running, then run `docker compose up -d` and `docker compose ps` |
| The backend isn't healthy or keeps restarting | `docker compose logs --tail 20 server` says why, for example a setting in `.env` that is missing or still a placeholder |
| "password authentication failed" | PostgreSQL keeps the password from when it first started. Put that one back in `.env`, or set the new one in the database (below), then run `docker compose up -d` |
| "ports are not available" for port 4100 | Another backend holds the port, usually `npm run dev`. Stop it, then run `docker compose up -d` again |
| "Another connection is already using these Alpaca keys" | Another backend or program uses the same keys. Stop it; the backend connects by itself within five minutes |
| A changed setting has no effect | Run `docker compose up -d` rather than restarting the container |

To change the database password and keep the data, set it in the database first, with your own user and database
names if you changed them:

```bash
docker compose exec postgres psql -U aperture -d aperture -c "ALTER USER aperture PASSWORD 'the-new-password'"
```

## Realtime connection

Each app window keeps one WebSocket open to `ws://127.0.0.1:4100/realtime`. Messages are JSON objects with a
`type`; the types are in `packages/shared/src/realtime.ts`.

| From | Message | Does |
| --- | --- | --- |
| App | `{ type: 'subscribe', symbols }` | Adds symbols (up to 200 per connection); answered at once with their latest quotes |
| App | `{ type: 'unsubscribe', symbols }` | Stops quotes for those symbols |
| App | `{ type: 'focus', symbol }` | The open stock page (or `null`); it gets a live stream ahead of alerts when there's room |
| Server | `{ type: 'quotes', quotes }` | Changed quotes, at most one per symbol, batched every 250 ms; quotes that aren't current are marked `stale` |
| Server | `{ type: 'status', status }` | The market-data status, as `GET /market-data/status` returns it; sent on connect and when it changes |
| Server | `{ type: 'alert', event }` | An alert fired; sent once per trigger |
| Server | `{ type: 'alertUpdated', alert }` | An alert's saved state after it fired or re-armed, or after the user created or changed it in any window |
| Server | `{ type: 'alertDeleted', id }` | The user deleted an alert in any window |
| Server | `{ type: 'watchlist', watchlist }` | The watchlist after the user changed it in any window |
| Server | `{ type: 'error', message }` | A message from the app was invalid; the connection stays open |

- Symbols a connection subscribes to join what the server watches, after the watchlist, the open page and
  alerts, so they stream when there's room and are polled otherwise.
- After a reconnect, the app subscribes again and gets current quotes for everything, so it never depends
  on messages it missed. Alerts that fired meanwhile are in `GET /alerts/events`.
- Only the app may connect: requests from other web pages are refused (403), because browsers let any page
  open a WebSocket to localhost. Messages over 16 KB, more than 20 connections, and connections that stop
  answering pings or fall too far behind are closed.

## News

The dashboard's news feed is curated on the server; the app shows it in the order it arrives.

- **Source:** Alpaca's news, for now. As of November 2026 its stories come from Fiscal.ai and cover stocks
  and ETFs; they aren't tagged with crypto pairs, so crypto pages show no news. A second provider can be
  added as another news source; the plan asks for one once it is chosen.
- **Refresh:** every three minutes the server fetches news about the watchlist and general market news from
  the last 48 hours, about 100 articles each, and caches them in Redis for five minutes. Requests read the
  cache, so they don't call Alpaca. If Redis is down, an in-memory copy is used instead; if a fetch fails,
  the last good copy keeps the feed going.
- **Ranking:** duplicates (the same link, or near-identical headlines within six hours) become one story.
  Stories about watched symbols come first, ranked by how directly they concern the symbol, the day's move,
  volume against its 20-day average and whether it is an event such as earnings or an analyst change, with
  newer stories first. No symbol takes more than 3 of the first 10 places. Top market stories follow, ranked
  by broad-market topics and today's most active stocks. Each story says why it is there ("About AAPL",
  "Top market story"). The weights live in `apps/server/src/news/newsRules.ts`.
- **Stock pages:** `GET /news?symbols=AAPL` returns the symbol's news, newest first.
