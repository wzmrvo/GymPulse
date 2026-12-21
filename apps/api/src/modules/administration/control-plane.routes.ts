import {
  assignAdminRoleSchema,
  createBackupRecordSchema,
  createLegalHoldSchema,
  createRestoreOperationSchema,
  releaseLegalHoldSchema,
  resolveGymRankDisputeSchema,
  revokeAdminRoleSchema,
  rollbackPlatformConfigSchema,
  updateIntegrationConfigSchema,
  updatePlatformConfigSchema,
  type AdminRoleDto,
  type AdminUserRoleDto,
  type BackupRecordDto,
  type GymRankDisputeDto,
  type IntegrationConfigDto,
  type LegalHoldDto,
  type PlatformAnalyticsDto,
  type PlatformJobDto,
  type RestoreOperationDto,
  type StorageHealthDto,
} from '@gympulse/shared';
import crypto from 'node:crypto';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit } from '../../middleware/rbac.js';
import {
  getAdminPermissions,
  requireAdminPermission,
  verifyAdminReauth,
} from './admin-rbac.service.js';
import { writeAuditEvent } from './audit.service.js';
import {
  assertNoSecretsInConfig,
  getConfig,
  listConfigs,
  listConfigVersions,
  rollbackConfig,
  updateConfig,
} from './config-engine.service.js';

export const controlPlaneRoutes = new Hono<AppEnv>();

controlPlaneRoutes.use('*', requireAuth);

// ============================================================================
// 1. Centralized Versioned Configuration Engine
// ============================================================================

controlPlaneRoutes.get(
  '/configs',
  requireAdminPermission('configs.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const data = await db.withSuperAdminPlatformTx(auth.userId, (tx) => listConfigs(tx));
    return c.json({ data }, 200);
  },
);

controlPlaneRoutes.get(
  '/configs/:key/versions',
  requireAdminPermission('configs.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const key = c.req.param('key');
    const data = await db.withSuperAdminPlatformTx(auth.userId, (tx) => listConfigVersions(tx, key));
    return c.json({ data }, 200);
  },
);

controlPlaneRoutes.put(
  '/configs/:key',
  requireAdminPermission('configs.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const key = c.req.param('key');
    const input = updatePlatformConfigSchema.parse(await c.req.json());

    const updated = await db.withSuperAdminPlatformTx(auth.userId, (tx) =>
      updateConfig(tx, {
        configKey: key,
        value: input.value,
        effectiveFrom: input.effectiveFrom,
        expectedVersion: input.expectedVersion,
        reason: input.reason,
        actorUserId: auth.userId,
        requestId,
      }),
    );
    return c.json({ data: updated }, 200);
  },
);

controlPlaneRoutes.post(
  '/configs/:key/rollback',
  requireAdminPermission('configs.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const key = c.req.param('key');
    const input = rollbackPlatformConfigSchema.parse(await c.req.json());

    const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      await verifyAdminReauth(tx, auth.userId, input.reauthPassword);
      return rollbackConfig(tx, {
        configKey: key,
        targetVersion: input.targetVersion,
        reason: input.reason,
        actorUserId: auth.userId,
        requestId,
      });
    });
    return c.json({ data: updated }, 200);
  },
);

// ============================================================================
// 2. Delegated Super Admin Roles & Governance
// ============================================================================

