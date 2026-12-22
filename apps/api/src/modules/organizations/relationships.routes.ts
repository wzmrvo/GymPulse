import {
  addCalendarDays,
  createRelationshipSchema,
  getLocalDateInTimezone,
  updateReportingPermissionSchema,
  type OrganizationRelationshipDto,
  type ParentChildAggregateReportDto,
  type ReportingScope,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { assertFeatureEntitlement } from '../subscriptions/index.js';

export const relationshipsRoutes = new Hono<AppEnv>();

relationshipsRoutes.use('*', requireAuth, rejectClientTenantOverride);

/**
 * List relationships where the current organization is either parent or child.
 */
relationshipsRoutes.get('/', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const rows = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'brand_governance');
    const res = await tx.query<{
      id: string;
      parent_org_id: string;
      parent_name: string;
      parent_slug: string;
      child_org_id: string;
      child_name: string;
      child_slug: string;
      relationship_type: OrganizationRelationshipDto['relationshipType'];
      status: OrganizationRelationshipDto['status'];
      notes: string | null;
      permission_status: 'active' | 'revoked' | null;
      allowed_scopes_json: ReportingScope[] | null;
      approved_at: Date | null;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `SELECT r.id, r.parent_org_id, r.child_org_id, r.relationship_type, r.status,
              r.notes, r.approved_at, r.revoked_at, r.created_at,
              COALESCE((SELECT o.name FROM organizations o WHERE o.id = r.parent_org_id), 'Organization') AS parent_name,
              COALESCE((SELECT o.slug::text FROM organizations o WHERE o.id = r.parent_org_id), '') AS parent_slug,
              COALESCE((SELECT o.name FROM organizations o WHERE o.id = r.child_org_id), 'Organization') AS child_name,
              COALESCE((SELECT o.slug::text FROM organizations o WHERE o.id = r.child_org_id), '') AS child_slug,
              rp.status AS permission_status,
              rp.allowed_scopes_json
         FROM organization_relationships r
         LEFT JOIN reporting_permissions rp ON rp.relationship_id = r.id
        WHERE r.parent_org_id = $1 OR r.child_org_id = $1
        ORDER BY r.created_at DESC`,
      [orgId],
    );

    return res.rows.map(
      (r): OrganizationRelationshipDto => ({
        id: r.id,
        parentOrgId: r.parent_org_id,
        parentOrgName: r.parent_name || (r.parent_org_id === orgId ? (auth.organizationName ?? 'This Org') : 'Partner Org'),
        parentOrgSlug: r.parent_slug,
        childOrgId: r.child_org_id,
        childOrgName: r.child_name || (r.child_org_id === orgId ? (auth.organizationName ?? 'This Org') : 'Partner Org'),
        childOrgSlug: r.child_slug,
        relationshipType: r.relationship_type,
        status: r.status,
        direction: r.parent_org_id === orgId ? 'parent' : 'child',
        notes: r.notes,
        permissionStatus: r.permission_status,
        allowedScopes: Array.isArray(r.allowed_scopes_json) ? r.allowed_scopes_json : [],
        approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
        revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    );
  });

  return c.json({ data: rows }, 200);
});

/**
 * Propose a brand/franchise/management/reporting relationship by exact target org slug.
 * Never exposes a public org directory. Always starts as `pending` until child approves.
 */
relationshipsRoutes.post('/', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createRelationshipSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'brand_governance');
  });

  // Resolve exact slug under platform lookup (returns only UUID if active org exists).
  const targetOrg = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{ id: string }>(
      `SELECT organization_id AS id FROM gymrank_compute_leaderboard_v2('1970-01-01'::timestamptz)
        WHERE slug = $1 LIMIT 1`,
      [input.childOrgSlug.toLowerCase()],
    );
    return res.rows[0] ?? null;
  });

  if (!targetOrg) {
    throw new AppError(
      404,
      'ORG_NOT_FOUND',
      'Target organization slug not found or is not participating in directory discovery',
    );
  }
  if (targetOrg.id === orgId) {
    throw new AppError(400, 'INVALID_RELATIONSHIP', 'Cannot create a relationship with your own organization');
  }

  const relId = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{ id: string }>(
      `INSERT INTO organization_relationships (
         parent_org_id, child_org_id, relationship_type, status, requested_by, notes
       ) VALUES ($1, $2, $3, 'pending', $4, $5)
       RETURNING id`,
      [orgId, targetOrg.id, input.relationshipType, auth.userId, input.notes ?? null],
    );
    const id = res.rows[0]!.id;

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'relationship.requested',
      entityType: 'organization_relationship',
      entityId: id,
      afterJson: {
        childOrgId: targetOrg.id,
        relationshipType: input.relationshipType,
        status: 'pending',
      },
      requestId,
    });
    return id;
  });

  return c.json({ data: { id: relId, status: 'pending' } }, 201);
});

