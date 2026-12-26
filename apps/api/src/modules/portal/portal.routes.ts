import { getLocalDateInTimezone } from '@gympulse/shared';
import { Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { constantTimeEqualHex, generateOpaqueToken, sha256Hex } from '../../lib/tokens.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { assertFeatureEntitlement, getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';
import { StaffIssuedCodePortalAuthProvider } from './portal-auth.provider.js';

export const PORTAL_SESSION_COOKIE = 'gp_portal_session';
const PORTAL_CODE_TTL_MINUTES = 15;
const PORTAL_MAX_ATTEMPTS = 5;
const PORTAL_SESSION_TTL_HOURS = 24;

interface PortalSessionContext {
  sessionId: string;
  organizationId: string;
  memberId: string;
}

type PortalAppEnv = AppEnv & { Variables: AppEnv['Variables'] & { portal: PortalSessionContext } };

export const portalStaffRoutes = new Hono<AppEnv>();
export const portalRoutes = new Hono<PortalAppEnv>();

const portalAuthProvider = new StaffIssuedCodePortalAuthProvider();

const exchangeSchema = z.object({
  gymSlug: z.string().min(2).max(120),
  gymId: z.string().min(2).max(40),
  code: z.string().min(6).max(20),
});

function extractPortalToken(c: Parameters<MiddlewareHandler<PortalAppEnv>>[0]): string | null {
  const authHeader = c.req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return getCookie(c, PORTAL_SESSION_COOKIE) ?? null;
}

/**
 * STRICT realm separation:
 * - Reads ONLY `gp_portal_session` cookie or Bearer portal token.
 * - NEVER reads staff `gp_session` cookie!
 * - Looks up `member_portal_sessions` ONLY (never `sessions`).
 */
const requirePortalAuth: MiddlewareHandler<PortalAppEnv> = async (c, next) => {
  const rawToken = extractPortalToken(c);
  if (!rawToken) {
    throw new AppError(401, 'PORTAL_UNAUTHORIZED', 'Member portal sign-in required');
  }
  const tokenHash = await sha256Hex(rawToken);
  const db = c.get('db');
  const res = await db.withPlatformTx((tx) =>
    tx.query<{
      session_id: string;
      organization_id: string;
      member_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(`SELECT * FROM portal_lookup_session($1)`, [tokenHash]),
  );
  const sess = res.rows[0];
  if (!sess || sess.revoked_at || new Date(sess.expires_at).getTime() <= Date.now()) {
    throw new AppError(401, 'PORTAL_SESSION_INVALID', 'Portal session expired or revoked');
  }
  c.set('portal', {
    sessionId: sess.session_id,
    organizationId: sess.organization_id,
    memberId: sess.member_id,
  });
  await next();
};

// ── STAFF ENDPOINTS (mounted under /api/v1/members) ──
portalStaffRoutes.use('*', requireAuth, rejectClientTenantOverride);

portalStaffRoutes.post(
  '/:id/portal-code',
  requireRoles('owner', 'branch_manager', 'staff'),
  requireCsrf,
  rateLimit('write', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const memberId = c.req.param('id');
    const db = c.get('db');
    const requestId = c.get('requestId');

    const challenge = await portalAuthProvider.issueChallenge(PORTAL_CODE_TTL_MINUTES);

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mRes = await tx.query<{ id: string; home_branch_id: string; gym_id: string; status: string }>(
        `SELECT id, home_branch_id, gym_id, status FROM members
          WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
        [orgId, memberId],
      );
      const member = mRes.rows[0];
      if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
      assertBranchScope(auth, member.home_branch_id);
      if (member.status !== 'active') {
        throw new AppError(409, 'MEMBER_NOT_ACTIVE', 'Portal codes can only be issued for active members');
      }

      const oRes = await tx.query<{ slug: string }>(`SELECT slug::text FROM organizations WHERE id = $1 LIMIT 1`, [orgId]);
      const gymSlug = oRes.rows[0]?.slug ?? '';

      // Revoke any prior unused portal codes for this member
      await tx.query(
        `UPDATE member_portal_codes SET revoked_at = now()
          WHERE organization_id = $1 AND member_id = $2 AND used_at IS NULL AND revoked_at IS NULL`,
        [orgId, memberId],
      );

      await tx.query(
        `INSERT INTO member_portal_codes (
           organization_id, member_id, code_hash, issued_by_user_id, expires_at
         ) VALUES ($1, $2, $3, $4, $5)`,
        [orgId, memberId, challenge.codeHash, auth.userId, challenge.expiresAt],
      );

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: member.home_branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'member_portal.code_issued',
        entityType: 'member',
        entityId: memberId,
        afterJson: { channel: challenge.channel, expiresAt: challenge.expiresAt.toISOString() },
        requestId,
      });

      return {
        code: challenge.codePlaintext,
        gymId: member.gym_id,
        gymSlug,
        expiresAt: challenge.expiresAt.toISOString(),
        channel: challenge.channel,
        portalPath: `/portal?gym=${encodeURIComponent(gymSlug)}&id=${encodeURIComponent(member.gym_id)}`,
      };
    });

    return c.json({ data }, 201);
  },
);

portalStaffRoutes.post(
  '/:id/portal-sessions/revoke',
  requireRoles('owner', 'branch_manager'),
  requireCsrf,
  rateLimit('write', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const memberId = c.req.param('id');
    const db = c.get('db');
    const requestId = c.get('requestId');

    const count = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mRes = await tx.query<{ home_branch_id: string }>(
        `SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
        [orgId, memberId],
      );
      if (!mRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
      assertBranchScope(auth, mRes.rows[0].home_branch_id);

      const upd = await tx.query(
        `UPDATE member_portal_sessions SET revoked_at = now()
          WHERE organization_id = $1 AND member_id = $2 AND revoked_at IS NULL`,
        [orgId, memberId],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: mRes.rows[0].home_branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'member_portal.sessions_revoked',
        entityType: 'member',
        entityId: memberId,
        afterJson: { revokedCount: upd.rowCount ?? 0 },
        requestId,
      });
      return upd.rowCount ?? 0;
    });

    return c.json({ data: { revokedCount: count } }, 200);
  },
);

