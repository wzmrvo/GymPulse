import {
  changePasswordSchema,
  loginSchema,
  registerGymSchema,
  type AuthMeResponse,
} from '@gympulse/shared';
import { deleteCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { logEvent } from '../../lib/logger.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { generateOpaqueToken, sha256Hex, slugify } from '../../lib/tokens.js';
import { requireAuth, SESSION_COOKIE_NAME } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit } from '../../middleware/rbac.js';
import { writeAuditEvent } from './audit.service.js';
import { getOrgSubscriptionAndEntitlements, recordSubscriptionHistory } from '../subscriptions/index.js';
import type { DbQueryClient } from '../../db/client.js';

async function loadAuthSubscriptionSummary(
  tx: DbQueryClient,
  orgId: string,
): Promise<AuthMeResponse['subscription']> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  return {
    planCode: sub.plan.code,
    planName: sub.plan.name,
    badgeLabel: sub.plan.badgeLabel ?? sub.plan.name,
    badgeColor: sub.plan.badgeColor ?? '#111827',
    status: sub.status,
    maxBranches: sub.usage.branches.limit,
    auditLogRetentionDays: sub.plan.auditLogRetentionDays,
    entitlements: sub.effectiveEntitlements,
  };
}

export const authRoutes = new Hono<AppEnv>();

function getClientIp(headerVal: string | undefined): string | null {
  const candidate = headerVal?.split(',')[0]?.trim();
  if (!candidate) return null;
  // Simple IPv4/IPv6 check before passing to Postgres inet column
  return /^[0-9a-fA-F.:]+$/.test(candidate) ? candidate : null;
}

/**
 * Registers a brand-new Gym Organization + designated Main Branch + Owner user.
 * Creates an isolated tenant (`R1`, `R2`, `R3`) with zero paid billing.
 */