/**
 * Child organization owner approves a pending relationship and sets initial safe default scopes.
 */
relationshipsRoutes.post('/:id/approve', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const relId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'brand_governance');
    const relRes = await tx.query<{ id: string; parent_org_id: string; child_org_id: string; status: string }>(
      `SELECT id, parent_org_id, child_org_id, status
         FROM organization_relationships WHERE id = $1 LIMIT 1 FOR UPDATE`,
      [relId],
    );
    const rel = relRes.rows[0];
    if (!rel) throw new AppError(404, 'NOT_FOUND', 'Relationship not found');
    if (rel.child_org_id !== orgId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the child organization owner can approve this relationship');
    }

    await tx.query(
      `UPDATE organization_relationships
          SET status = 'active', approved_by = $2, approved_at = now(), updated_at = now()
        WHERE id = $1`,
      [relId, auth.userId],
    );

    await tx.query(
      `INSERT INTO reporting_permissions (
         relationship_id, parent_org_id, child_org_id, allowed_scopes_json, status, granted_by
       ) VALUES ($1, $2, $3, '["attendance_aggregate","member_counts"]'::jsonb, 'active', $4)
       ON CONFLICT (relationship_id) DO UPDATE SET
         status = 'active', revoked_at = NULL, revoked_by = NULL, updated_at = now()`,
      [relId, rel.parent_org_id, rel.child_org_id, auth.userId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'relationship.approved',
      entityType: 'organization_relationship',
      entityId: relId,
      afterJson: { parentOrgId: rel.parent_org_id, status: 'active' },
      requestId,
    });
  });

  return c.json({ data: { approved: true } }, 200);
});

/**
 * Either parent or child owner can revoke a relationship at any time.
 */
relationshipsRoutes.post('/:id/revoke', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const relId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'brand_governance');
    const relRes = await tx.query<{ id: string; parent_org_id: string; child_org_id: string }>(
      `SELECT id, parent_org_id, child_org_id
         FROM organization_relationships WHERE id = $1 LIMIT 1 FOR UPDATE`,
      [relId],
    );
    const rel = relRes.rows[0];
    if (!rel) throw new AppError(404, 'NOT_FOUND', 'Relationship not found');
    if (rel.parent_org_id !== orgId && rel.child_org_id !== orgId) {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to revoke this relationship');
    }

    await tx.query(
      `UPDATE organization_relationships
          SET status = 'revoked', revoked_by = $2, revoked_at = now(), updated_at = now()
        WHERE id = $1`,
      [relId, auth.userId],
    );
    await tx.query(
      `UPDATE reporting_permissions
          SET status = 'revoked', revoked_by = $2, revoked_at = now(), updated_at = now()
        WHERE relationship_id = $1`,
      [relId, auth.userId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'relationship.revoked',
      entityType: 'organization_relationship',
      entityId: relId,
      afterJson: { status: 'revoked' },
      requestId,
    });
  });

  return c.json({ data: { revoked: true } }, 200);
});

/**
 * Child organization owner configures exact aggregate reporting scopes or revokes sharing.
 */
