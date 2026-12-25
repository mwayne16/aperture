import { useEffect, useRef, type ReactNode } from 'react';
import { Redirect, Route, Router, Switch, useLocation, useRoute } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { AppCrash, PageCrash } from './app/Crash';
import { NotFoundPage } from './app/NotFoundPage';
import { paths, routes } from './app/routes';
import { useAppStartup } from './app/useAppStartup';
import { useGlobalShortcuts } from './app/useGlobalShortcuts';
import { useQuoteSubscriptions } from './app/useQuoteSubscriptions';
import { SIMULATED } from './data/dataSource';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastViewport } from './components/ui/ToastViewport';
import { AlertDialogHost } from './features/alerts/AlertDialogHost';
import { AlertNotifications } from './features/alerts/AlertNotifications';
import { AlertsPage } from './features/alerts/AlertsPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { StockPage } from './features/details/StockPage';
import { DiscoverPage } from './features/discover/DiscoverPage';
import { NotificationsPage } from './features/notifications/NotificationsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { PrototypeControls } from './features/shell/PrototypeControls';
import { Sidebar } from './features/shell/Sidebar';
import { StatusBar } from './features/shell/StatusBar';
import { TopBar } from './features/shell/TopBar';
import { WatchlistPage } from './features/watchlists/WatchlistPage';
import './app/layout.css';

/** The app with hash routing, so page links keep working when the desktop build loads from a file. */
export function App() {
  return (
    <ErrorBoundary fallback={() => <AppCrash />}>
      <Router hook={useHashLocation}>
        <AppShell />
      </Router>
    </ErrorBoundary>
  );
}

/**
 * Application layout: the sidebar, then the top bar, the current page and the status bar. This
 * component owns the landmarks; pages render their content and handle their own scrolling. A
 * popped-out window shows its page alone.
 */
function AppShell() {
  useAppStartup();
  useQuoteSubscriptions();
  useGlobalShortcuts();
  const contentRef = useScrollTopOnNavigation();
  const [inWindow] = useRoute(routes.symbolWindow);

  if (inWindow) {
    return (
      <div className="shell shell--window">
        <main ref={contentRef} className="shell__content">
          <PageBoundary>
            <Route path={routes.symbolWindow} component={StockPage} />
          </PageBoundary>
        </main>
        <Overlays />
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="shell__side" aria-label="Navigation">
        <Sidebar />
      </aside>
      <header className="shell__top">
        <TopBar />
      </header>
      <main ref={contentRef} className="shell__content">
        <PageBoundary>
          <Pages />
        </PageBoundary>
      </main>
      <footer className="shell__status">
        <StatusBar />
      </footer>
      <Overlays />
    </div>
  );
}

/** Dialogs, trigger notifications and toasts, which every window needs. */
function Overlays() {
  return (
    <div className="shell__overlays">
      {SIMULATED && <PrototypeControls />}
      <AlertDialogHost />
      <AlertNotifications />
      <ToastViewport />
    </div>
  );
}

/** Contains a page's rendering error, so the navigation still works. Opening another page clears it. */
function PageBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return (
    <ErrorBoundary resetKey={location} fallback={(retry) => <PageCrash onRetry={retry} />}>
      {children}
    </ErrorBoundary>
  );
}

function Pages() {
  return (
    <Switch>
      <Route path={routes.dashboard} component={DashboardPage} />
      <Route path={routes.discover} component={DiscoverPage} />
      <Route path={routes.watchlist} component={WatchlistPage} />
      <Route path={routes.legacyWatchlists}>
        <Redirect to={paths.watchlist} replace />
      </Route>
      <Route path={routes.symbol} component={StockPage} />
      <Route path={routes.alerts} component={AlertsPage} />
      <Route path={routes.notifications} component={NotificationsPage} />
      <Route path={routes.settings} component={SettingsPage} />
      <Route component={NotFoundPage} />
    </Switch>
  );
}

/** Each page starts at the top, instead of keeping the previous page's scroll position. */
function useScrollTopOnNavigation() {
  const ref = useRef<HTMLElement>(null);
  const [location] = useLocation();
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [location]);
  return ref;
}
