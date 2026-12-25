import type { Watchlist } from '@aperture/shared/watchlist';
import { create } from 'zustand';
import { showToast } from '../../components/ui/toastStore';
import { isApiError, isUnavailable } from '../../data/api';
import { api } from '../../data/dataLayer';
import { normalizeSymbol } from '@aperture/shared/symbols';
import { checkWatchlistSymbol, isPermutation, reinsertAt, undoReorder } from './watchlistRules';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

interface LoadOptions {
  /** Start a new request even if a load is in flight, e.g. after the server data was reset. */
  force?: boolean;
  /** Keep the current status until the answer arrives, e.g. for an automatic retry. */
  quiet?: boolean;
}

/**
 * The user's single watchlist, backed by `api` from data/dataLayer.ts.
 *
 * Error contract:
 * - load() never rejects: a failure sets status 'error' and `error`. A call while a load is in flight
 *   returns that load instead of starting another. load({ force: true }) always starts a new request,
 *   and the result of the load it replaces is ignored.
 * - A write that fails because the server gave no answer also loads the watchlist again.
 * - addSymbol rejects with ApiError so forms can show the message inline. Adding a symbol that is
 *   already being added joins that request.
 * - removeSymbol and reorder are optimistic: the UI updates immediately; on failure the previous
 *   state is restored, an error toast is shown, and the promise still resolves.
 * - applyServerUpdate shows a list saved in any window, unless a newer one is already shown.
 */
export interface WatchlistState {
  status: LoadStatus;
  error: string | null;
  /** Null until the first load succeeds. */
  watchlist: Watchlist | null;

  load(options?: LoadOptions): Promise<void>;
  addSymbol(symbol: string): Promise<void>;
  removeSymbol(symbol: string): Promise<void>;
  reorder(symbols: readonly string[]): Promise<void>;
  applyServerUpdate(watchlist: Watchlist): void;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : 'Something went wrong. Try again.';
}

function isOlder(candidate: Watchlist, current: Watchlist | null): boolean {
  return current !== null && Date.parse(candidate.updatedAt) < Date.parse(current.updatedAt);
}

/** The server no longer has what the optimistic write removed, so the removal already holds. */
function alreadyGone(error: unknown): boolean {
  return isApiError(error) && error.code === 'NOT_FOUND';
}

let inFlightLoad: Promise<void> | null = null;
/** Numbers each load, so only the newest one may apply its result. */
let loadSeq = 0;
/** Writes in flight. A server copy is adopted only once the last of them settles. */
let pendingWrites = 0;
/** The newest server copy that waits for those writes. */
let waitingCopy: Watchlist | null = null;
/** Adds in flight by symbol, so a repeated add joins the first. */
const pendingAdds = new Map<string, Promise<void>>();

