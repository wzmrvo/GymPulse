import { BYTES_PER_GB, bytesToGb } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { getOpsFailureCounters } from '../../lib/ops-counters.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';
import { requireAdminPermission } from './admin-rbac.service.js';
import { writeAuditEvent } from './audit.service.js';
import { getConfig } from './config-engine.service.js';

export const dataGovernanceRoutes = new Hono<AppEnv>();
export const adminCostRoutes = new Hono<AppEnv>();
export const adminPlatformMonitorRoutes = new Hono<AppEnv>();

dataGovernanceRoutes.use('*', requireAuth, rejectClientTenantOverride);
adminCostRoutes.use('*', requireAuth, requireAdminPermission('analytics.read'));
adminPlatformMonitorRoutes.use('*', requireAuth, requireAdminPermission('analytics.read'));

const reasonSchema = z.object({ reason: z.string().trim().min(5).max(400) }).strict();

const permanentDeleteMemberSchema = z
  .object({
    confirmation: z.literal('DELETE'),
    countdownStartedAt: z.string().datetime(),
    reason: z.string().trim().min(10).max(400),
  })
  .strict();

const erasureRequestSchema = z
  .object({
    memberId: z.string().uuid().nullable().optional(),
    requestedByName: z.string().trim().min(2).max(120),
    reason: z.string().trim().min(5).max(500).optional(),
  })
  .strict();

dataGovernanceRoutes.get('/overview', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    const byType = await tx.query<{ entity_type: string; bytes: string; cnt: string }>(
      `SELECT entity_type, COALESCE(sum(size_bytes), 0)::text AS bytes, count(*)::text AS cnt
         FROM stored_files
        WHERE organization_id = $1 AND deleted_at IS NULL
        GROUP BY entity_type`,
      [orgId],
    );
    const delMembers = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM members WHERE organization_id = $1 AND deleted_at IS NOT NULL`,
      [orgId],
    );
    const delFiles = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM stored_files WHERE organization_id = $1 AND deleted_at IS NOT NULL`,
      [orgId],
    );
    const delAttendance = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 AND deleted_at IS NOT NULL`,
      [orgId],
    );
    const erasures = await tx.query(
      `SELECT id, member_id, requested_by_name, reason, status, operation_id, requested_at
         FROM member_erasure_requests
        WHERE organization_id = $1
        ORDER BY requested_at DESC
        LIMIT 20`,
      [orgId],
    );

    const usedBytes = sub.usage.storageBytes?.used ?? 0;
    const limitBytes = sub.usage.storageBytes?.limit ?? null;
    const remainingBytes = limitBytes !== null ? Math.max(0, limitBytes - usedBytes) : null;
    const usedPct = limitBytes && limitBytes > 0 ? Math.min(100, Math.round((usedBytes / limitBytes) * 1000) / 10) : 0;

    return {
      storage: {
        usedBytes,
        limitBytes,
        remainingBytes,
        usedGb: bytesToGb(usedBytes),
        limitGb: limitBytes !== null ? bytesToGb(limitBytes) : null,
        remainingGb: remainingBytes !== null ? bytesToGb(remainingBytes) : null,
        usedPct,
        alertLevel: sub.usage.storageAlertLevel,
        breakdown: byType.rows.map((r) => ({
          category: r.entity_type,
          bytes: Number(r.bytes),
          gb: bytesToGb(Number(r.bytes)),
          count: Number(r.cnt),
        })),
        byCategory: byType.rows.map((r) => ({
          category: r.entity_type,
          bytes: Number(r.bytes),
          fileCount: Number(r.cnt),
        })),
      },
      deletedItemsCount: {
        members: Number(delMembers.rows[0]?.cnt ?? '0'),
        files: Number(delFiles.rows[0]?.cnt ?? '0'),
        attendance: Number(delAttendance.rows[0]?.cnt ?? '0'),
      },
      deletedCounts: {
        members: Number(delMembers.rows[0]?.cnt ?? '0'),
        files: Number(delFiles.rows[0]?.cnt ?? '0'),
        attendance: Number(delAttendance.rows[0]?.cnt ?? '0'),
      },
      erasureRequests: erasures.rows.map((r) => ({
        id: r.id,
        memberId: r.member_id,
        requestedByName: r.requested_by_name,
        reason: r.reason,
        status: r.status,
        operationId: r.operation_id,
        requestedAt: r.requested_at ? new Date(r.requested_at).toISOString() : null,
      })),
      legalNote: 'NEEDS_LEGAL_REVIEW: Data retention and erasure timelines require formal legal counsel sign-off.',
    };
  });

  return c.json({ data }, 200);
});

dataGovernanceRoutes.get('/deleted-items', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const members = await tx.query(
      `SELECT id, gym_id, full_name, deleted_at, delete_reason
         FROM members
        WHERE organization_id = $1 AND deleted_at IS NOT NULL
        ORDER BY deleted_at DESC LIMIT 50`,
      [orgId],
    );
    const files = await tx.query(
      `SELECT id, entity_type, mime_type, size_bytes, deleted_at
         FROM stored_files
        WHERE organization_id = $1 AND deleted_at IS NOT NULL
        ORDER BY deleted_at DESC LIMIT 50`,
      [orgId],
    );
    const attendance = await tx.query(
      `SELECT id, member_id, branch_id, check_in_at, deleted_at, delete_reason
         FROM attendance_sessions
        WHERE organization_id = $1 AND deleted_at IS NOT NULL
        ORDER BY deleted_at DESC LIMIT 50`,
      [orgId],
    );
    return { members: members.rows, files: files.rows, attendance: attendance.rows };
  });

  return c.json({ data }, 200);
});

// Soft-delete & restore: Members
dataGovernanceRoutes.post('/members/:id/soft-delete', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const input = reasonSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');
  const opId = `op_${crypto.randomUUID()}`;

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE members
          SET deleted_at = now(), deleted_by = $3, delete_reason = $4, status = 'archived', updated_at = now()
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [orgId, id, auth.userId, input.reason],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Active member not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.member_soft_deleted',
      entityType: 'member',
      entityId: id,
      reason: input.reason,
      afterJson: { operationId: opId, reclaimedStorage: false },
      requestId,
    });
  });
  return c.json({ data: { operationId: opId, softDeleted: true } }, 200);
});

dataGovernanceRoutes.post('/members/:id/restore', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE members
          SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, status = 'active', updated_at = now()
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NOT NULL AND anonymized_at IS NULL
        RETURNING id`,
      [orgId, id],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Restorable member not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.member_restored',
      entityType: 'member',
      entityId: id,
      requestId,
    });
  });
  return c.json({ data: { restored: true } }, 200);
});

