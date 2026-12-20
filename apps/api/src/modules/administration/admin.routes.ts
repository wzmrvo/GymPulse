import {
  adminAuditQuerySchema,
  adminFeatureFlagsSchema,
  adminGymRankUpdateSchema,
  adminInspectSchema,
  adminOrgQuerySchema,
  adminOrgStatusSchema,
  type AdminOrganizationRowDto,
  type AdminOverviewDto,
  type AdminStorageOrgRowDto,
  type AdminSystemStatusDto,
  type AuditLogDto,
  type CursorPage,
  type RecordStatus,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles } from '../../middleware/rbac.js';
import { writeAuditEvent } from './audit.service.js';

export const adminRoutes = new Hono<AppEnv>();

const TENANT_TABLES = [
  'organizations',
  'branches',
  'branch_addition_requests',
  'organization_memberships',
  'staff_branch_assignments',
  'audit_logs',
  'stored_files',
  'members',
  'member_qr_tokens',
  'membership_plans',
  'membership_plan_branches',
  'member_memberships',
  'member_membership_branches',
  'membership_freezes',
  'attendance_sessions',
  'attendance_corrections',
  'member_payments',
  'member_refunds',
  'operating_expenses',
  'financial_adjustments',
  'notification_logs',
] as const;

function extractIpAddress(headerValue: string | undefined): string | null {
  const ipRaw = headerValue?.split(',')[0]?.trim();
  return ipRaw && /^[0-9a-fA-F.:]+$/.test(ipRaw) ? ipRaw : null;
}