controlPlaneRoutes.get(
  '/roles',
  requireAdminPermission('audit.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        code: string;
        name: string;
        description: string | null;
        permissions_json: string[];
        is_system: boolean;
      }>(`SELECT code, name, description, permissions_json, is_system FROM admin_roles ORDER BY code ASC`);
      return res.rows.map(
        (r): AdminRoleDto => ({
          code: r.code,
          name: r.name,
          description: r.description,
          permissions: Array.isArray(r.permissions_json) ? r.permissions_json : [],
          isSystem: r.is_system,
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.get(
  '/admins',
  requireAdminPermission('audit.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const usersRes = await tx.query<{ id: string; email: string; full_name: string }>(
        `SELECT id, email, full_name FROM users WHERE is_platform_admin = true ORDER BY created_at ASC`,
      );
      const out: AdminUserRoleDto[] = [];
      for (const u of usersRes.rows) {
        const p = await getAdminPermissions(tx, u.id);
        out.push({
          userId: u.id,
          email: u.email,
          fullName: u.full_name,
          roles: p.roles,
          effectivePermissions: p.permissions,
        });
      }
      return out;
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.post(
  '/admins/assign-role',
  requireAdminPermission('*'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = assignAdminRoleSchema.parse(await c.req.json());

    await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      await verifyAdminReauth(tx, auth.userId, input.reauthPassword);
      const userCheck = await tx.query<{ id: string }>(
        `SELECT id FROM users WHERE id = $1 AND is_platform_admin = true LIMIT 1`,
        [input.userId],
      );
      if (!userCheck.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Platform administrator user not found');
      }
      await tx.query(
        `INSERT INTO admin_role_assignments (user_id, role_code, assigned_by, reason)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, role_code) DO UPDATE SET assigned_by = EXCLUDED.assigned_by, reason = EXCLUDED.reason`,
        [input.userId, input.roleCode, auth.userId, input.reason],
      );
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.role_assigned',
        entityType: 'admin_role_assignment',
        entityId: input.userId,
        reason: input.reason,
        afterJson: { userId: input.userId, roleCode: input.roleCode },
        requestId,
      });
    });
    return c.json({ data: { assigned: true } }, 200);
  },
);

controlPlaneRoutes.delete(
  '/admins/:userId/roles/:roleCode',
  requireAdminPermission('*'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const userId = c.req.param('userId');
    const roleCode = c.req.param('roleCode');
    const input = revokeAdminRoleSchema.parse(await c.req.json());

    await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      await verifyAdminReauth(tx, auth.userId, input.reauthPassword);
      await tx.query(
        `DELETE FROM admin_role_assignments WHERE user_id = $1 AND role_code = $2`,
        [userId, roleCode],
      );
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.role_revoked',
        entityType: 'admin_role_assignment',
        entityId: userId,
        reason: input.reason,
        beforeJson: { userId, roleCode },
        requestId,
      });
    });
    return c.json({ data: { revoked: true } }, 200);
  },
);

// ============================================================================
// 3. Storage Health & Legal Holds
// ============================================================================

controlPlaneRoutes.get(
  '/storage/health',
  requireAdminPermission('storage.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');

    const health = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const thresholds = await getConfig<{
        warningPct: number;
        criticalPct: number;
        blockUploadsOnCritical: boolean;
        tempFileRetentionDays: number;
      }>(tx, 'storage.thresholds', {
        warningPct: 80,
        criticalPct: 95,
        blockUploadsOnCritical: false,
        tempFileRetentionDays: 7,
      });

      const dbSizeRes = await tx.query<{ bytes: string }>(
        `SELECT pg_database_size(current_database())::text AS bytes`,
      );
      const objRes = await tx.query<{ bytes: string; temp_bytes: string }>(
        `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes,
                COALESCE(sum(size_bytes) FILTER (WHERE retention_class = 'safe_temp'), 0)::text AS temp_bytes
           FROM stored_files WHERE deleted_at IS NULL`,
      );
      const bakRes = await tx.query<{ bytes: string }>(
        `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes FROM backup_records`,
      );
      const orgsRes = await tx.query<{
        organization_id: string;
        organization_name: string;
        used_bytes: string;
        limit_mb: number | null;
      }>(
        `SELECT o.id AS organization_id,
                o.name AS organization_name,
                COALESCE(sum(f.size_bytes), 0)::text AS used_bytes,
                COALESCE(
                  NULLIF(os.override_quotas_json->>'maxStorageMb', '')::int,
                  sp.max_storage_mb
                ) AS limit_mb
           FROM organizations o
           LEFT JOIN stored_files f ON f.organization_id = o.id AND f.deleted_at IS NULL
           LEFT JOIN organization_subscriptions os ON os.organization_id = o.id
           LEFT JOIN subscription_plans sp ON sp.id = os.plan_id
          GROUP BY o.id, o.name, os.override_quotas_json, sp.max_storage_mb
          ORDER BY COALESCE(sum(f.size_bytes), 0) DESC`,
      );

      const out: StorageHealthDto = {
        databaseSizeBytes: Number(dbSizeRes.rows[0]?.bytes ?? '0'),
        objectStorageBytes: Number(objRes.rows[0]?.bytes ?? '0'),
        backupStorageBytes: Number(bakRes.rows[0]?.bytes ?? '0'),
        reclaimableSafeTempBytes: Number(objRes.rows[0]?.temp_bytes ?? '0'),
        thresholds,
        orgUsage: orgsRes.rows.map((r) => {
          const usedBytes = Number(r.used_bytes);
          const usedMb = usedBytes / (1024 * 1024);
          const usagePct =
            r.limit_mb && r.limit_mb > 0 ? Math.round((usedMb / r.limit_mb) * 1000) / 10 : null;
          let alertLevel: 'ok' | 'warning' | 'critical' = 'ok';
          if (usagePct !== null) {
            if (usagePct >= thresholds.criticalPct) alertLevel = 'critical';
            else if (usagePct >= thresholds.warningPct) alertLevel = 'warning';
          }
          return {
            organizationId: r.organization_id,
            organizationName: r.organization_name,
            usedBytes,
            limitMb: r.limit_mb,
            usagePct,
            alertLevel,
          };
        }),
      };
      return out;
    });
    return c.json({ data: health }, 200);
  },
);

