import { isAbsolute, relative, resolve } from 'node:path';

/**
 * The built app is served from its own scheme instead of file://. A file page sends the origin "null", which
 * any sandboxed web page can send too, so the server couldn't tell the app from a stranger. The server's
 * origin policy lists this origin.
 */
export const APP_SCHEME = 'app';
export const APP_DOCUMENT_URL = `${APP_SCHEME}://aperture/index.html`;

/** The file in the renderer's folder that `url` asks for, or null when it points anywhere else. */
export function rendererFile(url: string, folder: string): string | null {
  let path: string;
  try {
    const target = new URL(url);
    if (target.host !== new URL(APP_DOCUMENT_URL).host) return null;
    path = decodeURIComponent(target.pathname);
  } catch {
    return null;
  }
  const file = resolve(folder, `.${path}`);
  const inside = relative(folder, file);
  return inside === '' || inside.startsWith('..') || isAbsolute(inside) ? null : file;
}
