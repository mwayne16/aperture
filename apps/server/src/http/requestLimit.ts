import type { FastifyInstance } from 'fastify';
import { withTimeout } from '../resilience/withTimeout.js';

/**
 * Fails requests whose handler takes longer than `limitMs`. Applies to routes added afterwards.
 *
 * Fastify's own `handlerTimeout` stops counting once a request's body has been read, so it never limits POST,
 * PUT or PATCH (https://github.com/fastify/fastify/issues/7348).
 */
export function limitRequestTime(app: FastifyInstance, limitMs: number): void {
  app.addHook('onRoute', (route) => {
    const { handler } = route;
    route.handler = function (request, reply) {
      const result: unknown = handler.call(this, request, reply);
      return result instanceof Promise ? withTimeout(result, limitMs) : result;
    };
  });
}