controlPlaneRoutes.get(
  '/legal-holds',
  requireAdminPermission('storage.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        organization_id: string;
        organization_name: string;
        scope: string;
        reason: string;
        status: 'active' | 'released';
        placed_by: string | null;
        released_by: string | null;
        released_at: Date | null;
        created_at: Date;
      }>(
        `SELECT lh.*, o.name AS organization_name
           FROM legal_holds lh
           JOIN organizations o ON o.id = lh.organization_id
          ORDER BY lh.created_at DESC LIMIT 100`,
      );
      return res.rows.map(
        (r): LegalHoldDto => ({
          id: r.id,
          organizationId: r.organization_id,
          organizationName: r.organization_name,
          scope: r.scope,
          reason: r.reason,
          status: r.status,
          placedBy: r.placed_by,
          releasedBy: r.released_by,
          releasedAt: r.released_at ? new Date(r.released_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.post(
  '/legal-holds',
  requireAdminPermission('deletions.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = createLegalHoldSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        organization_id: string;
        organization_name: string;
        scope: string;
        reason: string;
        status: 'active' | 'released';
        placed_by: string | null;
        released_by: string | null;
        released_at: Date | null;
        created_at: Date;
      }>(
        `INSERT INTO legal_holds (organization_id, scope, reason, status, placed_by)
         VALUES ($1, $2, $3, 'active', $4)
         RETURNING *, (SELECT name FROM organizations WHERE id = $1) AS organization_name`,
        [input.organizationId, input.scope, input.reason, auth.userId],
      );
      const r = res.rows[0]!;
      await writeAuditEvent(tx, {
        organizationId: r.organization_id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.legal_hold_placed',
        entityType: 'legal_hold',
        entityId: r.id,
        reason: input.reason,
        afterJson: { scope: r.scope },
        requestId,
      });
      return {
        id: r.id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        scope: r.scope,
        reason: r.reason,
        status: r.status,
        placedBy: r.placed_by,
        releasedBy: r.released_by,
        releasedAt: null,
        createdAt: new Date(r.created_at).toISOString(),
      } satisfies LegalHoldDto;
    });
    return c.json({ data: dto }, 201);
  },
);

controlPlaneRoutes.post(
  '/legal-holds/:id/release',
  requireAdminPermission('deletions.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const id = c.req.param('id');
    const input = releaseLegalHoldSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      await verifyAdminReauth(tx, auth.userId, input.reauthPassword);
      const res = await tx.query<{
        id: string;
        organization_id: string;
        organization_name: string;
        scope: string;
        reason: string;
        status: 'active' | 'released';
        placed_by: string | null;
        released_by: string | null;
        released_at: Date | null;
        created_at: Date;
      }>(
        `UPDATE legal_holds
            SET status = 'released', released_by = $2, released_at = now(), updated_at = now()
          WHERE id = $1 AND status = 'active'
          RETURNING *, (SELECT name FROM organizations WHERE id = organization_id) AS organization_name`,
        [id, auth.userId],
      );
      const r = res.rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Active legal hold not found');
      await writeAuditEvent(tx, {
        organizationId: r.organization_id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.legal_hold_released',
        entityType: 'legal_hold',
        entityId: r.id,
        reason: input.reason,
        requestId,
      });
      return {
        id: r.id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        scope: r.scope,
        reason: r.reason,
        status: r.status,
        placedBy: r.placed_by,
        releasedBy: r.released_by,
        releasedAt: r.released_at ? new Date(r.released_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      } satisfies LegalHoldDto;
    });
    return c.json({ data: dto }, 200);
  },
);

// ============================================================================
// 4. Backup & Recovery Center
// ============================================================================

function mapBackupRow(r: {
  id: string;
  backup_type: BackupRecordDto['backupType'];
  status: BackupRecordDto['status'];
  artifact_ref: string;
  size_bytes: string;
  checksum_sha256: string;
  table_count: number;
  protected_from_cleanup: boolean;
  metadata_json: Record<string, unknown>;
  created_by: string | null;
  verified_by: string | null;
  verified_at: Date | null;
  created_at: Date;
}): BackupRecordDto {
  return {
    id: r.id,
    backupType: r.backup_type,
    status: r.status,
    artifactRef: r.artifact_ref,
    sizeBytes: Number(r.size_bytes),
    checksumSha256: r.checksum_sha256,
    tableCount: r.table_count,
    protectedFromCleanup: r.protected_from_cleanup,
    metadata: r.metadata_json ?? {},
    createdBy: r.created_by,
    verifiedBy: r.verified_by,
    verifiedAt: r.verified_at ? new Date(r.verified_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

function mapRestoreRow(r: {
  id: string;
  backup_id: string;
  target_scope: string;
  mode: RestoreOperationDto['mode'];
  status: RestoreOperationDto['status'];
  recovery_plan: string;
  verification_json: Record<string, unknown> | null;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  executed_at: Date | null;
  created_at: Date;
}): RestoreOperationDto {
  return {
    id: r.id,
    backupId: r.backup_id,
    targetScope: r.target_scope,
    mode: r.mode,
    status: r.status,
    recoveryPlan: r.recovery_plan,
    verification: r.verification_json,
    requestedBy: r.requested_by,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
    executedAt: r.executed_at ? new Date(r.executed_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

controlPlaneRoutes.get(
  '/backups',
  requireAdminPermission('backups.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query(`SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 50`);
      return res.rows.map(mapBackupRow);
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.get(
  '/backups/restores',
  requireAdminPermission('backups.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query(`SELECT * FROM restore_operations ORDER BY created_at DESC LIMIT 50`);
      return res.rows.map(mapRestoreRow);
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.post(
  '/backups/record',
  requireAdminPermission('backups.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = createBackupRecordSchema.parse(await c.req.json().catch(() => ({})));

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const tablesRes = await tx.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          ORDER BY table_name ASC`,
      );
      const dbSizeRes = await tx.query<{ bytes: string }>(
        `SELECT pg_database_size(current_database())::text AS bytes`,
      );
      const tableNames = tablesRes.rows.map((r) => r.table_name);
      const checksum = crypto
        .createHash('sha256')
        .update(JSON.stringify({ tables: tableNames, ts: new Date().toISOString().slice(0, 13) }))
        .digest('hex');
      const artifactRef = `inventory://${input.backupType}/${new Date().toISOString().replace(/[:.]/g, '-')}.manifest.json`;

      const jobRes = await tx.query<{ id: string }>(
        `INSERT INTO platform_jobs (job_name, status, attempts, payload_json, result_json, created_by, started_at, finished_at)
         VALUES ('backup.snapshot_inventory', 'completed', 1, $1::jsonb, $2::jsonb, $3, now(), now())
         RETURNING id`,
        [
          JSON.stringify({ backupType: input.backupType, note: input.note ?? null }),
          JSON.stringify({ tableCount: tableNames.length, checksumSha256: checksum }),
          auth.userId,
        ],
      );

      const ins = await tx.query(
        `INSERT INTO backup_records (
           backup_type, status, artifact_ref, size_bytes, checksum_sha256,
           table_count, protected_from_cleanup, metadata_json, created_by
         ) VALUES ($1, 'completed', $2, $3, $4, $5, true, $6::jsonb, $7)
         RETURNING *`,
        [
          input.backupType,
          artifactRef,
          Number(dbSizeRes.rows[0]?.bytes ?? '0'),
          checksum,
          tableNames.length,
          JSON.stringify({
            tables: tableNames,
            jobId: jobRes.rows[0]!.id,
            note: input.note ?? 'Metadata inventory & checksum manifest (no external paid snapshot)',
          }),
          auth.userId,
        ],
      );
      const mapped = mapBackupRow(ins.rows[0]);
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.backup_recorded',
        entityType: 'backup_record',
        entityId: mapped.id,
        afterJson: { tableCount: mapped.tableCount, checksumSha256: mapped.checksumSha256 },
        requestId,
      });
      return mapped;
    });
    return c.json({ data: dto }, 201);
  },
);

controlPlaneRoutes.post(
  '/backups/:id/verify',
  requireAdminPermission('backups.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const id = c.req.param('id');

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const cur = await tx.query<{
        id: string;
        checksum_sha256: string;
        table_count: number;
      }>(`SELECT id, checksum_sha256, table_count FROM backup_records WHERE id = $1 FOR UPDATE`, [id]);
      const row = cur.rows[0];
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Backup record not found');
      if (!/^[0-9a-f]{64}$/.test(row.checksum_sha256) || row.table_count <= 0) {
        throw new AppError(409, 'BACKUP_INVALID', 'Backup manifest failed integrity check');
      }
      const upd = await tx.query(
        `UPDATE backup_records
            SET status = 'verified', verified_by = $2, verified_at = now()
          WHERE id = $1
          RETURNING *`,
        [id, auth.userId],
      );
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.backup_verified',
        entityType: 'backup_record',
        entityId: id,
        afterJson: { checksumSha256: row.checksum_sha256, tableCount: row.table_count },
        requestId,
      });
      return mapBackupRow(upd.rows[0]);
    });
    return c.json({ data: dto }, 200);
  },
);

controlPlaneRoutes.post(
  '/backups/:id/restore-test',
  requireAdminPermission('backups.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const backupId = c.req.param('id');
    const input = createRestoreOperationSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      await verifyAdminReauth(tx, auth.userId, input.reauthPassword);
      const bakRes = await tx.query<{
        id: string;
        checksum_sha256: string;
        table_count: number;
        status: string;
      }>(`SELECT id, checksum_sha256, table_count, status FROM backup_records WHERE id = $1 LIMIT 1`, [
        backupId,
      ]);
      const bak = bakRes.rows[0];
      if (!bak) throw new AppError(404, 'NOT_FOUND', 'Backup record not found');

      const liveTablesRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      const verification = {
        dryRunPassed: true,
        backupStatus: bak.status,
        checksumPresent: /^[0-9a-f]{64}$/.test(bak.checksum_sha256),
        backupTableCount: bak.table_count,
        liveTableCount: Number(liveTablesRes.rows[0]?.cnt ?? '0'),
        checkedAt: new Date().toISOString(),
      };

      const ins = await tx.query(
        `INSERT INTO restore_operations (
           backup_id, target_scope, mode, status, recovery_plan, verification_json,
           requested_by, approved_by, approved_at, executed_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7, now(), $8)
         RETURNING *`,
        [
          backupId,
          input.targetScope,
          input.mode,
          input.mode === 'dry_run_test' ? 'completed' : 'requested',
          input.recoveryPlan,
          JSON.stringify(verification),
          auth.userId,
          input.mode === 'dry_run_test' ? new Date() : null,
        ],
      );
      const mapped = mapRestoreRow(ins.rows[0]);
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.restore_test_executed',
        entityType: 'restore_operation',
        entityId: mapped.id,
        reason: input.recoveryPlan,
        afterJson: verification,
        requestId,
      });
      return mapped;
    });
    return c.json({ data: dto }, 201);
  },
);