// Single-item permanent anonymization (keeps financial transactions intact!)
dataGovernanceRoutes.post('/members/:id/anonymize-permanent', requireRoles('owner'), requireCsrf, rateLimit('write', 15), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const input = permanentDeleteMemberSchema.parse(await c.req.json());
  const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
  if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
    throw new AppError(400, 'COUNTDOWN_NOT_ELAPSED', 'Please wait for the 5-second safety countdown to complete before confirming permanent anonymization.');
  }

  const db = c.get('db');
  const requestId = c.get('requestId');
  const opId = `op_${crypto.randomUUID()}`;

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const holdRes = await tx.query(
      `SELECT 1 FROM legal_holds WHERE (organization_id = $1 OR organization_id IS NULL) AND status = 'active' LIMIT 1`,
      [orgId],
    );
    if (holdRes.rows[0]) {
      throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Permanent deletion is blocked by an active legal hold.');
    }
    const upd = await tx.query(
      `UPDATE members
          SET full_name = 'Deleted Member',
              normalized_name = 'deleted member',
              phone_e164 = NULL,
              notes = NULL,
              sms_consent = false,
              status = 'archived',
              deleted_at = COALESCE(deleted_at, now()),
              deleted_by = $3,
              delete_reason = $4,
              anonymized_at = now(),
              updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING id`,
      [orgId, id, auth.userId, input.reason],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    await tx.query(
      `UPDATE member_qr_tokens SET status = 'revoked' WHERE organization_id = $1 AND member_id = $2`,
      [orgId, id],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.member_anonymized_permanent',
      entityType: 'member',
      entityId: id,
      reason: input.reason,
      afterJson: { operationId: opId, transactionsPreserved: true },
      requestId,
    });
  });

  return c.json({ data: { operationId: opId, anonymized: true, transactionsPreserved: true } }, 200);
});

// Soft-delete & restore: Files
dataGovernanceRoutes.post('/files/:id/soft-delete', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const input = reasonSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE stored_files SET deleted_at = now() WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [orgId, id],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'File not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.file_soft_deleted',
      entityType: 'stored_file',
      entityId: id,
      reason: input.reason,
      requestId,
    });
  });
  return c.json({ data: { softDeleted: true } }, 200);
});

