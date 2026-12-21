import type { PlatformConfigDto, PlatformConfigVersionDto } from '@gympulse/shared';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { writeAuditEvent } from './audit.service.js';

const CACHE_TTL_MS = 30_000;
const SECRET_KEY_PATTERN = /(secret|password|api_?key|token|private_?key|credential)/i;

interface CacheEntry {
  value: Record<string, unknown>;
  version: number;
  expiresAt: number;
}

const configCache = new Map<string, CacheEntry>();

export function invalidateConfigCache(configKey?: string): void {
  if (configKey) {
    configCache.delete(configKey);
  } else {
    configCache.clear();
  }
}

export function assertNoSecretsInConfig(value: unknown, path = ''): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoSecretsInConfig(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(k)) {
      throw new AppError(
        400,
        'SECRETS_NOT_ALLOWED_IN_CONFIG',
        `Configuration key "${path ? `${path}.${k}` : k}" looks like a secret. Store secrets in environment variables, not platform_configs.`,
      );
    }
    assertNoSecretsInConfig(v, path ? `${path}.${k}` : k);
  }
}

export async function getConfig<T extends Record<string, unknown>>(
  tx: DbQueryClient,
  configKey: string,
  fallback: T,
): Promise<T> {
  const cached = configCache.get(configKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }

  // Prefer the latest effective version whose effective_from <= now().
  const verRes = await tx.query<{ value_json: Record<string, unknown>; version: number }>(
    `SELECT value_json, version
       FROM platform_config_versions
      WHERE config_key = $1 AND effective_from <= now()
      ORDER BY version DESC
      LIMIT 1`,
    [configKey],
  );
  let raw = verRes.rows[0];
  if (!raw) {
    const baseRes = await tx.query<{ value_json: Record<string, unknown>; version: number }>(
      `SELECT value_json, version FROM platform_configs WHERE config_key = $1 LIMIT 1`,
      [configKey],
    );
    raw = baseRes.rows[0];
  }
  const value = (raw?.value_json ?? fallback) as T;
  configCache.set(configKey, {
    value,
    version: raw?.version ?? 0,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return value;
}

export async function listConfigs(tx: DbQueryClient): Promise<PlatformConfigDto[]> {
  const res = await tx.query<{
    config_key: string;
    category: string;
    description: string | null;
    value_json: Record<string, unknown>;
    version: number;
    effective_from: Date;
    is_proposed_default: boolean;
    updated_by: string | null;
    updated_at: Date;
  }>(
    `SELECT config_key, category, description, value_json, version, effective_from,
            is_proposed_default, updated_by, updated_at
       FROM platform_configs
      ORDER BY category ASC, config_key ASC`,
  );
  return res.rows.map((r) => ({
    configKey: r.config_key,
    category: r.category,
    description: r.description,
    value: r.value_json ?? {},
    version: r.version,
    effectiveFrom: new Date(r.effective_from).toISOString(),
    isProposedDefault: r.is_proposed_default,
    updatedBy: r.updated_by,
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function listConfigVersions(
  tx: DbQueryClient,
  configKey: string,
): Promise<PlatformConfigVersionDto[]> {
  const res = await tx.query<{
    id: string;
    config_key: string;
    version: number;
    value_json: Record<string, unknown>;
    effective_from: Date;
    reason: string;
    changed_by: string | null;
    created_at: Date;
  }>(
    `SELECT id, config_key, version, value_json, effective_from, reason, changed_by, created_at
       FROM platform_config_versions
      WHERE config_key = $1
      ORDER BY version DESC
      LIMIT 50`,
    [configKey],
  );
  return res.rows.map((r) => ({
    id: r.id,
    configKey: r.config_key,
    version: r.version,
    value: r.value_json ?? {},
    effectiveFrom: new Date(r.effective_from).toISOString(),
    reason: r.reason,
    changedBy: r.changed_by,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function updateConfig(
  tx: DbQueryClient,
  args: {
    configKey: string;
    value: Record<string, unknown>;
    effectiveFrom?: string;
    expectedVersion?: number;
    reason: string;
    actorUserId: string;
    requestId: string;
  },
): Promise<PlatformConfigDto> {
  assertNoSecretsInConfig(args.value);

  const curRes = await tx.query<{
    config_key: string;
    category: string;
    description: string | null;
    value_json: Record<string, unknown>;
    version: number;
  }>(
    `SELECT config_key, category, description, value_json, version
       FROM platform_configs WHERE config_key = $1 FOR UPDATE`,
    [args.configKey],
  );
  const cur = curRes.rows[0];
  if (!cur) {
    throw new AppError(404, 'NOT_FOUND', `Configuration key "${args.configKey}" not found`);
  }
  if (args.expectedVersion !== undefined && args.expectedVersion !== cur.version) {
    throw new AppError(
      409,
      'VERSION_CONFLICT',
      `Configuration "${args.configKey}" was modified concurrently (expected v${args.expectedVersion}, found v${cur.version}).`,
    );
  }

  const nextVersion = cur.version + 1;
  const effectiveAt = args.effectiveFrom ? new Date(args.effectiveFrom) : new Date();

  const upd = await tx.query<{
    config_key: string;
    category: string;
    description: string | null;
    value_json: Record<string, unknown>;
    version: number;
    effective_from: Date;
    is_proposed_default: boolean;
    updated_by: string | null;
    updated_at: Date;
  }>(
    `UPDATE platform_configs
        SET value_json = $2::jsonb,
            version = $3,
            effective_from = $4,
            is_proposed_default = false,
            updated_by = $5,
            updated_at = now()
      WHERE config_key = $1
      RETURNING config_key, category, description, value_json, version, effective_from,
                is_proposed_default, updated_by, updated_at`,
    [args.configKey, JSON.stringify(args.value), nextVersion, effectiveAt, args.actorUserId],
  );

  await tx.query(
    `INSERT INTO platform_config_versions (config_key, version, value_json, effective_from, reason, changed_by)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6)`,
    [args.configKey, nextVersion, JSON.stringify(args.value), effectiveAt, args.reason, args.actorUserId],
  );

  await writeAuditEvent(tx, {
    organizationId: null,
    isPlatformEvent: true,
    actorUserId: args.actorUserId,
    actorRole: 'super_admin',
    action: 'super_admin.platform_config_updated',
    entityType: 'platform_config',
    entityId: args.configKey,
    reason: args.reason,
    beforeJson: { version: cur.version, value: cur.value_json },
    afterJson: { version: nextVersion, value: args.value, effectiveFrom: effectiveAt.toISOString() },
    requestId: args.requestId,
  });

  invalidateConfigCache(args.configKey);
  const r = upd.rows[0]!;
  return {
    configKey: r.config_key,
    category: r.category,
    description: r.description,
    value: r.value_json ?? {},
    version: r.version,
    effectiveFrom: new Date(r.effective_from).toISOString(),
    isProposedDefault: r.is_proposed_default,
    updatedBy: r.updated_by,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function rollbackConfig(
  tx: DbQueryClient,
  args: {
    configKey: string;
    targetVersion: number;
    reason: string;
    actorUserId: string;
    requestId: string;
  },
): Promise<PlatformConfigDto> {
  const targetRes = await tx.query<{ value_json: Record<string, unknown> }>(
    `SELECT value_json FROM platform_config_versions
      WHERE config_key = $1 AND version = $2 LIMIT 1`,
    [args.configKey, args.targetVersion],
  );
  const target = targetRes.rows[0];
  if (!target) {
    throw new AppError(
      404,
      'NOT_FOUND',
      `Version ${args.targetVersion} of "${args.configKey}" was not found`,
    );
  }
  return updateConfig(tx, {
    configKey: args.configKey,
    value: target.value_json,
    reason: `Rollback to v${args.targetVersion}: ${args.reason}`,
    actorUserId: args.actorUserId,
    requestId: args.requestId,
  });
}

/**
 * Global maintenance mode guard driven by centralized `maintenance.policy` config.
 * Allows health checks, login, and Super Admin API paths so admins can always disable maintenance.
 */
export const maintenanceGuard = createMiddleware<AppEnv>(async (c, next) => {
  const path = c.req.path;
  if (
    path === '/api/v1/health' ||
    path.startsWith('/api/v1/auth/') ||
    path.startsWith('/api/v1/admin/')
  ) {
    await next();
    return;
  }

  const db = c.get('db');
  const policy = await db
    .withPlatformTx((tx) =>
      getConfig<{ enabled: boolean; message?: string }>(tx, 'maintenance.policy', {
        enabled: false,
      }),
    )
    .catch(() => ({ enabled: false as boolean, message: undefined as string | undefined }));

  if (policy.enabled) {
    throw new AppError(
      503,
      'MAINTENANCE_MODE',
      policy.message ?? 'GYMPULSE is temporarily undergoing scheduled maintenance.',
    );
  }

  await next();
});
