import type { ReactNode } from 'react';
import { ErrorBoundary } from '../../components/ui/ErrorBoundary';
import { AlertsCard } from './AlertsCard';
import { CardError, DashboardCard } from './DashboardCard';
import { DashboardHeader } from './DashboardHeader';
import { IndexStrip } from './IndexStrip';
import { MoversCard } from './MoversCard';
import { NewsCard } from './NewsCard';
import { WatchlistCard } from './WatchlistCard';
import './dashboard.css';

/** Overview page: the session and clock, the broad market, your watchlist, movers, alerts and news. */
export function DashboardPage() {
  return (
    <div className="page dashboard">
      <DashboardHeader />
      <CardBoundary title="Markets">
        <IndexStrip />
      </CardBoundary>
      <div className="dashboard__grid">
        <div className="dashboard__column">
          <CardBoundary title="Your watchlist">
            <WatchlistCard />
          </CardBoundary>
          <CardBoundary title="Market news">
            <NewsCard />
          </CardBoundary>
        </div>
        <div className="dashboard__column">
          <CardBoundary title="Top movers">
            <MoversCard />
          </CardBoundary>
          <CardBoundary title="Recent alerts">
            <AlertsCard />
          </CardBoundary>
        </div>
      </div>
    </div>
  );
}

/** Contains one card's rendering error, so the other cards stay usable. */
function CardBoundary({ title, children }: { title: string; children: ReactNode }) {
  return (
    <ErrorBoundary
      fallback={(retry) => (
        <DashboardCard title={title}>
          <CardError
            title="Couldn't show this card"
            message="Something went wrong while displaying it."
            onRetry={retry}
          />
        </DashboardCard>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
