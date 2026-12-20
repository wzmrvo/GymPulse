import {
  gymrankQuerySchema,
  type GymRankEntryDto,
  type GymRankLeaderboardDto,
  type GymRankPeriod,
  type OrganizationBrandingDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rbac.js';

export const gymrankRoutes = new Hono<AppEnv>();

function sinceForPeriod(period: GymRankPeriod): Date {
  const now = Date.now();
  switch (period) {
    case 'daily':
      return new Date(now - 24 * 3600_000);
    case 'weekly':
      return new Date(now - 7 * 24 * 3600_000);
    case 'monthly':
      return new Date(now - 30 * 24 * 3600_000);
    case 'yearly':
      return new Date(now - 365 * 24 * 3600_000);
  }
}

/**
 * Privacy-safe platform-wide GymRank leaderboard.
 * Aggregates ONLY verified/valid non-test attendance sessions across opted-in,
 * active, non-disqualified gyms. ZERO member PII or financial data exposed.
 */
gymrankRoutes.get('/leaderboard', requireAuth, rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const query = gymrankQuerySchema.parse(c.req.query());
  const since = sinceForPeriod(query.period);

  const entries = await db.withPlatformTx(async (tx) => {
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
    }>(`SELECT * FROM gymrank_compute_leaderboard($1)`, [since.toISOString()]);

    const rows: Omit<GymRankEntryDto, 'rank'>[] = res.rows.map((r) => {
      const uniqueVisitors = Number(r.unique_visitors);
      const validVisits = Number(r.valid_visits);
      const activeMemberships = Number(r.active_memberships);
      const engagementPct =
        activeMemberships > 0
          ? Math.min(100, Math.round((uniqueVisitors / activeMemberships) * 1000) / 10)
          : 0;
      return {
        organizationId: r.organization_id,
        name: r.name,
        slug: r.slug,
        branding: r.branding_json ?? {},
        logoUrl: r.logo_file_id ? `/api/v1/gymrank/logo/${r.organization_id}` : null,
        verified: r.gymrank_verified,
        uniqueVisitors,
        validVisits,
        activeMemberships,
        engagementPct,
        isCurrentOrg: Boolean(auth.organizationId && auth.organizationId === r.organization_id),
      };
    });

    rows.sort((a, b) => {
      if (query.category === 'unique_members') {
        if (b.uniqueVisitors !== a.uniqueVisitors) return b.uniqueVisitors - a.uniqueVisitors;
      } else if (query.category === 'engagement') {
        if (b.engagementPct !== a.engagementPct) return b.engagementPct - a.engagementPct;
      }
      if (b.validVisits !== a.validVisits) return b.validVisits - a.validVisits;
      if (b.uniqueVisitors !== a.uniqueVisitors) return b.uniqueVisitors - a.uniqueVisitors;
      return a.name.localeCompare(b.name);
    });

    return rows.map((row, idx): GymRankEntryDto => ({ rank: idx + 1, ...row }));
  });

  const payload: GymRankLeaderboardDto = {
    period: query.period,
    category: query.category,
    since: since.toISOString(),
    totalParticipatingGyms: entries.length,
    currentOrgEntry: entries.find((e) => e.isCurrentOrg) ?? null,
    entries,
  };

  return c.json({ data: payload }, 200);
});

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