export const useWatchlistStore = create<WatchlistState>()((set, get) => {
  function updateSymbols(update: (symbols: string[]) => string[]): void {
    set((s) => (s.watchlist ? { watchlist: { ...s.watchlist, symbols: update(s.watchlist.symbols) } } : s));
  }

  /** Shows the server's newest copy once no write is in flight, so it can't undo a change still pending. */
  function adopt(server: Watchlist | null = waitingCopy): void {
    if (server !== null && !isOlder(server, waitingCopy)) waitingCopy = server;
    if (pendingWrites > 0 || waitingCopy === null) return;
    set({ watchlist: waitingCopy });
    waitingCopy = null;
  }

  // Until the last write settles, only this write's own change is applied.
  function settle(
    server: Watchlist,
    ownChange: (symbols: string[]) => string[] = (symbols) => symbols,
  ): void {
    pendingWrites = Math.max(0, pendingWrites - 1);
    if (pendingWrites > 0) updateSymbols(ownChange);
    adopt(server);
  }

  /** Ends a write that failed, after `undo` has taken back its optimistic change. */
  function settleFailed(undo?: () => void): void {
    pendingWrites = Math.max(0, pendingWrites - 1);
    undo?.();
    adopt();
  }

  /** A write without an answer may still have been saved, so the server's copy is read again. */
  function reloadAfter(error: unknown): void {
    if (isUnavailable(error)) void get().load({ force: true, quiet: true });
  }

  async function sendAdd(symbol: string): Promise<void> {
    pendingWrites += 1;
    let server: Watchlist;
    try {
      server = await api.addSymbol(symbol);
    } catch (error) {
      settleFailed();
      reloadAfter(error);
      throw error;
    }
    settle(server, (symbols) => (symbols.includes(symbol) ? symbols : [...symbols, symbol]));
  }

  return {
    status: 'idle',
    error: null,
    watchlist: null,

    load({ force = false, quiet = false } = {}) {
      // ** Also when joining a quiet load, so Retry always shows that it is working.
      if (!quiet) set({ status: 'loading', error: null });
      if (inFlightLoad && !force) return inFlightLoad;
      loadSeq += 1;
      const seq = loadSeq;
      const isCurrent = () => seq === loadSeq;
      const request = (async () => {
        // ** Yield first, so `inFlightLoad` points at this load before it can finish.
        await Promise.resolve();
        try {
          const watchlist = await api.getWatchlist();
          if (!isCurrent()) return;
          set({ status: 'ready', error: null });
          adopt(watchlist);
        } catch (error) {
          if (isCurrent()) set({ status: 'error', error: messageOf(error) });
        } finally {
          if (isCurrent()) inFlightLoad = null;
        }
      })();
      inFlightLoad = request;
      return request;
    },

    async addSymbol(symbol) {
      const normalized = checkWatchlistSymbol(symbol, get().watchlist?.symbols ?? []);
      let request = pendingAdds.get(normalized);
      if (!request) {
        request = sendAdd(normalized).finally(() => pendingAdds.delete(normalized));
        pendingAdds.set(normalized, request);
      }
      return request;
    },

    async removeSymbol(symbol) {
      const normalized = normalizeSymbol(symbol);
      const index = get().watchlist?.symbols.indexOf(normalized) ?? -1;
      if (index === -1) return;
      pendingWrites += 1;
      updateSymbols((symbols) => symbols.filter((s) => s !== normalized));
      try {
        settle(await api.removeSymbol(normalized));
      } catch (error) {
        if (alreadyGone(error)) {
          settleFailed();
          return;
        }
        settleFailed(() => {
          updateSymbols((symbols) => reinsertAt(symbols, normalized, index, (a, b) => a === b));
        });
        showToast({ tone: 'error', title: `Couldn't remove ${normalized}`, description: messageOf(error) });
        reloadAfter(error);
      }
    },

    async reorder(symbols) {
      const previous = get().watchlist?.symbols;
      if (!previous) return;
      const attempted = symbols.map(normalizeSymbol);
      if (!isPermutation(attempted, previous)) {
        showToast({
          tone: 'error',
          title: "Couldn't reorder symbols",
          description: 'The new order does not match the symbols in your watchlist.',
        });
        return;
      }
      if (attempted.every((s, i) => s === previous[i])) return;
      pendingWrites += 1;
      updateSymbols(() => attempted);
      try {
        settle(await api.reorderSymbols(attempted));
      } catch (error) {
        settleFailed(() => {
          updateSymbols((current) => undoReorder(current, attempted, previous));
        });
        showToast({ tone: 'error', title: "Couldn't reorder symbols", description: messageOf(error) });
        reloadAfter(error);
      }
    },

    applyServerUpdate(watchlist) {
      // ** A load in flight may have read the list before this change, so it starts over.
      if (inFlightLoad) void get().load({ force: true, quiet: true });
      else if (!isOlder(watchlist, get().watchlist)) adopt(watchlist);
    },
  };
});

const NO_SYMBOLS: readonly string[] = [];

/** The watchlist's symbols in order; empty until it loads. */
export function useWatchlistSymbols(): readonly string[] {
  return useWatchlistStore((s) => s.watchlist?.symbols ?? NO_SYMBOLS);
}