dataGovernanceRoutes.post('/files/:id/restore', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const db = c.get('db');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE stored_files SET deleted_at = NULL WHERE organization_id = $1 AND id = $2 AND deleted_at IS NOT NULL RETURNING id`,
      [orgId, id],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Deleted file not found');
  });
  return c.json({ data: { restored: true } }, 200);
});

// Soft-delete & restore: Attendance
dataGovernanceRoutes.post('/attendance/:id/soft-delete', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const input = reasonSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE attendance_sessions SET deleted_at = now(), deleted_by = $3, delete_reason = $4
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [orgId, id, auth.userId, input.reason],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Attendance record not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.attendance_soft_deleted',
      entityType: 'attendance_session',
      entityId: id,
      reason: input.reason,
      requestId,
    });
  });
  return c.json({ data: { softDeleted: true } }, 200);
});

dataGovernanceRoutes.post('/attendance/:id/restore', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const id = c.req.param('id');
  const db = c.get('db');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const upd = await tx.query(
      `UPDATE attendance_sessions SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NOT NULL RETURNING id`,
      [orgId, id],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Deleted attendance record not found');
  });
  return c.json({ data: { restored: true } }, 200);
});

// Member Erasure Requests (Stage A; NEEDS_LEGAL_REVIEW)
dataGovernanceRoutes.post('/erasure-requests', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = erasureRequestSchema.parse(await c.req.json());
  const db = c.get('db');
  const opId = `erasure_${crypto.randomUUID()}`;
  const requestId = c.get('requestId');

  const row = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const ins = await tx.query(
      `INSERT INTO member_erasure_requests (
         organization_id, member_id, requested_by_name, reason, status, operation_id
       ) VALUES ($1, $2, $3, $4, 'pending', $5)
       RETURNING *`,
      [orgId, input.memberId ?? null, input.requestedByName, input.reason ?? null, opId],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.erasure_request_logged',
      entityType: 'member_erasure_request',
      entityId: ins.rows[0]!.id,
      afterJson: { operationId: opId, marker: 'NEEDS_LEGAL_REVIEW' },
      requestId,
    });
    return ins.rows[0]!;
  });

  return c.json({ data: row }, 201);
});

// Organization closure request ONLY (never executes permanent org deletion in Stage A!)
dataGovernanceRoutes.post('/organization-closure-request', requireRoles('owner'), requireCsrf, rateLimit('write', 5), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = reasonSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await tx.query(
      `UPDATE organizations
          SET lifecycle_status = 'pending_deletion',
              closure_requested_at = now(),
              closure_reason = $2,
              updated_at = now()
        WHERE id = $1`,
      [orgId, input.reason],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'governance.org_closure_requested',
      entityType: 'organization',
      entityId: orgId,
      reason: input.reason,
      afterJson: { lifecycleStatus: 'pending_deletion', permanentDeletionExecuted: false },
      requestId,
    });
  });

  return c.json({ data: { lifecycleStatus: 'pending_deletion', permanentDeletionExecuted: false } }, 200);
});

// ============================================================================
// P1: Super Admin Cost-to-Serve Metering & Margin View
// ============================================================================
adminCostRoutes.get('/', rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');

  const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const unitCosts = await getConfig<{
      smsCentavosPerMessage: number;
      storageCentavosPerGbMonth: number;
      apiCentavosPer10kRequests: number;
      dbCentavosPerHour: number;
      highCostAlertPct: number;
    }>(tx, 'cost_to_serve.unit_costs', {
      smsCentavosPerMessage: 65,
      storageCentavosPerGbMonth: 250,
      apiCentavosPer10kRequests: 50,
      dbCentavosPerHour: 100,
      highCostAlertPct: 40,
    });

    const orgsRes = await tx.query<{
      organization_id: string;
      organization_name: string;
      plan_code: string;
      plan_name: string;
      monthly_price_centavos: string | null;
      storage_bytes: string;
      sms_sent: string;
    }>(
      `SELECT o.id AS organization_id, o.name AS organization_name,
              sp.code AS plan_code, sp.name AS plan_name,
              sp.monthly_price_centavos::text,
              COALESCE((SELECT sum(sf.size_bytes) FROM stored_files sf WHERE sf.organization_id = o.id AND sf.deleted_at IS NULL), 0)::text AS storage_bytes,
              COALESCE((SELECT sum(abs(sl.credits_delta)) FROM sms_credit_ledger sl WHERE sl.organization_id = o.id AND sl.entry_type = 'debit' AND sl.created_at >= date_trunc('month', now())), 0)::text AS sms_sent
         FROM organizations o
         JOIN organization_subscriptions os ON os.organization_id = o.id
         JOIN subscription_plans sp ON sp.id = os.plan_id
        ORDER BY o.created_at DESC
        LIMIT 100`,
    );

    return {
      unitCosts,
      organizations: orgsRes.rows.map((r) => {
        const revenueCentavos = Number(r.monthly_price_centavos ?? '0');
        const smsSent = Number(r.sms_sent);
        const storageGb = Number(r.storage_bytes) / BYTES_PER_GB;
        const estimatedCostCentavos = Math.round(
          smsSent * unitCosts.smsCentavosPerMessage + storageGb * unitCosts.storageCentavosPerGbMonth,
        );
        const costToPricePct =
          revenueCentavos > 0
            ? Math.round((estimatedCostCentavos / revenueCentavos) * 1000) / 10
            : 0;
        return {
          organizationId: r.organization_id,
          organizationName: r.organization_name,
          planCode: r.plan_code,
          planName: r.plan_name,
          revenueCentavos,
          smsSent,
          storageGb: Math.round(storageGb * 100) / 100,
          estimatedCostCentavos,
          marginCentavos: revenueCentavos - estimatedCostCentavos,
          costToPricePct,
          flaggedHighCost: costToPricePct >= unitCosts.highCostAlertPct,
        };
      }),
    };
  });

  return c.json({ data: rows }, 200);
});

// ============================================================================
// P1: Super Admin Platform Monitor (aggregates & metadata only — zero member PII)
// & Explicit Organization Lifecycle Actions (Suspend / Archive / Restore)
// ============================================================================
adminPlatformMonitorRoutes.get('/v5-health', rateLimit('read', 60), async (c) => {
  const db = c.get('db');
  const expectedMigration = '0023_v5_member_portal.sql';
  let dbOk = false;
  let latestMigration: string | null = null;
  let migrationsCurrent = false;
  try {
    await db.ping();
    dbOk = true;
  } catch {
    dbOk = false;
  }
  if (dbOk) {
    try {
      const mig = await db.withPlatformTx((tx) =>
        tx.query<{ filename: string }>('SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1'),
      );
      latestMigration = mig.rows[0]?.filename ?? null;
      migrationsCurrent = latestMigration !== null && latestMigration >= expectedMigration;
    } catch {
      try {
        const probe = await db.withPlatformTx((tx) =>
          tx.query<{ present: boolean }>(`SELECT to_regclass('public.member_portal_sessions') IS NOT NULL AS present`),
        );
        migrationsCurrent = Boolean(probe.rows[0]?.present);
        latestMigration = migrationsCurrent ? `${expectedMigration} (schema-verified)` : null;
      } catch {
        migrationsCurrent = false;
      }
    }
  }
  return c.json({
    data: {
      dbOk,
      latestMigration,
      expectedMigration,
      migrationsCurrent,
      failureCounters: getOpsFailureCounters(),
      ts: new Date().toISOString(),
    },
  });
});

adminPlatformMonitorRoutes.get('/', rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');

  const data = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const dbSize = await tx.query<{ bytes: string }>(`SELECT pg_database_size(current_database())::text AS bytes`);
    const storageTotal = await tx.query<{ bytes: string; cnt: string }>(
      `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes, count(*)::text AS cnt
         FROM stored_files WHERE deleted_at IS NULL`,
    );
    const largestOrgs = await tx.query<{ id: string; name: string; storage_bytes: string; member_count: string; lifecycle_status: string }>(
      `SELECT o.id, o.name, o.lifecycle_status,
              COALESCE((SELECT sum(sf.size_bytes) FROM stored_files sf WHERE sf.organization_id = o.id AND sf.deleted_at IS NULL), 0)::text AS storage_bytes,
              COALESCE((SELECT count(*) FROM members m WHERE m.organization_id = o.id AND m.deleted_at IS NULL), 0)::text AS member_count
         FROM organizations o
        ORDER BY storage_bytes DESC, member_count DESC
        LIMIT 10`,
    );
    const pendingJobs = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM platform_jobs WHERE status IN ('pending', 'failed')`,
    );
    const pendingClosures = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM organizations WHERE lifecycle_status = 'pending_deletion'`,
    );

    const hasNeonKey = Boolean(process.env.NEON_API_KEY);
    return {
      databaseSizeBytes: Number(dbSize.rows[0]?.bytes ?? '0'),
      objectStorageBytes: Number(storageTotal.rows[0]?.bytes ?? '0'),
      objectFileCount: Number(storageTotal.rows[0]?.cnt ?? '0'),
      pendingOrFailedJobs: Number(pendingJobs.rows[0]?.cnt ?? '0'),
      pendingClosureRequests: Number(pendingClosures.rows[0]?.cnt ?? '0'),
      neonMetricsStatus: hasNeonKey ? 'configured' : 'not connected',
      largestOrganizations: largestOrgs.rows.map((r) => ({
        organizationId: r.id,
        organizationName: r.name,
        lifecycleStatus: r.lifecycle_status,
        storageBytes: Number(r.storage_bytes),
        storageGb: Math.round((Number(r.storage_bytes) / BYTES_PER_GB) * 100) / 100,
        memberCount: Number(r.member_count),
      })),
    };
  });

  return c.json({ data }, 200);
});

const lifecycleSchema = z
  .object({
    action: z.enum(['suspend', 'archive', 'restore']),
    reason: z.string().trim().min(10).max(400),
  })
  .strict();

adminPlatformMonitorRoutes.post('/organizations/:id/lifecycle', requireAdminPermission('organizations.write'), requireCsrf, rateLimit('admin_write', 30), async (c) => {
  const auth = c.get('auth');
  const targetOrgId = c.req.param('id');
  const input = lifecycleSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const nextLifecycle =
    input.action === 'suspend' ? 'suspended' : input.action === 'archive' ? 'archived' : 'active';
  const nextStatus = input.action === 'restore' ? 'active' : input.action === 'archive' ? 'archived' : 'suspended';

  await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const upd = await tx.query(
      `UPDATE organizations
          SET lifecycle_status = $2,
              status = $3,
              updated_at = now()
        WHERE id = $1
        RETURNING id`,
      [targetOrgId, nextLifecycle, nextStatus],
    );
    if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Organization not found');
    await writeAuditEvent(tx, {
      organizationId: targetOrgId,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: `super_admin.org_${input.action}`,
      entityType: 'organization',
      entityId: targetOrgId,
      reason: input.reason,
      afterJson: { lifecycleStatus: nextLifecycle, status: nextStatus, dataDeleted: false },
      requestId,
    });
  });

  return c.json({ data: { organizationId: targetOrgId, lifecycleStatus: nextLifecycle, dataDeleted: false } }, 200);
});

const permanentDeleteOrgSchema = z
  .object({
    confirmation: z.literal('DELETE'),
    countdownStartedAt: z.string().datetime(),
    reason: z.string().trim().min(10).max(400),
  })
  .strict();

/**
 * Guarded Super Admin Permanent Organization Deletion (connected directly to PostgreSQL).
 * Calls SECURITY DEFINER `super_admin_delete_organization(...)` so gympulse_app never holds
 * raw DELETE grants on audit_logs, member_payments, or organizations.
 * Allowed ONLY when status/lifecycle_status is suspended, archived, or pending_deletion.
 */
adminPlatformMonitorRoutes.get(
  '/organizations/:id/profile',
  requireAdminPermission('organizations.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const db = c.get('db');

    const data = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        name: string;
        slug: string;
        ownership_type: string;
        public_profile_enabled: boolean;
        profile_json: Record<string, unknown> | null;
        verification_status: string;
        verification_badge_type: string | null;
        owner_display_name: string;
        contact_email: string | null;
        contact_phone: string | null;
        address_text: string | null;
        walk_in_rate_centavos: string | null;
        payment_methods_json: string[] | null;
        currency_code: string;
        default_timezone: string;
        branding_json: Record<string, unknown> | null;
        logo_file_id: string | null;
        gymrank_opt_in: boolean;
        gymrank_verified: boolean;
        gymrank_disqualified: boolean;
        status: string;
        lifecycle_status: string;
        created_at: Date;
        updated_at: Date;
        member_count: string;
        staff_count: string;
      }>(
        `SELECT o.id, o.name, o.slug, o.ownership_type, o.public_profile_enabled,
                o.profile_json, o.verification_status, o.verification_badge_type,
                o.owner_display_name, o.contact_email, o.contact_phone, o.address_text,
                o.walk_in_rate_centavos::text, o.payment_methods_json,
                o.currency_code, o.default_timezone, o.branding_json, o.logo_file_id,
                o.gymrank_opt_in, o.gymrank_verified, o.gymrank_disqualified,
                o.status::text, o.lifecycle_status, o.created_at, o.updated_at,
                COALESCE((SELECT count(*) FROM members m WHERE m.organization_id = o.id AND m.deleted_at IS NULL), 0)::text AS member_count,
                COALESCE((SELECT count(*) FROM organization_memberships om WHERE om.organization_id = o.id AND om.status = 'active' AND om.role <> 'owner'), 0)::text AS staff_count
           FROM organizations o
          WHERE o.id = $1
          LIMIT 1`,
        [orgId],
      );
      const r = res.rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

      const brRes = await tx.query<{
        id: string;
        name: string;
        code: string;
        address_text: string | null;
        is_main: boolean;
        status: string;
      }>(
        `SELECT id, name, code, address_text, is_main, status::text
           FROM branches
          WHERE organization_id = $1
          ORDER BY is_main DESC, name ASC`,
        [orgId],
      );

      const subRes = await tx.query<{
        plan_code: string;
        plan_name: string;
        badge_color: string | null;
        badge_label: string | null;
        status: string;
        billing_period: string;
        selected_branch_count: number;
        price_locked_until: Date | null;
        current_period_end: Date | null;
        cancel_at_period_end: boolean;
        included_storage_bytes: string | null;
        max_storage_mb: number | null;
        max_branches: number | null;
        max_staff: number | null;
        max_members: number | null;
        storage_used_bytes: string;
      }>(
        `SELECT sp.code AS plan_code, sp.name AS plan_name,
                sp.badge_color, sp.badge_label,
                os.status::text, os.billing_period, os.selected_branch_count,
                os.price_locked_until, os.current_period_end, os.cancel_at_period_end,
                sp.included_storage_bytes::text, sp.max_storage_mb,
                sp.max_branches, sp.max_staff, sp.max_members,
                COALESCE((SELECT sum(sf.size_bytes) FROM stored_files sf WHERE sf.organization_id = os.organization_id AND sf.deleted_at IS NULL), 0)::text AS storage_used_bytes
           FROM organization_subscriptions os
           JOIN subscription_plans sp ON sp.id = os.plan_id
          WHERE os.organization_id = $1
          LIMIT 1`,
        [orgId],
      );
      const subRow = subRes.rows[0];
      const storageLimitBytes = subRow
        ? subRow.included_storage_bytes !== null
          ? Number(subRow.included_storage_bytes)
          : subRow.max_storage_mb !== null
            ? subRow.max_storage_mb * 1024 * 1024
            : null
        : null;

      return {
        id: r.id,
        name: r.name,
        slug: r.slug,
        ownershipType: r.ownership_type,
        publicProfileEnabled: Boolean(r.public_profile_enabled),
        profile: r.profile_json ?? {},
        verificationStatus: r.verification_status,
        verificationBadgeType: r.verification_badge_type,
        ownerDisplayName: r.owner_display_name,
        contactEmail: r.contact_email,
        contactPhone: r.contact_phone,
        addressText: r.address_text,
        walkInRateCentavos: r.walk_in_rate_centavos !== null ? Number(r.walk_in_rate_centavos) : null,
        paymentMethods: Array.isArray(r.payment_methods_json) ? r.payment_methods_json : [],
        currencyCode: r.currency_code.trim(),
        defaultTimezone: r.default_timezone,
        branding: r.branding_json ?? {},
        logoFileId: r.logo_file_id,
        gymrankOptIn: Boolean(r.gymrank_opt_in),
        gymrankVerified: Boolean(r.gymrank_verified),
        gymrankDisqualified: Boolean(r.gymrank_disqualified),
        status: r.status,
        lifecycleStatus: r.lifecycle_status,
        memberCount: Number(r.member_count),
        staffCount: Number(r.staff_count),
        subscription: subRow
          ? {
              planCode: subRow.plan_code,
              planName: subRow.plan_name,
              badgeColor: subRow.badge_color,
              badgeLabel: subRow.badge_label,
              status: subRow.status,
              billingPeriod: subRow.billing_period,
              selectedBranchCount: subRow.selected_branch_count,
              priceLockedUntil: subRow.price_locked_until ? new Date(subRow.price_locked_until).toISOString() : null,
              currentPeriodEnd: subRow.current_period_end ? new Date(subRow.current_period_end).toISOString() : null,
              cancelAtPeriodEnd: Boolean(subRow.cancel_at_period_end),
              maxBranches: subRow.max_branches,
              maxStaff: subRow.max_staff,
              maxMembers: subRow.max_members,
              storageUsedBytes: Number(subRow.storage_used_bytes),
              storageLimitBytes,
            }
          : null,
        branches: brRes.rows.map((b) => ({
          id: b.id,
          name: b.name,
          code: b.code,
          addressText: b.address_text,
          isMain: b.is_main,
          status: b.status,
        })),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      };
    });

    return c.json({ data }, 200);
  },
);

adminPlatformMonitorRoutes.get(
  '/organizations/:id/logo',
  requireAdminPermission('organizations.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('id');
    const db = c.get('db');
    const storage = c.get('storage');

    const meta = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{ object_key: string; mime_type: string }>(
        `SELECT sf.object_key, sf.mime_type
           FROM organizations o
           JOIN stored_files sf ON sf.organization_id = o.id AND sf.id = o.logo_file_id
          WHERE o.id = $1 AND sf.deleted_at IS NULL
          LIMIT 1`,
        [orgId],
      );
      return res.rows[0] ?? null;
    });
    if (!meta) throw new AppError(404, 'NOT_FOUND', 'Logo not found');
    const bytes = await storage.getObject(orgId, meta.object_key);
    if (!bytes) throw new AppError(404, 'NOT_FOUND', 'Logo file missing');
    c.header('Content-Type', meta.mime_type);
    c.header('Cache-Control', 'private, max-age=300');
    return c.body(bytes.slice().buffer, 200);
  },
);

adminPlatformMonitorRoutes.delete(
  '/organizations/:id',
  requireAdminPermission('organizations.write'),
  requireCsrf,
  rateLimit('admin_write', 15),
  async (c) => {
    const auth = c.get('auth');
    const targetOrgId = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(targetOrgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = permanentDeleteOrgSchema.parse(await c.req.json());
    const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
    if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
      throw new AppError(
        400,
        'COUNTDOWN_NOT_ELAPSED',
        'Please wait for the 5-second safety countdown to complete before deleting this organization.',
      );
    }

    const db = c.get('db');
    const storage = c.get('storage');
    const result = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      // Stage A default-safe guard (migration 0019): blocks permanent org deletion
      // unless explicitly enabled via platform_configs['governance.deletion_policy'].
      const delPolicy = await readDeletionPolicyLive(tx);
      if (!delPolicy.allowPermanentOrgDeletion) {
        throw new AppError(
          403,
          'PERMANENT_ORG_DELETION_DISABLED',
          'Permanent organization deletion is disabled by default (Stage A safeguard). Suspend or archive the organization instead.',
        );
      }

      try {
        const res = await tx.query<{ result: Record<string, unknown> }>(
          `SELECT public.super_admin_delete_organization($1, $2, $3) AS result`,
          [targetOrgId, auth.userId, input.reason],
        );
        return res.rows[0]?.result ?? { deleted: true, organizationId: targetOrgId };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(msg)) {
          throw new AppError(404, 'NOT_FOUND', 'Organization not found.');
        }
        if (/legal hold/i.test(msg)) {
          throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Permanent deletion blocked by an active legal hold.');
        }
        if (/must be suspended, archived, or pending_deletion/i.test(msg)) {
          throw new AppError(
            409,
            'ORG_NOT_ELIGIBLE_FOR_DELETE',
            'Active organizations cannot be deleted directly. Suspend or archive it first.',
          );
        }
        throw err;
      }
    });

    const physicalFilesRemoved = await deletePhysicalObjectsSafe(storage, targetOrgId, result.objectKeys);
    return c.json({ data: { ...result, physicalFilesRemoved } }, 200);
  },
);

async function readDeletionPolicyLive(tx: {
  query: <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
}): Promise<{ allowPermanentOrgDeletion: boolean; allowFinancialRecordDeletion: boolean }> {
  // Always bypass config cache for destructive-action safety gates.
  const res = await tx.query<{ value_json: { allowPermanentOrgDeletion?: boolean; allowFinancialRecordDeletion?: boolean } }>(
    `SELECT value_json FROM platform_configs WHERE config_key = 'governance.deletion_policy' LIMIT 1`,
  );
  const v = res.rows[0]?.value_json ?? {};
  return {
    allowPermanentOrgDeletion: v.allowPermanentOrgDeletion === true,
    allowFinancialRecordDeletion: v.allowFinancialRecordDeletion === true,
  };
}

async function deletePhysicalObjectsSafe(
  storage: { deleteObject: (orgId: string, key: string) => Promise<void> },
  orgId: string,
  keys: unknown,
): Promise<number> {
  if (!Array.isArray(keys)) return 0;
  let removed = 0;
  for (const key of keys) {
    if (typeof key === 'string' && key.trim()) {
      try {
        await storage.deleteObject(orgId, key);
        removed += 1;
      } catch {
        // best-effort physical cleanup; DB record is already removed & audited
      }
    }
  }
  return removed;
}

// ============================================================================
// Full DB-Connected Permanent Deletion: Members (+ all child rows + photo),
// Files (DB row + disk object), and Attendance Sessions (+ corrections)
// ============================================================================

dataGovernanceRoutes.delete(
  '/members/:id/permanent',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 15),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const memberId = c.req.param('id');
    const input = permanentDeleteMemberSchema.parse(await c.req.json());
    const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
    if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
      throw new AppError(400, 'COUNTDOWN_NOT_ELAPSED', 'Please wait for the 5-second safety countdown to complete before deleting.');
    }

    const db = c.get('db');
    const storage = c.get('storage');
    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      // Stage A default-safe guard (migration 0019): blocks deleting linked member_payments
      // unless explicitly enabled via platform_configs['governance.deletion_policy'].
      const delPolicy = await readDeletionPolicyLive(tx);
      if (!delPolicy.allowFinancialRecordDeletion) {
        throw new AppError(
          403,
          'FINANCIAL_DELETION_FORBIDDEN',
          'Deleting a member with payment history is blocked by Stage A policy. Archive or anonymize the member instead so financial records remain preserved.',
        );
      }

      try {
        const res = await tx.query<{ result: Record<string, unknown> }>(
          `SELECT public.purge_member_permanently($1, $2, $3, $4, $5) AS result`,
          [orgId, memberId, auth.userId, auth.role, input.reason],
        );
        return res.rows[0]?.result ?? { deleted: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(msg)) throw new AppError(404, 'NOT_FOUND', 'Member not found.');
        if (/legal hold/i.test(msg)) throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Deletion blocked by an active legal hold.');
        throw err;
      }
    });

    const physicalFilesRemoved = await deletePhysicalObjectsSafe(storage, orgId, result.objectKeys);
    return c.json({ data: { ...result, physicalFilesRemoved } }, 200);
  },
);

dataGovernanceRoutes.delete(
  '/files/:id/permanent',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const fileId = c.req.param('id');
    const input = permanentDeleteMemberSchema.parse(await c.req.json());
    const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
    if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
      throw new AppError(400, 'COUNTDOWN_NOT_ELAPSED', 'Please wait for the 5-second safety countdown to complete.');
    }

    const db = c.get('db');
    const storage = c.get('storage');
    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      try {
        const res = await tx.query<{ result: Record<string, unknown> }>(
          `SELECT public.purge_file_permanently($1, $2, $3, $4, $5) AS result`,
          [orgId, fileId, auth.userId, auth.role, input.reason],
        );
        return res.rows[0]?.result ?? { deleted: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(msg)) throw new AppError(404, 'NOT_FOUND', 'File not found.');
        if (/legal hold/i.test(msg)) throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Deletion blocked by an active legal hold.');
        throw err;
      }
    });

    const physicalFilesRemoved = await deletePhysicalObjectsSafe(
      storage,
      orgId,
      result.objectKey ? [result.objectKey] : [],
    );
    return c.json({ data: { ...result, physicalFilesRemoved } }, 200);
  },
);

dataGovernanceRoutes.delete(
  '/attendance/:id/permanent',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const sessionId = c.req.param('id');
    const input = permanentDeleteMemberSchema.parse(await c.req.json());
    const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
    if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
      throw new AppError(400, 'COUNTDOWN_NOT_ELAPSED', 'Please wait for the 5-second safety countdown to complete.');
    }

    const db = c.get('db');
    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      try {
        const res = await tx.query<{ result: Record<string, unknown> }>(
          `SELECT public.purge_attendance_permanently($1, $2, $3, $4, $5) AS result`,
          [orgId, sessionId, auth.userId, auth.role, input.reason],
        );
        return res.rows[0]?.result ?? { deleted: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(msg)) throw new AppError(404, 'NOT_FOUND', 'Attendance record not found.');
        if (/legal hold/i.test(msg)) throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Deletion blocked by an active legal hold.');
        throw err;
      }
    });

    return c.json({ data: result }, 200);
  },
);

// Super Admin can also purge any member + all their data across any org directly
adminPlatformMonitorRoutes.delete(
  '/organizations/:orgId/members/:memberId',
  requireAdminPermission('organizations.write'),
  requireCsrf,
  rateLimit('admin_write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('orgId');
    const memberId = c.req.param('memberId');
    const input = permanentDeleteOrgSchema.parse(await c.req.json());
    const elapsedMs = Date.now() - new Date(input.countdownStartedAt).getTime();
    if (!Number.isFinite(elapsedMs) || elapsedMs < 5_000) {
      throw new AppError(400, 'COUNTDOWN_NOT_ELAPSED', 'Please wait for the 5-second safety countdown to complete.');
    }
    const db = c.get('db');
    const storage = c.get('storage');
    const result = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const delPolicy = await readDeletionPolicyLive(tx);
      if (!delPolicy.allowFinancialRecordDeletion) {
        throw new AppError(
          403,
          'FINANCIAL_DELETION_FORBIDDEN',
          'Deleting a member with payment history is blocked by Stage A policy. Archive or anonymize the member instead so financial records remain preserved.',
        );
      }

      try {
        const res = await tx.query<{ result: Record<string, unknown> }>(
          `SELECT public.purge_member_permanently($1, $2, $3, 'super_admin', $4) AS result`,
          [orgId, memberId, auth.userId, input.reason],
        );
        return res.rows[0]?.result ?? { deleted: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not found/i.test(msg)) throw new AppError(404, 'NOT_FOUND', 'Member not found.');
        if (/legal hold/i.test(msg)) throw new AppError(409, 'LEGAL_HOLD_ACTIVE', 'Deletion blocked by an active legal hold.');
        throw err;
      }
    });
    const physicalFilesRemoved = await deletePhysicalObjectsSafe(storage, orgId, result.objectKeys);
    return c.json({ data: { ...result, physicalFilesRemoved } }, 200);
  },
);
