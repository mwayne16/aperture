import { useEffect } from 'react';
import { startDataLayer } from '../data/dataLayer';
import { startServerSync } from './serverSync';

/** Connects the realtime feed and keeps the server's saved data loaded while the app is mounted. */
export function useAppStartup(): void {
  useEffect(() => {
    const stopFeed = startDataLayer();
    const stopSync = startServerSync();
    return () => {
      stopSync();
      stopFeed();
    };
  }, []);
}