authRoutes.post('/register-gym', rateLimit('auth', 10), async (c) => {
  const input = registerGymSchema.parse(await c.req.json());
  const db = c.get('db');
  const config = c.get('config');
  const requestId = c.get('requestId');
  const ip = getClientIp(c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'));

  const passwordHash = await hashPassword(input.password);
  const newOrgId = crypto.randomUUID();
  const newUserId = crypto.randomUUID();
  const baseSlug = slugify(input.orgName) || 'gym';
  const uniqueSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 6)}`;
  const rawSessionToken = generateOpaqueToken(32);
  const rawCsrfToken = generateOpaqueToken(24);
  const sessionTokenHash = await sha256Hex(rawSessionToken);
  const csrfTokenHash = await sha256Hex(rawCsrfToken);
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);

  const created = await db.withNewTenantRegistrationTx(newOrgId, newUserId, async (tx) => {
    const emailCheck = await tx.query('SELECT 1 FROM users WHERE email = $1', [input.email]);
    if (emailCheck.rowCount && emailCheck.rowCount > 0) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    if (input.registrationKey) {
      const idemCheck = await tx.query<{ organization_id: string }>(
        `SELECT organization_id FROM organization_subscriptions WHERE idempotency_key = $1 LIMIT 1`,
        [input.registrationKey],
      );
      if (idemCheck.rows[0]) {
        throw new AppError(
          409,
          'DUPLICATE_REGISTRATION',
          'This registration session was already submitted. Please sign in to view your workspace.',
        );
      }
    }

    await tx.query(
      `INSERT INTO users (id, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)`,
      [newUserId, input.email, passwordHash, input.fullName],
    );

    await tx.query(
      `INSERT INTO organizations (id, name, slug, owner_display_name, contact_email, currency_code, default_timezone)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        newOrgId,
        input.orgName,
        uniqueSlug,
        input.ownerDisplayName ?? input.fullName,
        input.email,
        input.currencyCode,
        input.timezone,
      ],
    );

    const branchRes = await tx.query<{ id: string }>(
      `INSERT INTO branches (organization_id, name, code, is_main, timezone)
       VALUES ($1, $2, $3, true, $4)
       RETURNING id`,
      [newOrgId, input.mainBranchName, input.mainBranchCode, input.timezone],
    );
    const mainBranchId = branchRes.rows[0]!.id;

    await tx.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, all_branches)
       VALUES ($1, $2, 'owner', true)`,
      [newOrgId, newUserId],
    );

    if (input.planCode) {
      const planRes = await tx.query<{ id: string; code: string }>(
        `SELECT id, code FROM subscription_plans WHERE code = $1 AND status = 'active' LIMIT 1`,
        [input.planCode],
      );
      if (planRes.rows[0]) {
        const subStatus = input.startInPreview ? 'preview' : 'pending_payment';
        const subIns = await tx.query<{ id: string }>(
          `INSERT INTO organization_subscriptions (
             organization_id, plan_id, status, billing_period, selected_branch_count,
             current_period_start, auto_renew, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, now(), false, $6)
           RETURNING id`,
          [
            newOrgId,
            planRes.rows[0].id,
            subStatus,
            input.billingPeriod ?? 'monthly',
            input.selectedBranchCount ?? 1,
            input.registrationKey ?? null,
          ],
        );
        await recordSubscriptionHistory(tx, {
          organizationId: newOrgId,
          subscriptionId: subIns.rows[0]!.id,
          eventType: 'provisioned_at_registration',
          toPlanCode: planRes.rows[0].code,
          toStatus: subStatus,
          billingPeriod: input.billingPeriod ?? 'monthly',
          branchCount: input.selectedBranchCount ?? 1,
          reason: input.startInPreview
            ? 'Provisioned in preview mode during registration'
            : 'Provisioned pending manual payment during registration',
          actorUserId: newUserId,
        });
      }
    } else if (input.registrationKey) {
      const def = await getOrgSubscriptionAndEntitlements(tx, newOrgId, false);
      await tx.query(
        `UPDATE organization_subscriptions SET idempotency_key = $2 WHERE id = $1`,
        [def.id, input.registrationKey],
      );
    }

    await tx.query(
      `INSERT INTO sessions (user_id, organization_id, token_hash, csrf_token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5::inet, $6, $7)`,
      [
        newUserId,
        newOrgId,
        sessionTokenHash,
        csrfTokenHash,
        ip,
        c.req.header('user-agent')?.slice(0, 250) ?? null,
        expiresAt,
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: newOrgId,
      branchId: mainBranchId,
      actorUserId: newUserId,
      actorRole: 'owner',
      action: 'organization.registered',
      entityType: 'organization',
      entityId: newOrgId,
      afterJson: { orgName: input.orgName, mainBranchCode: input.mainBranchCode, timezone: input.timezone },
      requestId,
      ipAddress: ip,
    });

    const subscriptionSummary = await loadAuthSubscriptionSummary(tx, newOrgId);
    return { mainBranchId, subscriptionSummary };
  });

  setCookie(c, SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: config.sessionTtlHours * 3600,
  });

  const payload: AuthMeResponse = {
    user: { id: newUserId, email: input.email, fullName: input.fullName, isPlatformAdmin: false },
    organization: {
      id: newOrgId,
      name: input.orgName,
      slug: uniqueSlug,
      defaultTimezone: input.timezone,
      currencyCode: input.currencyCode,
    },
    role: 'owner',
    capabilities: {},
    allBranches: true,
    allowedBranchIds: [created.mainBranchId],
    branchCount: 1,
    subscription: created.subscriptionSummary,
    csrfToken: rawCsrfToken,
  };

  return c.json({ data: payload }, 201);
});

authRoutes.post('/login', rateLimit('auth', 10), async (c) => {
  const input = loginSchema.parse(await c.req.json());
  const db = c.get('db');
  const config = c.get('config');
  const requestId = c.get('requestId');
  const ip = getClientIp(c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for'));

  const user = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      is_platform_admin: boolean;
      status: string;
    }>(
      `SELECT id, email, full_name, password_hash, is_platform_admin, status
         FROM users WHERE email = $1 LIMIT 1`,
      [input.email],
    );
    return res.rows[0] ?? null;
  });

  const valid = user && user.status === 'active'
    ? await verifyPassword(input.password, user.password_hash)
    : false;

  if (!user || !valid) {
    logEvent('warn', 'auth.login_failed', { requestId, email: input.email });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  // Locate active org membership (unless platform admin).
  let orgId: string | null = null;
  if (!user.is_platform_admin) {
    const mem = await db.withPlatformTx(async (tx) => {
      // Login discovers the user's active organization_id via narrow SECURITY DEFINER
      // lookup so `organization_memberships` FORCE RLS remains strictly fail-closed.
      const res = await tx.query<{ organization_id: string }>(
        `SELECT organization_id FROM auth_lookup_active_org_for_login($1)`,
        [user.id],
      );
      return res.rows[0] ?? null;
    });
    if (!mem) {
      throw new AppError(403, 'NO_ACTIVE_ORGANIZATION', 'Account has no active gym organization');
    }
    orgId = mem.organization_id;
  }

  const rawSessionToken = generateOpaqueToken(32);
  const rawCsrfToken = generateOpaqueToken(24);
  const sessionTokenHash = await sha256Hex(rawSessionToken);
  const csrfTokenHash = await sha256Hex(rawCsrfToken);
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);

  await db.withPlatformTx(async (tx) => {
    await tx.query(
      `INSERT INTO sessions (user_id, organization_id, token_hash, csrf_token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5::inet, $6, $7)`,
      [
        user.id,
        orgId,
        sessionTokenHash,
        csrfTokenHash,
        ip,
        c.req.header('user-agent')?.slice(0, 250) ?? null,
        expiresAt,
      ],
    );
    await tx.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  });

  setCookie(c, SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: config.sessionTtlHours * 3600,
  });

  // Load full summary for response
  let me: AuthMeResponse;
  if (!orgId) {
    me = {
      user: { id: user.id, email: user.email, fullName: user.full_name, isPlatformAdmin: true },
      organization: null,
      role: 'super_admin',
      capabilities: {},
      allBranches: false,
      allowedBranchIds: [],
      branchCount: 0,
      csrfToken: rawCsrfToken,
    };
  } else {
    me = await db.withTenantTx({ orgId, userId: user.id }, async (tx) => {
      const mRes = await tx.query<{
        id: string;
        role: AuthMeResponse['role'];
        capabilities_json: AuthMeResponse['capabilities'];
        all_branches: boolean;
        org_name: string;
        org_slug: string;
        default_timezone: string;
        currency_code: string;
      }>(
        `SELECT m.id, m.role, m.capabilities_json, m.all_branches,
                o.name AS org_name, o.slug AS org_slug, o.default_timezone, o.currency_code
           FROM organization_memberships m
           JOIN organizations o ON o.id = m.organization_id
          WHERE m.organization_id = $1 AND m.user_id = $2 LIMIT 1`,
        [orgId, user.id],
      );
      const row = mRes.rows[0]!;
      const bRes = await tx.query<{ branch_id: string }>(
        `SELECT branch_id FROM staff_branch_assignments
          WHERE organization_id = $1 AND org_membership_id = $2`,
        [orgId, row.id],
      );
      const cntRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM branches WHERE organization_id = $1 AND status = 'active'`,
        [orgId],
      );
      const subscriptionSummary = await loadAuthSubscriptionSummary(tx, orgId!);
      return {
        user: { id: user.id, email: user.email, fullName: user.full_name, isPlatformAdmin: user.is_platform_admin },
        organization: {
          id: orgId!,
          name: row.org_name,
          slug: row.org_slug,
          defaultTimezone: row.default_timezone,
          currencyCode: row.currency_code.trim(),
        },
        role: row.role,
        capabilities: row.capabilities_json ?? {},
        allBranches: row.role === 'owner' || row.all_branches,
        allowedBranchIds: bRes.rows.map((r) => r.branch_id),
        branchCount: Number(cntRes.rows[0]?.cnt ?? '0'),
        subscription: subscriptionSummary,
        csrfToken: rawCsrfToken,
      };
    });
  }

  return c.json({ data: me }, 200);
});

