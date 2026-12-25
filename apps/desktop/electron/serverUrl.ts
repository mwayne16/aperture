/** Passes the server's address from the main process to the preload script on the command line. */
export const SERVER_URL_ARGUMENT = '--aperture-server-url=';

const LOCAL_HOSTS: readonly string[] = ['127.0.0.1', 'localhost'];

/**
 * The server address from the APERTURE_SERVER_URL variable, or null for the default. Only this computer is
 * accepted: the watchlist and alerts travel unencrypted, and the app's security policy blocks other hosts.
 */
export function parseServerUrl(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}
