import type { AlertEvent, PriceAlert } from './alerts.js';
import type { MarketDataStatus, Quote } from './marketData.js';
import type { Watchlist } from './watchlist.js';

/**
 * The WebSocket protocol between the app and the server, at `REALTIME_PATH`. Messages are JSON objects
 * with a `type`. Each app window keeps one connection, sends which symbols it shows, and receives their
 * quotes, the server's market-data status, alert events and saved changes. After connecting or reconnecting,
 * it subscribes again and gets a snapshot of every symbol, so it recovers without the messages it missed.
 */

export const REALTIME_PATH = '/realtime';

/** Symbols one connection may subscribe to at once. */
export const MAX_REALTIME_SUBSCRIPTIONS = 200;

/** The largest message the server accepts from the app, in bytes. */
export const MAX_REALTIME_MESSAGE_BYTES = 16 * 1024;

// ---- App to server -------------------------------------------------------------------------------

/** Adds symbols to this connection's subscriptions. The server answers with a quote batch for them. */
export interface SubscribeMessage {
  type: 'subscribe';
  symbols: string[];
}

export interface UnsubscribeMessage {
  type: 'unsubscribe';
  symbols: string[];
}

/** The symbol whose page is open, or null. It gets a live stream ahead of alerts when there's room. */
export interface FocusMessage {
  type: 'focus';
  symbol: string | null;
}

export type RealtimeClientMessage = SubscribeMessage | UnsubscribeMessage | FocusMessage;

// ---- Server to app -------------------------------------------------------------------------------

/**
 * Quotes for subscribed symbols, at most one per symbol. Each is the symbol's full latest quote, not a
 * change. Batches are sent a few times a second at most; a subscribe answers at once.
 */
export interface QuotesMessage {
  type: 'quotes';
  quotes: Quote[];
}

/** How the server gets prices. Sent on connect and whenever it changes. */
export interface StatusMessage {
  type: 'status';
  status: MarketDataStatus;
}

/** An alert fired. Sent once per trigger; the app de-duplicates by `event.id` across reconnects. */
export interface AlertMessage {
  type: 'alert';
  event: AlertEvent;
}

/** An alert was saved: the user created or changed it in any window, or it fired or re-armed. */
export interface AlertUpdatedMessage {
  type: 'alertUpdated';
  alert: PriceAlert;
}

/** The user deleted an alert in any window. */
export interface AlertDeletedMessage {
  type: 'alertDeleted';
  id: string;
}

/** The user changed the watchlist in any window. */
export interface WatchlistMessage {
  type: 'watchlist';
  watchlist: Watchlist;
}

/** The server couldn't use a message from the app. The connection stays open. */
export interface RealtimeErrorMessage {
  type: 'error';
  message: string;
}

export type RealtimeServerMessage =
  | QuotesMessage
  | StatusMessage
  | AlertMessage
  | AlertUpdatedMessage
  | AlertDeletedMessage
  | WatchlistMessage
  | RealtimeErrorMessage;