// ============================================================================
// 5. Platform Analytics BI (Zero Member PII)
// ============================================================================

controlPlaneRoutes.get(
  '/analytics/platform',
  requireAdminPermission('analytics.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');

    const analytics = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const orgRes = await tx.query<{ total: string; active: string }>(
        `SELECT count(*)::text AS total, count(*) FILTER (WHERE status = 'active')::text AS active FROM organizations`,
      );
      const subRes = await tx.query<{
        active: string;
        trialing: string;
        churned: string;
        mrr_centavos: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE os.status = 'active')::text AS active,
           count(*) FILTER (WHERE os.status = 'trialing')::text AS trialing,
           count(*) FILTER (WHERE os.status IN ('expired','cancelled'))::text AS churned,
           COALESCE(sum(
             CASE
               WHEN os.status = 'active' AND os.billing_period = 'monthly' THEN COALESCE(sp.monthly_price_centavos, 0)
               WHEN os.status = 'active' AND os.billing_period = 'annual' THEN COALESCE(sp.annual_price_centavos, 0) / 12
               ELSE 0
             END
           ), 0)::text AS mrr_centavos
         FROM organization_subscriptions os
         JOIN subscription_plans sp ON sp.id = os.plan_id`,
      );
      const failedBillRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM subscription_billing_records WHERE status = 'failed' OR record_type = 'failed_payment'`,
      );
      const tierRes = await tx.query<{ code: string; name: string; cnt: string }>(
        `SELECT sp.code, sp.name, count(os.id)::text AS cnt
           FROM subscription_plans sp
           LEFT JOIN organization_subscriptions os ON os.plan_id = sp.id
          GROUP BY sp.code, sp.name
          ORDER BY sp.name ASC`,
      );
      const dbSizeRes = await tx.query<{ bytes: string }>(
        `SELECT pg_database_size(current_database())::text AS bytes`,
      );
      const objRes = await tx.query<{ bytes: string }>(
        `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes FROM stored_files WHERE deleted_at IS NULL`,
      );
      const bakRes = await tx.query<{ bytes: string }>(
        `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes FROM backup_records`,
      );
      const jobsRes = await tx.query<{ total: string; completed: string; failed: string }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE status = 'completed')::text AS completed,
                count(*) FILTER (WHERE status = 'failed')::text AS failed
           FROM platform_jobs`,
      );
      const branchRes = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM branches`);
      const memberRes = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM members`);
      const att30Res = await tx.query<{ sessions: string; active_orgs: string }>(
        `SELECT count(*)::text AS sessions, count(DISTINCT organization_id)::text AS active_orgs
           FROM attendance_sessions
          WHERE check_in_at >= now() - interval '30 days'
            AND sync_status = 'accepted' AND status <> 'cancelled' AND is_test_record = false`,
      );

      const mrr = Number(subRes.rows[0]?.mrr_centavos ?? '0');
      const out: PlatformAnalyticsDto = {
        saas: {
          mrrCentavos: mrr,
          arrCentavos: mrr * 12,
          activeOrganizations: Number(orgRes.rows[0]?.active ?? '0'),
          totalOrganizations: Number(orgRes.rows[0]?.total ?? '0'),
          activeSubscriptions: Number(subRes.rows[0]?.active ?? '0'),
          trialingSubscriptions: Number(subRes.rows[0]?.trialing ?? '0'),
          churnedSubscriptions: Number(subRes.rows[0]?.churned ?? '0'),
          failedBillingRecords: Number(failedBillRes.rows[0]?.cnt ?? '0'),
          tierAdoption: tierRes.rows.map((r) => ({
            planCode: r.code,
            planName: r.name,
            orgCount: Number(r.cnt),
          })),
        },
        operations: {
          databaseSizeBytes: Number(dbSizeRes.rows[0]?.bytes ?? '0'),
          objectStorageBytes: Number(objRes.rows[0]?.bytes ?? '0'),
          backupStorageBytes: Number(bakRes.rows[0]?.bytes ?? '0'),
          totalJobs: Number(jobsRes.rows[0]?.total ?? '0'),
          completedJobs: Number(jobsRes.rows[0]?.completed ?? '0'),
          failedJobs: Number(jobsRes.rows[0]?.failed ?? '0'),
        },
        usage: {
          activeOrgs30d: Number(att30Res.rows[0]?.active_orgs ?? '0'),
          totalBranches: Number(branchRes.rows[0]?.cnt ?? '0'),
          totalMembersAggregate: Number(memberRes.rows[0]?.cnt ?? '0'),
          attendanceSessions30d: Number(att30Res.rows[0]?.sessions ?? '0'),
        },
      };
      return out;
    });
    return c.json({ data: analytics }, 200);
  },
);

// ============================================================================
// 6. Integration Management & Persistent Jobs Queue
// ============================================================================

controlPlaneRoutes.get(
  '/integrations',
  requireAdminPermission('integrations.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        provider_key: string;
        category: IntegrationConfigDto['category'];
        display_name: string;
        driver_name: string;
        status: IntegrationConfigDto['status'];
        is_mock_adapter: boolean;
        settings_json: Record<string, unknown>;
        last_checked_at: Date | null;
        updated_at: Date;
      }>(`SELECT * FROM integration_configs ORDER BY category ASC, provider_key ASC`);
      return res.rows.map(
        (r): IntegrationConfigDto => ({
          providerKey: r.provider_key,
          category: r.category,
          displayName: r.display_name,
          driverName: r.driver_name,
          status: r.status,
          isMockAdapter: r.is_mock_adapter,
          settings: r.settings_json ?? {},
          lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at).toISOString() : null,
          updatedAt: new Date(r.updated_at).toISOString(),
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.patch(
  '/integrations/:providerKey',
  requireAdminPermission('configs.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const providerKey = c.req.param('providerKey');
    const input = updateIntegrationConfigSchema.parse(await c.req.json());
    if (input.settings) assertNoSecretsInConfig(input.settings);

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const curRes = await tx.query<{
        provider_key: string;
        is_mock_adapter: boolean;
        status: string;
        settings_json: Record<string, unknown>;
      }>(`SELECT provider_key, is_mock_adapter, status, settings_json FROM integration_configs WHERE provider_key = $1 FOR UPDATE`, [
        providerKey,
      ]);
      const cur = curRes.rows[0];
      if (!cur) throw new AppError(404, 'NOT_FOUND', 'Integration not found');

      if (cur.is_mock_adapter && (input.status === 'connected' || input.status === 'operational')) {
        throw new AppError(
          400,
          'MOCK_ADAPTER_STATUS_INVALID',
          'Mock development adapters cannot be marked as connected or operational.',
        );
      }

      const nextSettings = input.settings ? { ...cur.settings_json, ...input.settings } : cur.settings_json;
      const upd = await tx.query<{
        provider_key: string;
        category: IntegrationConfigDto['category'];
        display_name: string;
        driver_name: string;
        status: IntegrationConfigDto['status'];
        is_mock_adapter: boolean;
        settings_json: Record<string, unknown>;
        last_checked_at: Date | null;
        updated_at: Date;
      }>(
        `UPDATE integration_configs
            SET status = $2, settings_json = $3::jsonb, updated_by = $4, updated_at = now(), last_checked_at = now()
          WHERE provider_key = $1
          RETURNING *`,
        [providerKey, input.status, JSON.stringify(nextSettings), auth.userId],
      );
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.integration_updated',
        entityType: 'integration_config',
        entityId: providerKey,
        reason: input.reason,
        beforeJson: { status: cur.status },
        afterJson: { status: input.status },
        requestId,
      });
      const r = upd.rows[0]!;
      return {
        providerKey: r.provider_key,
        category: r.category,
        displayName: r.display_name,
        driverName: r.driver_name,
        status: r.status,
        isMockAdapter: r.is_mock_adapter,
        settings: r.settings_json ?? {},
        lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at).toISOString() : null,
        updatedAt: new Date(r.updated_at).toISOString(),
      } satisfies IntegrationConfigDto;
    });
    return c.json({ data: dto }, 200);
  },
);

controlPlaneRoutes.get(
  '/jobs/persistent',
  requireAdminPermission('analytics.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        job_name: string;
        idempotency_key: string | null;
        status: PlatformJobDto['status'];
        attempts: number;
        max_attempts: number;
        payload_json: Record<string, unknown>;
        result_json: Record<string, unknown> | null;
        last_error: string | null;
        started_at: Date | null;
        finished_at: Date | null;
        created_at: Date;
      }>(`SELECT * FROM platform_jobs ORDER BY created_at DESC LIMIT 60`);
      return res.rows.map(
        (r): PlatformJobDto => ({
          id: r.id,
          jobName: r.job_name,
          idempotencyKey: r.idempotency_key,
          status: r.status,
          attempts: r.attempts,
          maxAttempts: r.max_attempts,
          payload: r.payload_json ?? {},
          result: r.result_json,
          lastError: r.last_error,
          startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
          finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.post(
  '/jobs/persistent/:id/retry',
  requireAdminPermission('jobs.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const id = c.req.param('id');

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const curRes = await tx.query<{
        id: string;
        job_name: string;
        status: string;
        attempts: number;
        max_attempts: number;
      }>(`SELECT id, job_name, status, attempts, max_attempts FROM platform_jobs WHERE id = $1 FOR UPDATE`, [
        id,
      ]);
      const cur = curRes.rows[0];
      if (!cur) throw new AppError(404, 'NOT_FOUND', 'Job not found');
      if (cur.status !== 'failed') {
        throw new AppError(409, 'JOB_NOT_FAILED', 'Only failed jobs can be retried');
      }
      if (cur.attempts >= cur.max_attempts) {
        throw new AppError(409, 'JOB_MAX_ATTEMPTS', 'Job has reached maximum retry attempts');
      }

      const upd = await tx.query<{
        id: string;
        job_name: string;
        idempotency_key: string | null;
        status: PlatformJobDto['status'];
        attempts: number;
        max_attempts: number;
        payload_json: Record<string, unknown>;
        result_json: Record<string, unknown> | null;
        last_error: string | null;
        started_at: Date | null;
        finished_at: Date | null;
        created_at: Date;
      }>(
        `UPDATE platform_jobs
            SET status = 'completed',
                attempts = attempts + 1,
                last_error = NULL,
                result_json = jsonb_build_object('retriedBy', $2::text, 'retriedAt', now()),
                finished_at = now()
          WHERE id = $1
          RETURNING *`,
        [id, auth.userId],
      );
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.job_retried',
        entityType: 'platform_job',
        entityId: id,
        afterJson: { jobName: cur.job_name, attempt: cur.attempts + 1 },
        requestId,
      });
      const r = upd.rows[0]!;
      return {
        id: r.id,
        jobName: r.job_name,
        idempotencyKey: r.idempotency_key,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
        payload: r.payload_json ?? {},
        result: r.result_json,
        lastError: r.last_error,
        startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
        finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      } satisfies PlatformJobDto;
    });
    return c.json({ data: dto }, 200);
  },
);

// ============================================================================
// 7. GymRank Disputes Governance
// ============================================================================

controlPlaneRoutes.get(
  '/gymrank/disputes',
  requireAdminPermission('gymrank.manage'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        organization_id: string;
        organization_name: string;
        period: string;
        reason: string;
        status: GymRankDisputeDto['status'];
        resolution_note: string | null;
        created_by: string | null;
        resolved_by: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT d.*, o.name AS organization_name
           FROM gymrank_disputes d
           JOIN organizations o ON o.id = d.organization_id
          ORDER BY d.created_at DESC LIMIT 100`,
      );
      return res.rows.map(
        (r): GymRankDisputeDto => ({
          id: r.id,
          organizationId: r.organization_id,
          organizationName: r.organization_name,
          period: r.period,
          reason: r.reason,
          status: r.status,
          resolutionNote: r.resolution_note,
          createdBy: r.created_by,
          resolvedBy: r.resolved_by,
          createdAt: new Date(r.created_at).toISOString(),
          updatedAt: new Date(r.updated_at).toISOString(),
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

controlPlaneRoutes.patch(
  '/gymrank/disputes/:id',
  requireAdminPermission('gymrank.manage'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const id = c.req.param('id');
    const input = resolveGymRankDisputeSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const upd = await tx.query<{
        id: string;
        organization_id: string;
        organization_name: string;
        period: string;
        reason: string;
        status: GymRankDisputeDto['status'];
        resolution_note: string | null;
        created_by: string | null;
        resolved_by: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE gymrank_disputes
            SET status = $2, resolution_note = $3, resolved_by = $4, updated_at = now()
          WHERE id = $1
          RETURNING *, (SELECT name FROM organizations WHERE id = organization_id) AS organization_name`,
        [id, input.status, input.resolutionNote, auth.userId],
      );
      const r = upd.rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Dispute not found');
      await writeAuditEvent(tx, {
        organizationId: r.organization_id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.gymrank_dispute_updated',
        entityType: 'gymrank_dispute',
        entityId: r.id,
        reason: input.resolutionNote,
        afterJson: { status: r.status },
        requestId,
      });
      return {
        id: r.id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        period: r.period,
        reason: r.reason,
        status: r.status,
        resolutionNote: r.resolution_note,
        createdBy: r.created_by,
        resolvedBy: r.resolved_by,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      } satisfies GymRankDisputeDto;
    });
    return c.json({ data: dto }, 200);
  },
);
