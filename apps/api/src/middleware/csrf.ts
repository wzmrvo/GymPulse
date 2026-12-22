import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context.js';
import { AppError } from '../lib/errors.js';
import { constantTimeEqualHex, sha256Hex } from '../lib/tokens.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isAllowedOrigin(origin: string, configuredWebOrigin: string, appEnv: string): boolean {
  const normalized = origin.replace(/\/+$/, '');
  const allowedList = configuredWebOrigin
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (allowedList.includes(normalized)) return true;

  // In local development only, allow matching loopback alias (localhost <-> 127.0.0.1)
  // and Vite's automatic fallback port (5174) while keeping X-CSRF-Token verification strict.
  if (appEnv === 'development') {
    try {
      const parsed = new URL(normalized);
      const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (isLoopback && parsed.protocol === 'http:') {
        if (parsed.port === '5173' || parsed.port === '5174') return true;
        for (const entry of allowedList) {
          try {
            const exp = new URL(entry);
            if (exp.protocol === 'http:' && (exp.hostname === 'localhost' || exp.hostname === '127.0.0.1') && exp.port === parsed.port) {
              return true;
            }
          } catch {
            // ignore malformed entry
          }
        }
      }
    } catch {
      return false;
    }
  }

  return false;
}

export const requireCsrf = createMiddleware<AppEnv>(async (c, next) => {
  if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
    await next();
    return;
  }

  const origin = c.req.header('origin');
  const cfg = c.get('config');
  if (origin && !isAllowedOrigin(origin, cfg.webOrigin, cfg.appEnv)) {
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
