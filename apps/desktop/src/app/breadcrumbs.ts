import type { AssetClass } from '@aperture/shared/marketData';
import { decodeParam, DISCOVER_TAB_LABELS, isDiscoverTab, paths, type DiscoverTab } from './routes';

export interface Crumb {
  label: string;
  /** Link target, or undefined for the current page. */
  href?: string;
}

interface CrumbLookups {
  /** A symbol's asset class, or null while it is unknown. */
  assetClass: (symbol: string) => AssetClass | null;
}

const TAB_FOR_CLASS: Record<AssetClass, DiscoverTab> = { stock: 'stocks', etf: 'etfs', crypto: 'crypto' };

/**
 * Breadcrumbs for a path, ending with the current page. A symbol links back to its Discover tab;
 * until its asset class is known, a pair like "BTC/USD" counts as crypto and anything else as a stock.
 */
export function breadcrumbsFor(path: string, { assetClass }: CrumbLookups): Crumb[] {
  const [, section = '', param] = path.split('/');
  switch (section) {
    case '':
      return [{ label: 'Dashboard' }];
    case 'discover': {
      const tab = decodeParam(param);
      return [
        { label: 'Discover', href: paths.discover() },
        { label: DISCOVER_TAB_LABELS[isDiscoverTab(tab) ? tab : 'stocks'] },
      ];
    }
    case 'watchlist':
      return [{ label: 'Watchlist' }];
    case 'symbol': {
      const symbol = decodeParam(param) ?? '';
      const tab = TAB_FOR_CLASS[assetClass(symbol) ?? (symbol.includes('/') ? 'crypto' : 'stock')];
      return [{ label: DISCOVER_TAB_LABELS[tab], href: paths.discover(tab) }, { label: symbol || 'Details' }];
    }
    case 'alerts':
      return [{ label: 'Alerts' }];
    case 'notifications':
      return [{ label: 'Notifications' }];
    case 'settings':
      return [{ label: 'Settings' }];
    default:
      return [{ label: 'Page not found' }];
  }
}