// ── MEMBER PORTAL PUBLIC EXCHANGE ──
// Dedicated per-IP rate limit on public portal code exchange (10 attempts/min/IP).
portalRoutes.post('/exchange', rateLimit('portal_exchange_ip', 10, 60_000), async (c) => {
  const input = exchangeSchema.parse(await c.req.json());
  const db = c.get('db');
  const submittedHash = await portalAuthProvider.hashSubmittedCode(input.code);

  const lookup = await db.withPlatformTx((tx) =>
    tx.query<{
      organization_id: string;
      member_id: string;
      org_name: string;
      org_slug: string;
    }>(`SELECT * FROM portal_lookup_member_for_code($1, $2)`, [input.gymSlug.trim().toLowerCase(), input.gymId.trim()]),
  );
  const target = lookup.rows[0];
  if (!target) {
    throw new AppError(401, 'PORTAL_CODE_INVALID', 'Invalid gym, Gym ID, or access code');
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + PORTAL_SESSION_TTL_HOURS * 3_600_000);

  const result = await db.withTenantTx({ orgId: target.organization_id, userId: '' }, async (tx) => {
    // Per-member lockout across ALL codes issued in the last 15 minutes (cannot bypass via re-issue).
    const recentFailRes = await tx.query<{ total_attempts: string }>(
      `SELECT COALESCE(sum(attempt_count), 0)::text AS total_attempts
         FROM member_portal_codes
        WHERE organization_id = $1 AND member_id = $2
          AND created_at >= now() - interval '15 minutes'`,
      [target.organization_id, target.member_id],
    );
    if (Number(recentFailRes.rows[0]?.total_attempts ?? '0') >= PORTAL_MAX_ATTEMPTS) {
      return {
        ok: false as const,
        code: 'PORTAL_MEMBER_LOCKED',
        message: 'Too many invalid attempts for this member. Please wait 15 minutes before trying again.',
      };
    }

    const codeRes = await tx.query<{
      id: string;
      code_hash: string;
      expires_at: Date;
      attempt_count: number;
      used_at: Date | null;
      revoked_at: Date | null;
    }>(
      `SELECT id, code_hash, expires_at, attempt_count, used_at, revoked_at
         FROM member_portal_codes
        WHERE organization_id = $1 AND member_id = $2
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [target.organization_id, target.member_id],
    );
    const codeRow = codeRes.rows[0];
    if (!codeRow || codeRow.revoked_at || codeRow.used_at) {
      return { ok: false as const, code: 'PORTAL_CODE_INVALID', message: 'Invalid or already used access code' };
    }
    if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
      return { ok: false as const, code: 'PORTAL_CODE_EXPIRED', message: 'This access code has expired. Ask the front desk for a new one.' };
    }
    if (codeRow.attempt_count >= PORTAL_MAX_ATTEMPTS) {
      return { ok: false as const, code: 'PORTAL_CODE_LOCKED', message: 'Too many invalid attempts. Ask the front desk for a new code.' };
    }
    if (!constantTimeEqualHex(codeRow.code_hash, submittedHash)) {
      const nextAttempts = codeRow.attempt_count + 1;
      await tx.query(
        `UPDATE member_portal_codes
            SET attempt_count = $3::int,
                revoked_at = CASE WHEN $3::int >= $4::int THEN now() ELSE revoked_at END
          WHERE organization_id = $1 AND id = $2`,
        [target.organization_id, codeRow.id, nextAttempts, PORTAL_MAX_ATTEMPTS],
      );
      if (nextAttempts >= PORTAL_MAX_ATTEMPTS) {
        return { ok: false as const, code: 'PORTAL_CODE_LOCKED', message: 'Too many invalid attempts. Ask the front desk for a new code.' };
      }
      return { ok: false as const, code: 'PORTAL_CODE_INVALID', message: 'Invalid gym, Gym ID, or access code' };
    }

    await tx.query(
      `UPDATE member_portal_codes SET used_at = now() WHERE organization_id = $1 AND id = $2`,
      [target.organization_id, codeRow.id],
    );
    await tx.query(
      `INSERT INTO member_portal_sessions (organization_id, member_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [target.organization_id, target.member_id, tokenHash, expiresAt],
    );
    return { ok: true as const };
  });

  if (!result.ok) {
    throw new AppError(
      result.code === 'PORTAL_CODE_LOCKED' || result.code === 'PORTAL_MEMBER_LOCKED' ? 429 : 401,
      result.code,
      result.message,
    );
  }

  setCookie(c, PORTAL_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: c.get('config').cookieSecure,
    path: '/api/v1/portal',
    maxAge: PORTAL_SESSION_TTL_HOURS * 3600,
  });

  return c.json(
    {
      data: {
        portalToken: rawToken,
        expiresAt: expiresAt.toISOString(),
        gymName: target.org_name,
        gymSlug: target.org_slug,
      },
    },
    200,
  );
});

