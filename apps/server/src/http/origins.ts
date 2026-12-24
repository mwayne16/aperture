import fastifyCors from '@fastify/cors';
import type { FastifyInstance } from 'fastify';
import { ApiHttpError } from './errors.js';

/** Pages that may call the server: the app's dev server, and the desktop build, which has its own scheme. */
const APP_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'app://aperture'];

/**
 * Lets the app's pages call the API and refuses every other web page. Browsers let any page send requests
 * to localhost and open a WebSocket to it, so without this a website could read the watchlist and alerts
 * or change them. Requests without an Origin header come from non-browser clients and are allowed.
 */
export function registerOriginPolicy(app: FastifyInstance): void {
  // ** Not onRequest: the WebSocket plugin must see a connection first, or a refused one is never closed.
  app.addHook('preParsing', (request, _reply, payload, next) => {
    const { origin } = request.headers;
    if (origin !== undefined && !APP_ORIGINS.includes(origin)) {
      next(new ApiHttpError('FORBIDDEN', 'This page may not use the Aperture server.'), payload);
      return;
    }
    next(null, payload);
  });
  void app.register(fastifyCors, {
    origin: APP_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // ** Browsers ask before each write unless they may remember the answer.
    maxAge: 600,
  });
}
