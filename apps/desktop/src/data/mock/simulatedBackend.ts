import type { Backend } from '../backend';
import { getSimulation, subscribeSimulation, updateSimulation } from '../simulationStore';
import { createMockMarket } from './market';
import { createMockApi } from './mockApi';
import { createMockRealtime } from './mockRealtime';
import { createRepository } from './repository';
import { buildSeedData } from './seed';
import type { SimulationSource } from './simulationSource';

/**
 * The demo's backend: a simulated API and feed over one shared market and repository, so alert changes made
 * through the API reach the simulated alert evaluation at once.
 */
export function createSimulatedBackend(): Backend {
  const simulation: SimulationSource = {
    get: getSimulation,
    patch: updateSimulation,
    subscribe: subscribeSimulation,
  };
  const market = createMockMarket();
  // The seed places the demo alerts relative to the market's current simulated prices.
  const repo = createRepository({ seed: () => buildSeedData({ market }) });
  return {
    api: createMockApi({ repo, market, simulation }),
    realtime: createMockRealtime({ repo, market, simulation }),
    reset: () => {
      repo.reset();
    },
  };
}
