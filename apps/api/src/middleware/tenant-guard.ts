import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context.js';
import { AppError } from '../lib/errors.js';

/**
 * Blocks client attempts to inject/override `organization_id` or `organizationId`
 * on authenticated tenant routes (`R9`, `T-SEC-02`).
 * Server ALWAYS derives tenant scope from the verified session.
 */
export const rejectClientTenantOverride = createMiddleware<AppEnv>(async (c, next) => {
  const auth = c.get('auth');

  // Check query params
  const queryOrgId = c.req.query('organization_id') ?? c.req.query('organizationId');
  if (queryOrgId !== undefined) {
    throw new AppError(
      403,
      'TENANT_CONTEXT_MISMATCH',
      'Client-supplied organization_id is not permitted on tenant routes',
    );
  }

  // Check header spoofing attempts
  const headerOrgId = c.req.header('x-organization-id') ?? c.req.header('x-tenant-id');
  if (headerOrgId !== undefined) {
    throw new AppError(
      403,
      'TENANT_CONTEXT_MISMATCH',
      'Client-supplied organization header is not permitted',
    );
  }

  // Check JSON body (cloned so downstream handlers can still read body)
  const contentType = c.req.header('content-type') ?? '';
  if (
    auth.organizationId !== null &&
    ['POST', 'PUT', 'PATCH'].includes(c.req.method.toUpperCase()) &&
    contentType.includes('application/json')
  ) {
    try {
      const clone = c.req.raw.clone();
      const body = (await clone.json()) as unknown;
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const record = body as Record<string, unknown>;
        if ('organization_id' in record || 'organizationId' in record) {
          throw new AppError(
            403,
            'TENANT_CONTEXT_MISMATCH',
            'Client-supplied organization_id in request body is not permitted',
          );
        }
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Malformed JSON is handled by route validation.
    }
  }

  await next();
});