authRoutes.get('/me', requireAuth, async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  // Rotate/re-issue a fresh CSRF token tied to the active session so SPA reload works safely.
  const newCsrfToken = generateOpaqueToken(24);
  const newCsrfHash = await sha256Hex(newCsrfToken);
  await db.withPlatformTx(async (tx) => {
    await tx.query('UPDATE sessions SET csrf_token_hash = $1 WHERE id = $2', [
      newCsrfHash,
      auth.sessionId,
    ]);
  });

  const subscriptionSummary = auth.organizationId
    ? await db.withTenantTx({ orgId: auth.organizationId, userId: auth.userId }, async (tx) =>
        loadAuthSubscriptionSummary(tx, auth.organizationId!),
      )
    : null;

  const payload: AuthMeResponse = {
    user: {
      id: auth.userId,
      email: auth.email,
      fullName: auth.fullName,
      isPlatformAdmin: auth.isPlatformAdmin,
    },
    organization: auth.organizationId
      ? {
          id: auth.organizationId,
          name: auth.organizationName!,
          slug: auth.organizationSlug!,
          defaultTimezone: auth.defaultTimezone!,
          currencyCode: auth.currencyCode!,
        }
      : null,
    role: auth.role,
    capabilities: auth.capabilities,
    allBranches: auth.allBranches,
    allowedBranchIds: auth.allowedBranchIds,
    branchCount: auth.branchCount,
    subscription: subscriptionSummary,
    csrfToken: newCsrfToken,
  };
  return c.json({ data: payload }, 200);
});

authRoutes.post('/logout', requireAuth, requireCsrf, async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  await db.withPlatformTx(async (tx) => {
    await tx.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [auth.sessionId]);
  });
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ data: { loggedOut: true } }, 200);
});

authRoutes.post('/password/change', requireAuth, requireCsrf, rateLimit('auth', 10), async (c) => {
  const input = changePasswordSchema.parse(await c.req.json());
  const auth = c.get('auth');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const user = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [auth.userId],
    );
    return res.rows[0] ?? null;
  });

  if (!user || !(await verifyPassword(input.currentPassword, user.password_hash))) {
    throw new AppError(401, 'INVALID_PASSWORD', 'Current password is incorrect');
  }

  const nextHash = await hashPassword(input.newPassword);
  await db.withPlatformTx(async (tx) => {
    await tx.query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2', [
      nextHash,
      auth.userId,
    ]);
    // Revoke all other sessions for this user.
    await tx.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
      [auth.userId, auth.sessionId],
    );
  });

  if (auth.organizationId) {
    await db.withTenantTx({ orgId: auth.organizationId, userId: auth.userId }, async (tx) => {
      await writeAuditEvent(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: auth.userId,
        requestId,
      });
    });
  }

  return c.json({ data: { changed: true } }, 200);
});