portalRoutes.post('/logout', requirePortalAuth, async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    await tx.query(
      `UPDATE member_portal_sessions SET revoked_at = now() WHERE organization_id = $1 AND id = $2`,
      [portal.organizationId, portal.sessionId],
    );
  });
  deleteCookie(c, PORTAL_SESSION_COOKIE, { path: '/api/v1/portal' });
  return c.json({ data: { ok: true } }, 200);
});

// ── PORTAL READ ENDPOINTS (OWN DATA ONLY, ZERO NOTES/PII/OTHER MEMBERS) ──
portalRoutes.get('/me', requirePortalAuth, rateLimit('read', 120), async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, portal.organizationId, false);
    const hasExtras = Boolean(
      sub.effectiveEntitlements.multi_branch_dashboard || sub.effectiveEntitlements.advanced_analytics,
    );

    const mRes = await tx.query<{
      gym_id: string;
      full_name: string;
      status: string;
      home_branch_name: string;
      org_name: string;
      org_slug: string;
    }>(
      `SELECT m.gym_id, m.full_name, m.status, b.name AS home_branch_name, o.name AS org_name, o.slug::text AS org_slug
         FROM members m
         JOIN branches b ON b.organization_id = m.organization_id AND b.id = m.home_branch_id
         JOIN organizations o ON o.id = m.organization_id
        WHERE m.organization_id = $1 AND m.id = $2 AND m.deleted_at IS NULL
        LIMIT 1`,
      [portal.organizationId, portal.memberId],
    );
    const member = mRes.rows[0];
    if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');

    const mmRes = await tx.query<{
      plan_name: string;
      status: string;
      start_date: string;
      current_end_date: string;
    }>(
      `SELECT p.name AS plan_name, mm.status, mm.start_date::text, mm.current_end_date::text
         FROM member_memberships mm
         JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
        WHERE mm.organization_id = $1 AND mm.member_id = $2
        ORDER BY mm.current_end_date DESC
        LIMIT 1`,
      [portal.organizationId, portal.memberId],
    );
    const ms = mmRes.rows[0];

    const qrRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_qr_tokens
        WHERE organization_id = $1 AND member_id = $2 AND status = 'active'`,
      [portal.organizationId, portal.memberId],
    );

    return {
      gymName: member.org_name,
      gymSlug: member.org_slug,
      homeBranchName: member.home_branch_name,
      member: {
        gymId: member.gym_id,
        fullName: member.full_name,
        status: member.status,
      },
      membership: ms
        ? {
            planName: ms.plan_name,
            status: ms.status,
            startDate: String(ms.start_date).slice(0, 10),
            endDate: String(ms.current_end_date).slice(0, 10),
          }
        : null,
      hasActiveQr: Number(qrRes.rows[0]?.cnt ?? '0') > 0,
      entitlements: {
        multiBranchInfo: hasExtras,
        receiptsDownload: hasExtras,
      },
    };
  });
  return c.json({ data }, 200);
});

portalRoutes.get('/payments', requirePortalAuth, rateLimit('read', 120), async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    const res = await tx.query<{
      id: string;
      purpose: string;
      payment_method: string;
      amount_centavos: string;
      currency_code: string;
      status: string;
      receipt_number: string | null;
      paid_at: Date | null;
      created_at: Date;
    }>(
      `SELECT id, purpose, payment_method::text, amount_centavos::text, currency_code,
              status, receipt_number, paid_at, created_at
         FROM member_payments
        WHERE organization_id = $1 AND member_id = $2
        ORDER BY created_at DESC
        LIMIT 50`,
      [portal.organizationId, portal.memberId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      purpose: r.purpose,
      paymentMethod: r.payment_method,
      amountCentavos: Number(r.amount_centavos),
      currencyCode: r.currency_code.trim(),
      status: r.status,
      receiptNumber: r.receipt_number,
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  });
  return c.json({ data }, 200);
});

portalRoutes.get('/installments', requirePortalAuth, rateLimit('read', 120), async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    const res = await tx.query<{
      id: string;
      plan_id: string;
      seq_number: number;
      due_date: string;
      amount_due_centavos: string;
      amount_paid_centavos: string;
      status: string;
    }>(
      `SELECT ii.id, ii.plan_id, ii.seq_number, ii.due_date::text,
              ii.amount_due_centavos::text, ii.amount_paid_centavos::text, ii.status
         FROM installment_items ii
         JOIN installment_plans ip ON ip.organization_id = ii.organization_id AND ip.id = ii.plan_id
        WHERE ii.organization_id = $1 AND ip.member_id = $2 AND ii.status <> 'void'
        ORDER BY ii.due_date ASC, ii.seq_number ASC
        LIMIT 50`,
      [portal.organizationId, portal.memberId],
    );
    return res.rows.map((r) => {
      const dueDate = String(r.due_date).slice(0, 10);
      const due = Number(r.amount_due_centavos);
      const paid = Number(r.amount_paid_centavos);
      return {
        id: r.id,
        planId: r.plan_id,
        seqNumber: r.seq_number,
        dueDate,
        amountDueCentavos: due,
        amountPaidCentavos: paid,
        remainingCentavos: Math.max(0, due - paid),
        overdue: paid < due && dueDate < todayManila,
      };
    });
  });
  return c.json({ data }, 200);
});

portalRoutes.get('/qr', requirePortalAuth, rateLimit('read', 120), async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    const mRes = await tx.query<{ gym_id: string; full_name: string }>(
      `SELECT gym_id, full_name FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
      [portal.organizationId, portal.memberId],
    );
    const member = mRes.rows[0];
    if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    const qrRes = await tx.query<{ token_prefix: string }>(
      `SELECT token_prefix FROM member_qr_tokens
        WHERE organization_id = $1 AND member_id = $2 AND status = 'active'
        ORDER BY issued_at DESC LIMIT 1`,
      [portal.organizationId, portal.memberId],
    );
    // Display safe stable Gym ID pass payload (never exposes raw secret token hash).
    return {
      gymId: member.gym_id,
      fullName: member.full_name,
      hasActiveQr: Boolean(qrRes.rows[0]),
      qrPayload: `GYMPULSE:${member.gym_id}`,
      note: 'Present this pass at the front desk scanner.',
    };
  });
  return c.json({ data }, 200);
});