relationshipsRoutes.patch(
  '/:id/reporting-permission',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const relId = c.req.param('id');
    const input = updateReportingPermissionSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      await assertFeatureEntitlement(tx, orgId, 'brand_governance');
      const relRes = await tx.query<{ id: string; parent_org_id: string; child_org_id: string }>(
        `SELECT id, parent_org_id, child_org_id
           FROM organization_relationships WHERE id = $1 LIMIT 1 FOR UPDATE`,
        [relId],
      );
      const rel = relRes.rows[0];
      if (!rel) throw new AppError(404, 'NOT_FOUND', 'Relationship not found');
      if (rel.child_org_id !== orgId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the child organization owner can manage reporting permissions');
      }

      await tx.query(
        `INSERT INTO reporting_permissions (
           relationship_id, parent_org_id, child_org_id, allowed_scopes_json, status, granted_by, updated_at
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, now())
         ON CONFLICT (relationship_id) DO UPDATE SET
           allowed_scopes_json = EXCLUDED.allowed_scopes_json,
           status = EXCLUDED.status,
           revoked_by = CASE WHEN EXCLUDED.status = 'revoked' THEN $6 ELSE NULL END,
           revoked_at = CASE WHEN EXCLUDED.status = 'revoked' THEN now() ELSE NULL END,
           updated_at = now()`,
        [relId, rel.parent_org_id, rel.child_org_id, JSON.stringify(input.allowedScopes), input.status, auth.userId],
      );

      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'relationship.reporting_permission_updated',
        entityType: 'reporting_permission',
        entityId: relId,
        afterJson: { status: input.status, allowedScopes: input.allowedScopes },
        requestId,
      });
    });

    return c.json({ data: { updated: true } }, 200);
  },
);

/**
 * Parent organization fetches explicitly authorized aggregate KPIs for a child org.
 * Returns 403 immediately if relationship or reporting permission is missing/revoked.
 * Logs immutable audit entry on EVERY access. Zero member PII or individual transactions.
 */
relationshipsRoutes.get('/:id/report', requireRoles('owner'), rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const relId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const tz = auth.defaultTimezone ?? 'Asia/Manila';
  const toDate = c.req.query('toDate') ?? getLocalDateInTimezone(new Date(), tz);
  const fromDate = c.req.query('fromDate') ?? addCalendarDays(toDate, -29);

  const rel = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'brand_governance');
    const res = await tx.query<{
      id: string;
      parent_org_id: string;
      child_org_id: string;
      status: string;
    }>(
      `SELECT id, parent_org_id, child_org_id, status
         FROM organization_relationships WHERE id = $1 LIMIT 1`,
      [relId],
    );
    return res.rows[0] ?? null;
  });

  if (!rel || rel.parent_org_id !== orgId || rel.status !== 'active') {
    throw new AppError(403, 'FORBIDDEN', 'Active parent relationship required to access aggregate report');
  }

  const report = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{
      relationship_id: string;
      child_org_id: string;
      child_org_name: string;
      currency_code: string;
      allowed_scopes_json: ReportingScope[];
      active_members: string | null;
      unique_visitors: string | null;
      valid_visits: string | null;
      gross_revenue_centavos: string | null;
      refunds_centavos: string | null;
      net_revenue_centavos: string | null;
      operating_expenses_centavos: string | null;
      operating_profit_centavos: string | null;
    }>(
      `SELECT * FROM parent_reporting_get_child_aggregate($1, $2, $3::date, $4::date)`,
      [orgId, rel.child_org_id, fromDate, toDate],
    );
    return res.rows[0] ?? null;
  });

  if (!report) {
    throw new AppError(
      403,
      'REPORTING_PERMISSION_REVOKED',
      'Reporting permission is missing or has been revoked by the child organization',
    );
  }

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'relationship.parent_report_accessed',
      entityType: 'organization_relationship',
      entityId: relId,
      afterJson: { childOrgId: rel.child_org_id, fromDate, toDate, scopes: report.allowed_scopes_json },
      requestId,
    });
  });

  const dto: ParentChildAggregateReportDto = {
    relationshipId: report.relationship_id,
    childOrgId: report.child_org_id,
    childOrgName: report.child_org_name,
    fromDate,
    toDate,
    currencyCode: report.currency_code,
    allowedScopes: report.allowed_scopes_json ?? [],
    activeMembers: report.active_members !== null ? Number(report.active_members) : null,
    uniqueVisitors: report.unique_visitors !== null ? Number(report.unique_visitors) : null,
    validVisits: report.valid_visits !== null ? Number(report.valid_visits) : null,
    grossRevenueCentavos:
      report.gross_revenue_centavos !== null ? Number(report.gross_revenue_centavos) : null,
    refundsCentavos: report.refunds_centavos !== null ? Number(report.refunds_centavos) : null,
    netRevenueCentavos:
      report.net_revenue_centavos !== null ? Number(report.net_revenue_centavos) : null,
    operatingExpensesCentavos:
      report.operating_expenses_centavos !== null ? Number(report.operating_expenses_centavos) : null,
    operatingProfitCentavos:
      report.operating_profit_centavos !== null ? Number(report.operating_profit_centavos) : null,
  };

  return c.json({ data: dto }, 200);
});
