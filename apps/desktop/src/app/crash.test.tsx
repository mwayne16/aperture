import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import type * as AlertsPageModule from '../features/alerts/AlertsPage';
import type * as NewsCardModule from '../features/dashboard/NewsCard';
import type * as PriceChartModule from '../features/details/PriceChart';
import type * as SidebarModule from '../features/shell/Sidebar';

/** The parts that throw while rendering, by component name. */
const failing = vi.hoisted(() => new Set<string>());

function failOnDemand<T extends object>(module: T, name: keyof T & string): T {
  const Original = module[name] as (props: object) => React.ReactNode;
  const Wrapped = (props: object) => {
    if (failing.has(name)) throw new Error(`${name} failed on purpose`);
    return <Original {...props} />;
  };
  return { ...module, [name]: Wrapped };
}

vi.mock('../features/alerts/AlertsPage', async (original) =>
  failOnDemand(await original<typeof AlertsPageModule>(), 'AlertsPage'),
);
vi.mock('../features/dashboard/NewsCard', async (original) =>
  failOnDemand(await original<typeof NewsCardModule>(), 'NewsCard'),
);
vi.mock('../features/details/PriceChart', async (original) =>
  failOnDemand(await original<typeof PriceChartModule>(), 'PriceChart'),
);
vi.mock('../features/shell/Sidebar', async (original) =>
  failOnDemand(await original<typeof SidebarModule>(), 'Sidebar'),
);

beforeEach(() => {
  // ** React reports every contained error on the console.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  window.location.hash = '#/';
});

afterEach(() => {
  failing.clear();
  vi.restoreAllMocks();
});

it('keeps the navigation when a page fails, and recovers on retry or on another page', async () => {
  failing.add('AlertsPage');
  window.location.hash = '#/alerts';
  render(<App />);
  expect(screen.getByRole('alert')).toHaveTextContent('This page ran into a problem');

  await userEvent.click(
    within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Discover' }),
  );
  expect(screen.getByRole('heading', { level: 1, name: 'Discover' })).toBeInTheDocument();

  act(() => {
    window.location.hash = '#/alerts';
  });
  expect(await screen.findByText('This page ran into a problem')).toBeInTheDocument();
  failing.clear();
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByRole('heading', { level: 1, name: 'Alerts' })).toBeInTheDocument();
});

it('replaces only the dashboard card that fails', async () => {
  failing.add('NewsCard');
  render(<App />);
  const card = screen.getByRole('region', { name: 'Market news' });
  expect(within(card).getByRole('alert')).toHaveTextContent("Couldn't show this card");
  expect(screen.getByRole('region', { name: 'Your watchlist' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Top movers' })).toBeInTheDocument();

  failing.clear();
  await userEvent.click(within(card).getByRole('button', { name: 'Retry' }));
  expect(screen.queryByText("Couldn't show this card")).toBeNull();
});

it('keeps the rest of a stock page when its chart cannot be drawn', async () => {
  failing.add('PriceChart');
  window.location.hash = '#/symbol/AAPL';
  render(<App />);
  expect(await screen.findByText("Couldn't draw this chart", {}, { timeout: 5_000 })).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: /AAPL/ })).toBeInTheDocument();

  failing.clear();
  await userEvent.click(screen.getByRole('radio', { name: '1M' }));
  expect(screen.queryByText("Couldn't draw this chart")).toBeNull();
});

it('offers a reload when the app around the pages fails', () => {
  failing.add('Sidebar');
  render(<App />);
  expect(screen.getByRole('alert')).toHaveTextContent('Aperture ran into a problem');
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
});
