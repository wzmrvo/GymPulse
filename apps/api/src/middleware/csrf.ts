import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context.js';
import { AppError } from '../lib/errors.js';
import { constantTimeEqualHex, sha256Hex } from '../lib/tokens.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const requireCsrf = createMiddleware<AppEnv>(async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
    await next();
    return;
  }

  const origin = c.req.header('origin');
  const expectedOrigin = c.get('config').webOrigin;
  if (origin && origin !== expectedOrigin) {
    throw new AppError(403, 'CSRF_INVALID_ORIGIN', 'Request origin is not permitted');
  }

  const headerToken = c.req.header('x-csrf-token');
  if (!headerToken) {
    throw new AppError(403, 'CSRF_TOKEN_MISSING', 'Missing CSRF token header');
  }

  const auth = c.get('auth');
  const computedHash = await sha256Hex(headerToken);
  if (!constantTimeEqualHex(computedHash, auth.csrfTokenHash)) {
    throw new AppError(403, 'CSRF_TOKEN_INVALID', 'Invalid CSRF token');
  }

  await next();
});
