import { auditLogQuerySchema, type AuditLogDto, type CursorPage } from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { requireAuth } from '../../middleware/auth.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { assertFeatureEntitlement, getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';

export const auditRoutes = new Hono<AppEnv>();

auditRoutes.use('*', requireAuth, rejectClientTenantOverride);

auditRoutes.get('/', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = auditLogQuerySchema.parse(c.req.query());
  const db = c.get('db');

  if (query.branchId) {
    assertBranchScope(auth, query.branchId);
  }

  const page = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertFeatureEntitlement(tx, orgId, 'standard_audit_log');
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    const params: unknown[] = [orgId];
    let sql = `
      SELECT id, organization_id, branch_id, is_platform_event, actor_user_id, actor_role,
             action, entity_type, entity_id, reason, before_json, after_json, request_id, created_at
        FROM audit_logs
       WHERE organization_id = $1 AND is_platform_event = false`;

    if (sub.plan.auditLogRetentionDays && sub.plan.auditLogRetentionDays > 0) {
      params.push(sub.plan.auditLogRetentionDays);
      sql += ` AND (created_at >= now() - ($${params.length}::int || ' days')::interval OR action LIKE 'auth.%' OR action LIKE 'security.%')`;
    }

    if (auth.role === 'branch_manager' && !auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND branch_id = ANY($${params.length}::uuid[])`;
    }
    if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND branch_id = $${params.length}`;
    }
    if (query.entityType) {
      params.push(query.entityType);
      sql += ` AND entity_type = $${params.length}`;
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

    const data: AuditLogDto[] = sliced.map((r) => ({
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
    }));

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
});
