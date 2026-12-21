import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { verifyPassword } from '../../lib/password.js';

export async function getAdminPermissions(
  tx: DbQueryClient,
  userId: string,
): Promise<{ roles: string[]; permissions: string[] }> {
  const res = await tx.query<{ role_code: string; permissions_json: string[] | null }>(
    `SELECT a.role_code, r.permissions_json
       FROM admin_role_assignments a
       JOIN admin_roles r ON r.code = a.role_code
      WHERE a.user_id = $1`,
    [userId],
  );
  if (res.rows.length === 0) {
    // Backward compatibility: platform admins with no explicit delegated row act as platform_owner.
    return { roles: ['platform_owner'], permissions: ['*'] };
  }
  const roles = res.rows.map((r) => r.role_code);
  const permSet = new Set<string>();
  for (const r of res.rows) {
    const list = Array.isArray(r.permissions_json) ? r.permissions_json : [];
    for (const p of list) {
      if (typeof p === 'string') permSet.add(p);
    }
  }
  return { roles, permissions: Array.from(permSet) };
}

export function hasAdminPermission(permissions: string[], required: string): boolean {
  return permissions.includes('*') || permissions.includes(required);
}

/**
 * Enforces delegated Super Admin permissions strictly on the backend.
 * Runs after `requireAuth`.
 */
export function requireAdminPermission(permission: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get('auth');
    if (auth.role !== 'super_admin') {
      throw new AppError(403, 'FORBIDDEN', 'Super Admin access is required');
    }
    const db = c.get('db');
    const perms = await db.withSuperAdminPlatformTx(auth.userId, (tx) =>
      getAdminPermissions(tx, auth.userId),
    );
    if (!hasAdminPermission(perms.permissions, permission)) {
      throw new AppError(
        403,
        'ADMIN_PERMISSION_DENIED',
        `Your admin role (${perms.roles.join(', ')}) lacks required permission "${permission}".`,
      );
    }
    await next();
  });
}

/**
 * Re-verifies the acting Super Admin's password before high-impact operations
 * (permanent deletion, config rollback, role delegation, legal hold release, restore test).
 */
export async function verifyAdminReauth(
  tx: DbQueryClient,
  userId: string,
  password: string,
): Promise<void> {
  const res = await tx.query<{ password_hash: string }>(
    `SELECT password_hash FROM users WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(403, 'REAUTH_FAILED', 'Administrator account not found');
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    throw new AppError(403, 'REAUTH_FAILED', 'Administrator password confirmation failed');
  }
}
