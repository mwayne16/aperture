/**
 * Whether the app runs on simulated data. Only the demo build (`vite --mode demo`) and the tests do; every
 * other build talks to the Aperture server. The build replaces the mode with a constant, so a real build
 * carries no simulation, and a server that is down is shown as down, never replaced by made-up prices.
 */
export const SIMULATED = import.meta.env.MODE === 'demo' || import.meta.env.MODE === 'test';
