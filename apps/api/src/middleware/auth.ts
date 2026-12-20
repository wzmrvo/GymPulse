import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { StaffCapabilities, UserRole } from '@gympulse/shared';
import type { AppEnv, AuthContext } from '../context.js';
import { AppError } from '../lib/errors.js';
import { sha256Hex } from '../lib/tokens.js';

export const SESSION_COOKIE_NAME = 'gp_session';

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const tokenHash = await sha256Hex(rawToken);
  const db = c.get('db');

  // Step 1: resolve session + user inside platform context (no RLS bypass).
  const sessionRow = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{
      session_id: string;
      user_id: string;
      organization_id: string | null;
      csrf_token_hash: string;
      expires_at: Date;
      revoked_at: Date | null;
      email: string;
      full_name: string;
      is_platform_admin: boolean;
      user_status: string;
    }>(
      `SELECT s.id AS session_id, s.user_id, s.organization_id, s.csrf_token_hash,
              s.expires_at, s.revoked_at,
              u.email, u.full_name, u.is_platform_admin, u.status AS user_status
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    );
    return res.rows[0] ?? null;
  });

  if (
    !sessionRow ||
    sessionRow.revoked_at !== null ||
    new Date(sessionRow.expires_at).getTime() <= Date.now() ||
    sessionRow.user_status !== 'active'
  ) {
    throw new AppError(401, 'UNAUTHORIZED', 'Session is invalid or expired');
  }

  // Platform Super Admin session (no bound tenant org)
  if (sessionRow.is_platform_admin && sessionRow.organization_id === null) {
    const authCtx: AuthContext = {
      sessionId: sessionRow.session_id,
      userId: sessionRow.user_id,
      email: sessionRow.email,
      fullName: sessionRow.full_name,
      isPlatformAdmin: true,
      organizationId: null,
      organizationName: null,
      organizationSlug: null,
      defaultTimezone: null,
      currencyCode: null,
      role: 'super_admin',
      capabilities: {},
      allBranches: false,
      allowedBranchIds: [],
      branchCount: 0,
      csrfTokenHash: sessionRow.csrf_token_hash,
    };
    c.set('auth', authCtx);
    await next();
    return;
  }

  if (!sessionRow.organization_id) {
    throw new AppError(401, 'UNAUTHORIZED', 'No organization context bound to session');
  }

  // Step 2: load org membership + allowed branches under strict tenant RLS (`SET LOCAL`).
  const tenantInfo = await db.withTenantTx(
    { orgId: sessionRow.organization_id, userId: sessionRow.user_id },
    async (tx) => {
      const memRes = await tx.query<{
        membership_id: string;
        role: UserRole;
        capabilities_json: StaffCapabilities;
        all_branches: boolean;
        status: string;
        org_name: string;
        org_slug: string;
        default_timezone: string;
        currency_code: string;
        org_status: string;
      }>(
        `SELECT m.id AS membership_id, m.role, m.capabilities_json, m.all_branches, m.status,
                o.name AS org_name, o.slug AS org_slug, o.default_timezone,
                o.currency_code, o.status AS org_status
           FROM organization_memberships m
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.organization_id = $1 AND m.user_id = $2
          LIMIT 1`,
        [sessionRow.organization_id, sessionRow.user_id],
      );
      const mem = memRes.rows[0];
      if (!mem || mem.status !== 'active' || mem.org_status === 'suspended') {
        return null;
      }

      const branchAssignRes = await tx.query<{ branch_id: string }>(
        `SELECT branch_id FROM staff_branch_assignments
          WHERE organization_id = $1 AND org_membership_id = $2`,
        [sessionRow.organization_id, mem.membership_id],
      );
      const branchCountRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM branches
          WHERE organization_id = $1 AND status = 'active'`,
        [sessionRow.organization_id],
      );

      return {
        mem,
        allowedBranchIds: branchAssignRes.rows.map((r) => r.branch_id),
        branchCount: Number(branchCountRes.rows[0]?.cnt ?? '0'),
      };
    },
  );

  if (!tenantInfo) {
    throw new AppError(401, 'UNAUTHORIZED', 'Organization membership is inactive');
  }

  const authCtx: AuthContext = {
    sessionId: sessionRow.session_id,
    userId: sessionRow.user_id,
    email: sessionRow.email,
    fullName: sessionRow.full_name,
    isPlatformAdmin: sessionRow.is_platform_admin,
    organizationId: sessionRow.organization_id,
    organizationName: tenantInfo.mem.org_name,
    organizationSlug: tenantInfo.mem.org_slug,
    defaultTimezone: tenantInfo.mem.default_timezone,
    currencyCode: tenantInfo.mem.currency_code.trim(),
    role: tenantInfo.mem.role,
    capabilities: tenantInfo.mem.capabilities_json ?? {},
    allBranches: tenantInfo.mem.role === 'owner' || tenantInfo.mem.all_branches,
    allowedBranchIds: tenantInfo.allowedBranchIds,
    branchCount: tenantInfo.branchCount,
    csrfTokenHash: sessionRow.csrf_token_hash,
  };
  c.set('auth', authCtx);
  await next();
});
