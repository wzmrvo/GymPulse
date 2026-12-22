import {
  createGymRankDisputeSchema,
  gymrankQuerySchema,
  updateGymRankConfigSchema,
  type GymRankConfigDto,
  type GymRankEntryDto,
  type GymRankLeaderboardDto,
  type GymRankPeriod,
  type OrganizationBrandingDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { getConfig, requireAdminPermission, writeAuditEvent } from '../administration/index.js';

export const gymrankRoutes = new Hono<AppEnv>();
export const adminGymRankRoutes = new Hono<AppEnv>();

adminGymRankRoutes.use('*', requireAuth, requireAdminPermission('gymrank.manage'));

function periodWindow(period: GymRankPeriod): { since: Date; days: number } {
  const now = Date.now();
  switch (period) {
    case 'daily':
      return { since: new Date(now - 24 * 3600_000), days: 1 };
    case 'weekly':
      return { since: new Date(now - 7 * 24 * 3600_000), days: 7 };
    case 'monthly':
      return { since: new Date(now - 30 * 24 * 3600_000), days: 30 };
    case 'yearly':
      return { since: new Date(now - 365 * 24 * 3600_000), days: 365 };
  }
}

async function loadGymRankConfig(tx: DbQueryClient): Promise<GymRankConfigDto> {
  const res = await tx.query<{
    config_key: string;
    weights_json: GymRankConfigDto['weights'];
    min_valid_visits: number;
    min_active_members: number;
    tie_breaker_order_json: string[];
    require_verified_only: boolean;
    is_proposed_default: boolean;
    updated_at: Date;
  }>(
    `SELECT config_key, weights_json, min_valid_visits, min_active_members,
            tie_breaker_order_json, require_verified_only, is_proposed_default, updated_at
       FROM gymrank_configs WHERE config_key = 'default' LIMIT 1`,
  );
  const r = res.rows[0];
  if (!r) {
    return {
      configKey: 'default',
      weights: { visits: 0.4, unique_members: 0.3, engagement: 0.15, consistency: 0.15 },
      minValidVisits: 0,
      minActiveMembers: 0,
      tieBreakerOrder: ['valid_visits', 'unique_visitors', 'consistency_pct', 'name'],
      requireVerifiedOnly: false,
      isProposedDefault: true,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    configKey: r.config_key,
    weights: r.weights_json,
    minValidVisits: r.min_valid_visits,
    minActiveMembers: r.min_active_members,
    tieBreakerOrder: r.tie_breaker_order_json ?? ['valid_visits', 'unique_visitors', 'consistency_pct', 'name'],
    requireVerifiedOnly: r.require_verified_only,
    isProposedDefault: r.is_proposed_default,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

gymrankRoutes.get('/config', requireAuth, rateLimit('read', 120), async (c) => {
  const db = c.get('db');
  const config = await db.withPlatformTx((tx) => loadGymRankConfig(tx));
  return c.json({ data: config }, 200);
});

adminGymRankRoutes.patch('/config', requireCsrf, rateLimit('auth', 30), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const requestId = c.get('requestId');
  const input = updateGymRankConfigSchema.parse(await c.req.json());

  const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const prev = await loadGymRankConfig(tx);
    const nextWeights = input.weights ?? prev.weights;
    const nextMinVisits = input.minValidVisits ?? prev.minValidVisits;
    const nextMinMembers = input.minActiveMembers ?? prev.minActiveMembers;
    const nextTieBreaker = input.tieBreakerOrder ?? prev.tieBreakerOrder;
    const nextVerifiedOnly = input.requireVerifiedOnly ?? prev.requireVerifiedOnly;

    await tx.query(
      `INSERT INTO gymrank_configs (
         config_key, weights_json, min_valid_visits, min_active_members,
         tie_breaker_order_json, require_verified_only, is_proposed_default, updated_by, updated_at
       ) VALUES ('default', $1::jsonb, $2, $3, $4::jsonb, $5, false, $6, now())
       ON CONFLICT (config_key) DO UPDATE SET
         weights_json = EXCLUDED.weights_json,
         min_valid_visits = EXCLUDED.min_valid_visits,
         min_active_members = EXCLUDED.min_active_members,
         tie_breaker_order_json = EXCLUDED.tie_breaker_order_json,
         require_verified_only = EXCLUDED.require_verified_only,
         is_proposed_default = false,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [
        JSON.stringify(nextWeights),
        nextMinVisits,
        nextMinMembers,
        JSON.stringify(nextTieBreaker),
        nextVerifiedOnly,
        auth.userId,
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: null,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: 'super_admin.gymrank_config_updated',
      entityType: 'gymrank_config',
      entityId: 'default',
      reason: input.reason,
      beforeJson: prev as unknown as Record<string, unknown>,
      afterJson: {
        weights: nextWeights,
        minValidVisits: nextMinVisits,
        minActiveMembers: nextMinMembers,
        tieBreakerOrder: nextTieBreaker,
        requireVerifiedOnly: nextVerifiedOnly,
      },
      requestId,
    });

    return loadGymRankConfig(tx);
  });

  return c.json({ data: updated }, 200);
});

/**
 * Privacy-safe platform-wide GymRank leaderboard with configurable scoring rules.
 * Aggregates ONLY verified/valid non-test attendance sessions across opted-in,
 * active, non-disqualified gyms. ZERO member PII or financial data exposed.
 */
gymrankRoutes.get('/leaderboard', requireAuth, rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const query = gymrankQuerySchema.parse(c.req.query());
  const { since, days } = periodWindow(query.period);

  const { config, entries } = await db.withPlatformTx(async (tx) => {
    const pubPolicy = await getConfig<{ publicLeaderboardEnabled?: boolean }>(
      tx,
      'gymrank.publication',
      { publicLeaderboardEnabled: true },
    );
    if (pubPolicy.publicLeaderboardEnabled === false && auth.role !== 'super_admin') {
      throw new AppError(503, 'GYMRANK_DISABLED', 'GYMPULSE Rank leaderboard is temporarily paused by platform governance.');
    }
    const cfg = await loadGymRankConfig(tx);
    const badgeRes = await tx.query<{
      organization_id: string;
      plan_code: string;
      plan_name: string;
      badge_color: string;
    }>(`SELECT organization_id, plan_code, plan_name, badge_color FROM gymrank_get_plan_badges()`);
    const badgeMap = new Map(badgeRes.rows.map((b) => [b.organization_id, b]));
    const res = await tx.query<{
      organization_id: string;
      name: string;
      slug: string;
      branding_json: OrganizationBrandingDto | null;
      logo_file_id: string | null;
      gymrank_verified: boolean;
      unique_visitors: string;
      valid_visits: string;
      active_memberships: string;
      active_days_count: string;
    }>(`SELECT * FROM gymrank_compute_leaderboard_v2($1)`, [since.toISOString()]);

    const rows: Omit<GymRankEntryDto, 'rank'>[] = res.rows
      .map((r) => {
        const badge = badgeMap.get(r.organization_id);
        const uniqueVisitors = Number(r.unique_visitors);
        const validVisits = Number(r.valid_visits);
        const activeMemberships = Number(r.active_memberships);
        const activeDays = Number(r.active_days_count);
        const engagementPct =
          activeMemberships > 0
            ? Math.min(100, Math.round((uniqueVisitors / activeMemberships) * 1000) / 10)
            : 0;
        const consistencyPct = Math.min(100, Math.round((activeDays / days) * 1000) / 10);
        const compositeScore =
          Math.round(
            (validVisits * cfg.weights.visits +
              uniqueVisitors * cfg.weights.unique_members +
              engagementPct * cfg.weights.engagement +
              consistencyPct * cfg.weights.consistency) *
              10,
          ) / 10;

        return {
          organizationId: r.organization_id,
          name: r.name,
          slug: r.slug,
          branding: r.branding_json ?? {},
          logoUrl: r.logo_file_id ? `/api/v1/gymrank/logo/${r.organization_id}` : null,
          verified: r.gymrank_verified,
          planCode: badge?.plan_code ?? null,
          planName: badge?.plan_name ?? null,
          badgeColor: badge?.badge_color ?? null,
          uniqueVisitors,
          validVisits,
          activeMemberships,
          engagementPct,
          consistencyPct,
          compositeScore,
          isCurrentOrg: Boolean(auth.organizationId && auth.organizationId === r.organization_id),
        };
      })
      .filter((r) => {
        if (cfg.requireVerifiedOnly && !r.verified) return false;
        if (r.validVisits < cfg.minValidVisits) return false;
        if (r.activeMemberships < cfg.minActiveMembers) return false;
        return true;
      });

    rows.sort((a, b) => {
      if (query.category === 'unique_members' && b.uniqueVisitors !== a.uniqueVisitors) {
        return b.uniqueVisitors - a.uniqueVisitors;
      }
      if (query.category === 'engagement' && b.engagementPct !== a.engagementPct) {
        return b.engagementPct - a.engagementPct;
      }
      if (query.category === 'consistency' && b.consistencyPct !== a.consistencyPct) {
        return b.consistencyPct - a.consistencyPct;
      }
      if (query.category === 'visits' && b.validVisits !== a.validVisits) {
        return b.validVisits - a.validVisits;
      }
      for (const tie of cfg.tieBreakerOrder) {
        if (tie === 'valid_visits' && b.validVisits !== a.validVisits) return b.validVisits - a.validVisits;
        if (tie === 'unique_visitors' && b.uniqueVisitors !== a.uniqueVisitors) return b.uniqueVisitors - a.uniqueVisitors;
        if (tie === 'consistency_pct' && b.consistencyPct !== a.consistencyPct) return b.consistencyPct - a.consistencyPct;
        if (tie === 'name') return a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });

    return {
      config: cfg,
      entries: rows.map((row, idx): GymRankEntryDto => ({ rank: idx + 1, ...row })),
    };
  });

  const payload: GymRankLeaderboardDto = {
    period: query.period,
    category: query.category,
    since: since.toISOString(),
    totalParticipatingGyms: entries.length,
    currentOrgEntry: entries.find((e) => e.isCurrentOrg) ?? null,
    config,
    entries,
  };

  return c.json({ data: payload }, 200);
});

/**
 * Tenant-scoped GymRank dispute submission (`gymrank_disputes`).
 */
gymrankRoutes.post(
  '/disputes',
  requireAuth,
  requireRoles('owner', 'branch_manager'),
  requireCsrf,
  rateLimit('write', 15),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = createGymRankDisputeSchema.parse(await c.req.json());

    const dispute = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const ins = await tx.query<{ id: string; status: string; created_at: Date }>(
        `INSERT INTO gymrank_disputes (organization_id, period, reason, status, created_by)
         VALUES ($1, $2, $3, 'open', $4)
         RETURNING id, status, created_at`,
        [orgId, input.period, input.reason, auth.userId],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'gymrank.dispute_submitted',
        entityType: 'gymrank_dispute',
        entityId: ins.rows[0]!.id,
        reason: input.reason,
        afterJson: { period: input.period },
        requestId,
      });
      return {
        id: ins.rows[0]!.id,
        status: ins.rows[0]!.status,
        period: input.period,
        createdAt: new Date(ins.rows[0]!.created_at).toISOString(),
      };
    });

    return c.json({ data: dispute }, 201);
  },
);

/**
 * Public-safe gym logo endpoint for GymRank cards and self-service kiosk header.
 */
gymrankRoutes.get('/logo/:orgId', rateLimit('read', 180), async (c) => {
  const orgId = c.req.param('orgId');
  if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
  }
  const db = c.get('db');
  const storage = c.get('storage');

  const meta = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{
      organization_id: string;
      object_key: string;
      mime_type: string;
    }>(`SELECT organization_id, object_key, mime_type FROM gymrank_get_logo_meta($1)`, [orgId]);
    return res.rows[0] ?? null;
  });

  if (!meta) {
    throw new AppError(404, 'NOT_FOUND', 'Gym logo not found');
  }

  const bytes = await storage.getObject(meta.organization_id, meta.object_key);
  if (!bytes) {
    throw new AppError(404, 'NOT_FOUND', 'Logo file missing');
  }

  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': meta.mime_type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=300',
    },
  });
});