function normalizeBooleanFlags(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

function mapAuditRow(r: {
  id: string;
  organization_id: string | null;
  branch_id: string | null;
  is_platform_event: boolean;
  actor_user_id: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  reason: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  request_id: string | null;
  created_at: Date;
}): AuditLogDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    branchId: r.branch_id,
    isPlatformEvent: r.is_platform_event,
    actorUserId: r.actor_user_id,
    actorRole: r.actor_role,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    reason: r.reason,
    beforeJson: r.before_json,
    afterJson: r.after_json,
    requestId: r.request_id,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

/**
 * Platform-level aggregate overview for Super Admin ONLY.
 * Strictly zero member PII and zero gym-to-member financial figures (`R34`).
 */
adminRoutes.get(
  '/overview',
  requireAuth,
  requireRoles('super_admin'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const config = c.get('config');
    const sms = c.get('sms');

    const overview = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const orgStats = await tx.query<{
        total: string;
        active: string;
        suspended: string;
        archived: string;
      }>(`
        SELECT
          count(*)::text AS total,
          count(*) FILTER (WHERE status = 'active')::text AS active,
          count(*) FILTER (WHERE status = 'suspended')::text AS suspended,
          count(*) FILTER (WHERE status = 'archived')::text AS archived
        FROM organizations
      `);
      const branchStats = await tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM branches');
      const staffStats = await tx.query<{ cnt: string }>(
        'SELECT count(*)::text AS cnt FROM organization_memberships',
      );
      const memberStats = await tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM members');
      const sessionStats = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM attendance_sessions
          WHERE check_in_at >= date_trunc('day', now())`,
      );
      const fileStats = await tx.query<{ cnt: string; bytes: string }>(
        `SELECT count(*)::text AS cnt, COALESCE(sum(size_bytes), 0)::text AS bytes
           FROM stored_files
          WHERE deleted_at IS NULL`,
      );
      const auditRes = await tx.query<{
        id: string;
        organization_id: string | null;
        branch_id: string | null;
        is_platform_event: boolean;
        actor_user_id: string | null;
        actor_role: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        reason: string | null;
        before_json: Record<string, unknown> | null;
        after_json: Record<string, unknown> | null;
        request_id: string | null;
        created_at: Date;
      }>(
        `SELECT id, organization_id, branch_id, is_platform_event, actor_user_id, actor_role,
                action, entity_type, entity_id, reason, before_json, after_json, request_id, created_at
           FROM audit_logs
          WHERE is_platform_event = true
          ORDER BY created_at DESC
          LIMIT 10`,
      );

      const o = orgStats.rows[0];
      const out: AdminOverviewDto = {
        orgCounts: {
          total: Number(o?.total ?? '0'),
          active: Number(o?.active ?? '0'),
          suspended: Number(o?.suspended ?? '0'),
          archived: Number(o?.archived ?? '0'),
        },
        branchCount: Number(branchStats.rows[0]?.cnt ?? '0'),
        staffCount: Number(staffStats.rows[0]?.cnt ?? '0'),
        totalMembersAggregate: Number(memberStats.rows[0]?.cnt ?? '0'),
        todayPlatformSessions: Number(sessionStats.rows[0]?.cnt ?? '0'),
        totalFilesCount: Number(fileStats.rows[0]?.cnt ?? '0'),
        totalStorageBytes: Number(fileStats.rows[0]?.bytes ?? '0'),
        recentPlatformAudits: auditRes.rows.map(mapAuditRow),
        runtime: {
          env: config.appEnv,
          brandName: config.brandName,
          storageDriver: config.storageDriver ?? 'local',
          smsDriver: config.smsDriver ?? sms.name,
        },
      };
      return out;
    });

    return c.json({ data: overview }, 200);
  },
);

/**
 * Searchable, filterable organization metadata directory for Super Admin ONLY.
 * No member PII or financial tables queried.
 */
adminRoutes.get(
  '/organizations',
  requireAuth,
  requireRoles('super_admin'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const query = adminOrgQuerySchema.parse(c.req.query());

    const page = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const params: unknown[] = [];
      const clauses: string[] = [];

      if (query.status) {
        params.push(query.status);
        clauses.push(`o.status = $${params.length}`);
      }
      if (query.q) {
        params.push(`%${query.q}%`);
        clauses.push(
          `(o.name ILIKE $${params.length} OR o.slug::text ILIKE $${params.length} OR o.owner_display_name ILIKE $${params.length})`,
        );
      }
      if (query.cursor) {
        params.push(query.cursor);
        clauses.push(`o.created_at < $${params.length}::timestamptz`);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      params.push(query.limit + 1);

      const res = await tx.query<{
        id: string;
        name: string;
        slug: string;
        owner_display_name: string;
        status: RecordStatus;
        default_timezone: string;
        currency_code: string;
        feature_flags_json: unknown;
        gymrank_opt_in: boolean;
        gymrank_verified: boolean;
        gymrank_disqualified: boolean;
        branch_count: string;
        staff_count: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT
           o.id,
           o.name,
           o.slug,
           o.owner_display_name,
           o.status,
           o.default_timezone,
           o.currency_code,
           o.feature_flags_json,
           o.gymrank_opt_in,
           o.gymrank_verified,
           o.gymrank_disqualified,
           COALESCE(b.cnt, 0)::text AS branch_count,
           COALESCE(s.cnt, 0)::text AS staff_count,
           o.created_at,
           o.updated_at
         FROM organizations o
         LEFT JOIN (
           SELECT organization_id, count(*) AS cnt FROM branches GROUP BY organization_id
         ) b ON b.organization_id = o.id
         LEFT JOIN (
           SELECT organization_id, count(*) AS cnt FROM organization_memberships GROUP BY organization_id
         ) s ON s.organization_id = o.id
         ${whereSql}
         ORDER BY o.created_at DESC
         LIMIT $${params.length}`,
        params,
      );

      const hasMore = res.rows.length > query.limit;
      const sliced = res.rows.slice(0, query.limit);

      const data: AdminOrganizationRowDto[] = sliced.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        ownerDisplayName: r.owner_display_name,
        status: r.status,
        defaultTimezone: r.default_timezone,
        currencyCode: r.currency_code.trim(),
        branchCount: Number(r.branch_count),
        staffCount: Number(r.staff_count),
        featureFlags: normalizeBooleanFlags(r.feature_flags_json),
        gymrankOptIn: r.gymrank_opt_in,
        gymrankVerified: r.gymrank_verified,
        gymrankDisqualified: r.gymrank_disqualified,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      }));

      const out: CursorPage<AdminOrganizationRowDto> = {
        data,
        page: {
          has_more: hasMore,
          next_cursor: hasMore && data.length > 0 ? data[data.length - 1]!.createdAt : null,
        },
      };
      return out;
    });

    return c.json(page, 200);
  },
);

/**
 * Suspend, reactivate, or archive an organization without deleting data (`R33`).
 * Requires min 10-char reason and records immutable platform audit log.
 */
