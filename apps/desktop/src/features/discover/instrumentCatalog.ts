import type { AssetClass, Instrument } from '@aperture/shared/marketData';
import { api } from '../../data/dataLayer';

/**
 * The instruments of each asset class, loaded once per session: the universe changes far less often
 * than a session lasts. Concurrent loads share one request, and a failure is not kept, so the next
 * load tries again.
 */

type InstrumentList = readonly Instrument[];

interface InstrumentCatalog {
  peek(assetClass: AssetClass): InstrumentList | undefined;
  load(assetClass: AssetClass): Promise<InstrumentList>;
  /** Forgets every list (tests, demo reset). */
  clear(): void;
}

function createInstrumentCatalog(
  list: (assetClass: AssetClass) => Promise<InstrumentList>,
): InstrumentCatalog {
  const lists = new Map<AssetClass, InstrumentList>();
  const pending = new Map<AssetClass, Promise<InstrumentList>>();
  let generation = 0;

  return {
    peek: (assetClass) => lists.get(assetClass),

    load(assetClass) {
      const cached = lists.get(assetClass);
      if (cached) return Promise.resolve(cached);
      const inFlight = pending.get(assetClass);
      if (inFlight) return inFlight;
      const startedIn = generation;
      const request = list(assetClass).then(
        (instruments) => {
          if (startedIn !== generation) return instruments;
          pending.delete(assetClass);
          lists.set(assetClass, instruments);
          return instruments;
        },
        (error: unknown) => {
          if (startedIn === generation) pending.delete(assetClass);
          throw error;
        },
      );
      pending.set(assetClass, request);
      return request;
    },

    clear() {
      generation += 1;
      lists.clear();
      pending.clear();
    },
  };
}

export const instrumentCatalog = createInstrumentCatalog((assetClass) => api.listInstruments(assetClass));
