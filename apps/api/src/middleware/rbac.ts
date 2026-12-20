import { canAccessBranch, type UserRole } from '@gympulse/shared';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, AuthContext } from '../context.js';
import { AppError } from '../lib/errors.js';

export function requireRoles(...roles: UserRole[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get('auth');
    if (!roles.includes(auth.role)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    await next();
  });
}

export function requireTenantOrg(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new AppError(403, 'TENANT_REQUIRED', 'An organization session is required');
  }
  return auth.organizationId;
}

export function assertBranchScope(auth: AuthContext, branchId: string): void {
  if (!canAccessBranch(auth, branchId)) {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Access denied for this branch');
  }
}

export function rateLimit(bucket: string, limit: number, windowMs = 60_000) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const limiter = c.get('rateLimiter');
    const auth = c.var.auth;
    const ip =
      c.req.header('cf-connecting-ip') ??
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
      'local';
    const key = auth ? `${auth.userId}:${ip}` : ip;
    const result = limiter.consume(bucket, key, limit, windowMs);
    if (!result.allowed) {
      c.header('Retry-After', String(Math.ceil((result.resetAtMs - Date.now()) / 1000)));
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests; please try again shortly');
    }
    await next();
  });
}
