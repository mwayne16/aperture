import { RotateCw, TriangleAlert } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';

/** Shown in place of a page that failed to render. The navigation around it keeps working. */
export function PageCrash({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="page" role="alert">
      <EmptyState
        icon={<TriangleAlert />}
        title="This page ran into a problem"
        description="The rest of the app still works. Try again, or open another page."
        action={
          <Button icon={<RotateCw />} onClick={onRetry}>
            Try again
          </Button>
        }
      />
    </div>
  );
}

/** Shown when the app itself failed to render, so nothing around it is left to use. */
export function AppCrash() {
  return (
    <div className="shell-crash" role="alert">
      <EmptyState
        icon={<TriangleAlert />}
        title="Aperture ran into a problem"
        description="Reload the window to continue. Your watchlist and alerts are saved."
        action={
          <Button
            variant="primary"
            icon={<RotateCw />}
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload
          </Button>
        }
      />
    </div>
  );
}
