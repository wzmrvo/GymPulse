import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context.js';

export const securityHeaders = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.req.header('x-request-id') || `req_${crypto.randomUUID()}`;
  c.set('requestId', requestId);

  await next();

  c.header('X-Request-Id', requestId);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
});