adminRoutes.patch(
  '/organizations/:id/status',
  requireAuth,
  requireCsrf,
  requireRoles('super_admin'),
  rateLimit('auth', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = adminOrgStatusSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');
    const ipAddress = extractIpAddress(
      c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'),
    );

    const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const existingRes = await tx.query<{
        id: string;
        name: string;
        slug: string;
        status: RecordStatus;
      }>('SELECT id, name, slug, status FROM organizations WHERE id = $1 LIMIT 1', [orgId]);
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Organization not found');
      }

      const updRes = await tx.query<{
        id: string;
        name: string;
        slug: string;
        owner_display_name: string;
        status: RecordStatus;
        default_timezone: string;
        currency_code: string;
        feature_flags_json: unknown;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE organizations
            SET status = $1, updated_at = now()
          WHERE id = $2
          RETURNING id, name, slug, owner_display_name, status, default_timezone,
                    currency_code, feature_flags_json, created_at, updated_at`,
        [input.status, orgId],
      );
      const row = updRes.rows[0]!;

      await writeAuditEvent(tx, {
        organizationId: existing.id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.organization_status_changed',
        entityType: 'organization',
        entityId: existing.id,
        reason: input.reason,
        beforeJson: { status: existing.status, name: existing.name },
        afterJson: { status: row.status, name: row.name },
        requestId,
        ipAddress,
      });

      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        ownerDisplayName: row.owner_display_name,
        status: row.status,
        defaultTimezone: row.default_timezone,
        currencyCode: row.currency_code.trim(),
        featureFlags: normalizeBooleanFlags(row.feature_flags_json),
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    });

    return c.json({ data: updated }, 200);
  },
);

/**
 * Toggle per-organization feature flags with mandatory reason + immutable platform audit (`R34`).
 */
adminRoutes.patch(
  '/organizations/:id/feature-flags',
  requireAuth,
  requireCsrf,
  requireRoles('super_admin'),
  rateLimit('auth', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = adminFeatureFlagsSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');
    const ipAddress = extractIpAddress(
      c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'),
    );

    const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const existingRes = await tx.query<{
        id: string;
        name: string;
        feature_flags_json: unknown;
      }>('SELECT id, name, feature_flags_json FROM organizations WHERE id = $1 LIMIT 1', [orgId]);
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Organization not found');
      }

      const prevFlags = normalizeBooleanFlags(existing.feature_flags_json);
      const nextFlags = { ...prevFlags, ...input.featureFlags };

      const updRes = await tx.query<{
        id: string;
        feature_flags_json: unknown;
        updated_at: Date;
      }>(
        `UPDATE organizations
            SET feature_flags_json = $1::jsonb, updated_at = now()
          WHERE id = $2
          RETURNING id, feature_flags_json, updated_at`,
        [JSON.stringify(nextFlags), orgId],
      );
      const row = updRes.rows[0]!;

      await writeAuditEvent(tx, {
        organizationId: existing.id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.organization_feature_flags_updated',
        entityType: 'organization',
        entityId: existing.id,
        reason: input.reason,
        beforeJson: { featureFlags: prevFlags },
        afterJson: { featureFlags: nextFlags },
        requestId,
        ipAddress,
      });

      return {
        id: row.id,
        featureFlags: normalizeBooleanFlags(row.feature_flags_json),
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    });

    return c.json({ data: updated }, 200);
  },
);

/**
 * Super Admin GymRank verification & disqualification control (`R40`).
 * Writes an immutable platform audit entry with mandatory >=10-char reason.
 */
adminRoutes.patch(
  '/organizations/:id/gymrank',
  requireAuth,
  requireCsrf,
  requireRoles('super_admin'),
  rateLimit('auth', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = adminGymRankUpdateSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');
    const ipAddress = extractIpAddress(
      c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'),
    );

    const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const existingRes = await tx.query<{
        id: string;
        name: string;
        gymrank_verified: boolean;
        gymrank_disqualified: boolean;
      }>(
        'SELECT id, name, gymrank_verified, gymrank_disqualified FROM organizations WHERE id = $1 LIMIT 1',
        [orgId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Organization not found');
      }

      const nextVerified =
        input.gymrankVerified !== undefined ? input.gymrankVerified : existing.gymrank_verified;
      const nextDisqualified =
        input.gymrankDisqualified !== undefined
          ? input.gymrankDisqualified
          : existing.gymrank_disqualified;

      const updRes = await tx.query<{
        id: string;
        gymrank_opt_in: boolean;
        gymrank_verified: boolean;
        gymrank_disqualified: boolean;
        updated_at: Date;
      }>(
        `UPDATE organizations
            SET gymrank_verified = $1,
                gymrank_disqualified = $2,
                updated_at = now()
          WHERE id = $3
          RETURNING id, gymrank_opt_in, gymrank_verified, gymrank_disqualified, updated_at`,
        [nextVerified, nextDisqualified, orgId],
      );
      const row = updRes.rows[0]!;

      await writeAuditEvent(tx, {
        organizationId: existing.id,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.organization_gymrank_updated',
        entityType: 'organization',
        entityId: existing.id,
        reason: input.reason,
        beforeJson: {
          gymrankVerified: existing.gymrank_verified,
          gymrankDisqualified: existing.gymrank_disqualified,
        },
        afterJson: {
          gymrankVerified: row.gymrank_verified,
          gymrankDisqualified: row.gymrank_disqualified,
        },
        requestId,
        ipAddress,
      });

      return {
        id: row.id,
        gymrankOptIn: row.gymrank_opt_in,
        gymrankVerified: row.gymrank_verified,
        gymrankDisqualified: row.gymrank_disqualified,
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    });

    return c.json({ data: updated }, 200);
  },
);

/**
 * Audited break-glass tenant inspection for Super Admin ONLY (`R34`, `T-SEC-12`).
 * Requires >=15-char ticket/justification; writes immutable `audit_logs` BEFORE reading.
 */
adminRoutes.post(
  '/inspect',
  requireAuth,
  requireCsrf,
  requireRoles('super_admin'),
  rateLimit('auth', 10),
  async (c) => {
    const auth = c.get('auth');
    const input = adminInspectSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');
    const ipAddress = extractIpAddress(
      c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'),
    );

    const summary = await db.withSuperAdminInspectTx(
      {
        actorUserId: auth.userId,
        targetOrgId: input.organizationId,
        reason: input.reason,
        requestId,
        ipAddress,
      },
      async (tx) => {
        const orgRes = await tx.query<{
          id: string;
          name: string;
          slug: string;
          owner_display_name: string;
          status: string;
          default_timezone: string;
          currency_code: string;
          created_at: Date;
        }>(
          `SELECT id, name, slug, owner_display_name, status, default_timezone, currency_code, created_at
             FROM organizations WHERE id = $1 LIMIT 1`,
          [input.organizationId],
        );
        const org = orgRes.rows[0];
        if (!org) {
          throw new AppError(404, 'NOT_FOUND', 'Organization not found');
        }
        const branchCountRes = await tx.query<{ cnt: string }>(
          'SELECT count(*)::text AS cnt FROM branches WHERE organization_id = $1',
          [input.organizationId],
        );
        const staffCountRes = await tx.query<{ cnt: string }>(
          'SELECT count(*)::text AS cnt FROM organization_memberships WHERE organization_id = $1',
          [input.organizationId],
        );
        return {
          organization: {
            id: org.id,
            name: org.name,
            slug: org.slug,
            ownerDisplayName: org.owner_display_name,
            status: org.status,
            defaultTimezone: org.default_timezone,
            currencyCode: org.currency_code.trim(),
            createdAt: new Date(org.created_at).toISOString(),
          },
          branchCount: Number(branchCountRes.rows[0]?.cnt ?? '0'),
          staffCount: Number(staffCountRes.rows[0]?.cnt ?? '0'),
          auditRecorded: true,
        };
      },
    );

    return c.json({ data: summary }, 200);
  },
);

/**
 * Platform-wide immutable audit log stream (platform events only, cursor paginated).
 */
adminRoutes.get(
  '/audit-logs',
  requireAuth,
  requireRoles('super_admin'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const query = adminAuditQuerySchema.parse(c.req.query());

    const page = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const params: unknown[] = [];
      let sql = `
        SELECT id, organization_id, branch_id, is_platform_event, actor_user_id, actor_role,
               action, entity_type, entity_id, reason, before_json, after_json, request_id, created_at
          FROM audit_logs
         WHERE is_platform_event = true`;

      if (query.organizationId) {
        params.push(query.organizationId);
        sql += ` AND organization_id = $${params.length}`;
      }
      if (query.action) {
        params.push(query.action);
        sql += ` AND action = $${params.length}`;
      }
      if (query.cursor) {
        params.push(query.cursor);
        sql += ` AND created_at < $${params.length}::timestamptz`;
      }

      params.push(query.limit + 1);
      sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;

      const res = await tx.query<{
        id: string;
        organization_id: string | null;
        branch_id: string | null;
        is_platform_event: boolean;
        actor_user_id: string | null;
        actor_role: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        reason: string | null;
        before_json: Record<string, unknown> | null;
        after_json: Record<string, unknown> | null;
        request_id: string | null;
        created_at: Date;
      }>(sql, params);

      const hasMore = res.rows.length > query.limit;
      const sliced = res.rows.slice(0, query.limit);
      const data = sliced.map(mapAuditRow);

      const out: CursorPage<AuditLogDto> = {
        data,
        page: {
          has_more: hasMore,
          next_cursor: hasMore && data.length > 0 ? data[data.length - 1]!.createdAt : null,
        },
      };
      return out;
    });

    return c.json(page, 200);
  },
);

/**
 * Aggregate object storage usage per organization (file count + total bytes; zero file contents/PII).
 */
adminRoutes.get(
  '/storage',
  requireAuth,
  requireRoles('super_admin'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');

    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        organization_id: string;
        organization_name: string;
        organization_slug: string;
        file_count: string;
        total_bytes: string;
      }>(
        `SELECT
           o.id AS organization_id,
           o.name AS organization_name,
           o.slug AS organization_slug,
           count(f.id)::text AS file_count,
           COALESCE(sum(f.size_bytes), 0)::text AS total_bytes
         FROM organizations o
         LEFT JOIN stored_files f
           ON f.organization_id = o.id AND f.deleted_at IS NULL
         GROUP BY o.id, o.name, o.slug
         ORDER BY COALESCE(sum(f.size_bytes), 0) DESC, o.name ASC`,
      );
      const out: AdminStorageOrgRowDto[] = res.rows.map((r) => ({
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        organizationSlug: r.organization_slug,
        fileCount: Number(r.file_count),
        totalBytes: Number(r.total_bytes),
      }));
      return out;
    });

    return c.json({ data: rows }, 200);
  },
);

/**
 * Live database health, FORCE RLS compliance check across all 21 tenant tables,
 * active storage/SMS drivers, and latest backup manifest metadata.
 */
adminRoutes.get(
  '/system',
  requireAuth,
  requireRoles('super_admin'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const config = c.get('config');
    const sms = c.get('sms');

    let dbConnected = false;
    let rlsTables: AdminSystemStatusDto['rlsTables'] = [];

    try {
      await db.ping();
      dbConnected = true;
      rlsTables = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
        const res = await tx.query<{
          table_name: string;
          rls_enabled: boolean;
          force_rls: boolean;
          policy_count: number;
        }>(
          `SELECT
             c.relname AS table_name,
             c.relrowsecurity AS rls_enabled,
             c.relforcerowsecurity AS force_rls,
             COALESCE((
               SELECT count(*)::int
                 FROM pg_policies p
                WHERE p.schemaname = 'public' AND p.tablename = c.relname
             ), 0) AS policy_count
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relname = ANY($1::text[])
          ORDER BY c.relname ASC`,
          [[...TENANT_TABLES]],
        );
        return res.rows.map((r) => ({
          tableName: r.table_name,
          rlsEnabled: r.rls_enabled,
          forceRls: r.force_rls,
          policyCount: Number(r.policy_count),
        }));
      });
    } catch {
      dbConnected = false;
    }

    const rlsCompliantCount = rlsTables.filter(
      (t) => t.rlsEnabled && t.forceRls && t.policyCount > 0,
    ).length;

    const latestBackup = config.getLatestBackup ? await config.getLatestBackup() : null;

    const status: AdminSystemStatusDto = {
      dbConnected,
      checkedAt: new Date().toISOString(),
      rlsTablesChecked: rlsTables.length,
      rlsCompliantCount,
      rlsTables,
      storageDriver: config.storageDriver ?? 'local',
      smsDriver: config.smsDriver ?? sms.name,
      latestBackup,
    };

    return c.json({ data: status }, 200);
  },
);