// Multi-Branch+ EXTRA: multi-branch access info (403 on Solo Gym)
portalRoutes.get('/branches', requirePortalAuth, rateLimit('read', 60), async (c) => {
  const portal = c.get('portal');
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    await assertFeatureEntitlement(tx, portal.organizationId, 'multi_branch_dashboard');
    const res = await tx.query<{ name: string; address_text: string | null }>(
      `SELECT DISTINCT b.name, b.address_text
         FROM member_memberships mm
         JOIN member_membership_branches mmb
           ON mmb.organization_id = mm.organization_id AND mmb.member_membership_id = mm.id
         JOIN branches b ON b.organization_id = mmb.organization_id AND b.id = mmb.branch_id
        WHERE mm.organization_id = $1 AND mm.member_id = $2 AND mm.status IN ('active', 'frozen')
        ORDER BY b.name ASC`,
      [portal.organizationId, portal.memberId],
    );
    return res.rows.map((r) => ({ name: r.name, address: r.address_text }));
  });
  return c.json({ data }, 200);
});

// Multi-Branch+ EXTRA: receipt download (403 on Solo Gym; strictly own payment only)
portalRoutes.get('/payments/:paymentId/receipt', requirePortalAuth, rateLimit('read', 60), async (c) => {
  const portal = c.get('portal');
  const paymentId = c.req.param('paymentId');
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId: portal.organizationId, userId: '' }, async (tx) => {
    await assertFeatureEntitlement(tx, portal.organizationId, 'multi_branch_dashboard');
    const res = await tx.query<{
      id: string;
      receipt_number: string | null;
      amount_centavos: string;
      currency_code: string;
      payment_method: string;
      status: string;
      paid_at: Date | null;
      org_name: string;
      member_name: string;
      gym_id: string;
    }>(
      `SELECT p.id, p.receipt_number, p.amount_centavos::text, p.currency_code,
              p.payment_method::text, p.status, p.paid_at,
              o.name AS org_name, m.full_name AS member_name, m.gym_id
         FROM member_payments p
         JOIN organizations o ON o.id = p.organization_id
         JOIN members m ON m.organization_id = p.organization_id AND m.id = p.member_id
        WHERE p.organization_id = $1 AND p.member_id = $2 AND p.id = $3
        LIMIT 1`,
      [portal.organizationId, portal.memberId, paymentId],
    );
    const r = res.rows[0];
    if (!r) throw new AppError(404, 'NOT_FOUND', 'Receipt not found');
    return {
      gymName: r.org_name,
      memberName: r.member_name,
      gymId: r.gym_id,
      receiptNumber: r.receipt_number ?? 'PENDING',
      amountCentavos: Number(r.amount_centavos),
      currencyCode: r.currency_code.trim(),
      paymentMethod: r.payment_method,
      status: r.status,
      paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
      disclaimer: 'Internal payment acknowledgment record — not a BIR-registered official receipt.',
    };
  });
  return c.json({ data }, 200);
});
