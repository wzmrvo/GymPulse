import { getLocalDateInTimezone } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { isWithinQuietHoursManila } from '../../providers/sms.js';
import { enqueueMemberNotificationInTx } from '../notifications/index.js';
import { assertFeatureEntitlement } from '../subscriptions/index.js';

const DEFAULT_REMIND_CAP = 200;

export const v5RetentionRoutes = new Hono<AppEnv>();
export const v5BiRoutes = new Hono<AppEnv>();

v5RetentionRoutes.use('*', requireAuth, rejectClientTenantOverride);
v5BiRoutes.use('*', requireAuth, rejectClientTenantOverride);

const retentionSettingsSchema = z.object({
  attendanceGapDays: z.number().int().min(3).max(180),
  expiringWindowDays: z.number().int().min(1).max(60),
  quietHoursStart: z.number().int().min(0).max(23).optional(),
  quietHoursEnd: z.number().int().min(0).max(23).optional(),
});

const remindMemberSchema = z.object({
  memberId: z.string().uuid().optional(),
  memberIds: z.array(z.string().uuid()).min(1).max(500).optional(),
  eventType: z.enum(['payment_due', 'payment_overdue', 'membership_expiring', 'inactive_member']).default('inactive_member'),
  channel: z.enum(['sms', 'in_app', 'email']).default('sms'),
  confirm: z.boolean().optional().default(false),
  cap: z.number().int().min(1).max(200).optional(),
}).refine((v) => Boolean(v.memberId || (v.memberIds && v.memberIds.length > 0)), {
  message: 'Provide memberId or memberIds',
});

// 4.1 Retention Center settings
v5RetentionRoutes.get('/settings', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      attendance_gap_days: number;
      expiring_window_days: number;
      quiet_hours_start: number;
      quiet_hours_end: number;
    }>(
      `SELECT attendance_gap_days, expiring_window_days, quiet_hours_start, quiet_hours_end
         FROM organization_retention_settings WHERE organization_id = $1 LIMIT 1`,
      [orgId],
    );
    const r = res.rows[0];
    return {
      attendanceGapDays: r?.attendance_gap_days ?? 14,
      expiringWindowDays: r?.expiring_window_days ?? 7,
      quietHoursStart: r?.quiet_hours_start ?? 21,
      quietHoursEnd: r?.quiet_hours_end ?? 7,
    };
  });
  return c.json({ data }, 200);
});

v5RetentionRoutes.put('/settings', requireRoles('owner'), requireCsrf, rateLimit('write', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = retentionSettingsSchema.parse(await c.req.json());
  const db = c.get('db');
  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `INSERT INTO organization_retention_settings (
         organization_id, attendance_gap_days, expiring_window_days, quiet_hours_start, quiet_hours_end, updated_by_user_id, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (organization_id) DO UPDATE SET
         attendance_gap_days = EXCLUDED.attendance_gap_days,
         expiring_window_days = EXCLUDED.expiring_window_days,
         quiet_hours_start = EXCLUDED.quiet_hours_start,
         quiet_hours_end = EXCLUDED.quiet_hours_end,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = now()
       RETURNING attendance_gap_days, expiring_window_days, quiet_hours_start, quiet_hours_end`,
      [orgId, input.attendanceGapDays, input.expiringWindowDays, input.quietHoursStart ?? 21, input.quietHoursEnd ?? 7, auth.userId],
    );
    const r = res.rows[0]!;
    return {
      attendanceGapDays: r.attendance_gap_days,
      expiringWindowDays: r.expiring_window_days,
      quietHoursStart: r.quiet_hours_start,
      quietHoursEnd: r.quiet_hours_end,
    };
  });
  return c.json({ data }, 200);
});

// 4.1 Retention Center: at-risk members (rule-based, no LLM)
v5RetentionRoutes.get('/at-risk', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const branchId = c.req.query('branchId');
  if (branchId) assertBranchScope(auth, branchId);
  const db = c.get('db');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sRes = await tx.query<{ attendance_gap_days: number; expiring_window_days: number }>(
      `SELECT attendance_gap_days, expiring_window_days FROM organization_retention_settings WHERE organization_id = $1 LIMIT 1`,
      [orgId],
    );
    const gapDays = sRes.rows[0]?.attendance_gap_days ?? 14;
    const expDays = sRes.rows[0]?.expiring_window_days ?? 7;

    const params: unknown[] = [orgId, expDays, todayManila];
    let branchFilter = '';
    if (branchId) {
      params.push(branchId);
      branchFilter = ` AND m.home_branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      branchFilter = ` AND m.home_branch_id = ANY($${params.length}::uuid[])`;
    }

    const res = await tx.query<{
      member_id: string;
      gym_id: string;
      full_name: string;
      branch_id: string;
      last_check_in: Date | null;
      expiring_date: string | null;
      sms_consent: boolean;
      sms_opted_out_at: Date | null;
    }>(
      `SELECT m.id AS member_id, m.gym_id, m.full_name, m.home_branch_id AS branch_id,
              (SELECT max(a.check_in_at) FROM attendance_sessions a
                WHERE a.organization_id = m.organization_id AND a.member_id = m.id
                  AND a.deleted_at IS NULL AND a.sync_status = 'accepted') AS last_check_in,
              (SELECT min(mm.current_end_date)::text FROM member_memberships mm
                WHERE mm.organization_id = m.organization_id AND mm.member_id = m.id
                  AND mm.status = 'active'
                  AND mm.current_end_date BETWEEN $3::date AND ($3::date + $2::int)) AS expiring_date,
              m.sms_consent, m.sms_opted_out_at
         FROM members m
        WHERE m.organization_id = $1
          AND m.deleted_at IS NULL
          AND m.status = 'active'
          ${branchFilter}
        ORDER BY m.created_at DESC
        LIMIT 250`,
      params,
    );

    const nowMs = Date.now();
    const items = [];
    for (const r of res.rows) {
      const daysSinceVisit = r.last_check_in
        ? Math.floor((nowMs - new Date(r.last_check_in).getTime()) / 86_400_000)
        : null;
      const isAttendanceGap = daysSinceVisit === null || daysSinceVisit >= gapDays;
      const isExpiring = Boolean(r.expiring_date);
      if (!isAttendanceGap && !isExpiring) continue;
      items.push({
        memberId: r.member_id,
        gymId: r.gym_id,
        fullName: r.full_name,
        branchId: r.branch_id,
        riskReason: isExpiring && isAttendanceGap ? 'expiring_and_inactive' : isExpiring ? 'expiring_soon' : 'attendance_gap',
        daysSinceLastVisit: daysSinceVisit,
        expiringDate: r.expiring_date,
        suggestedAction: isExpiring ? 'membership_expiring' : 'inactive_member',
        canSms: Boolean(r.sms_consent && !r.sms_opted_out_at),
      });
    }

    return {
      ruleSource: 'rule_based',
      thresholds: { attendanceGapDays: gapDays, expiringWindowDays: expDays },
      asOfDate: todayManila,
      atRiskMembers: items,
    };
  });

  return c.json({ data }, 200);
});

v5RetentionRoutes.post('/remind', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = remindMemberSchema.parse(await c.req.json());
  const db = c.get('db');
  const sms = c.get('sms');
  const effectiveCap = Math.min(DEFAULT_REMIND_CAP, input.cap ?? DEFAULT_REMIND_CAP);
  const uniqueIds = Array.from(new Set(input.memberIds ?? (input.memberId ? [input.memberId] : [])));
  const targetIds = uniqueIds.slice(0, effectiveCap);
  const capped = uniqueIds.length > effectiveCap;
  const now = new Date();

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mRes = await tx.query<{
      id: string;
      home_branch_id: string;
      phone_e164: string | null;
      sms_consent: boolean;
      sms_opted_out_at: Date | null;
    }>(
      `SELECT id, home_branch_id, phone_e164, sms_consent, sms_opted_out_at
         FROM members
        WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [orgId, targetIds],
    );
    if (mRes.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    for (const row of mRes.rows) {
      assertBranchScope(auth, row.home_branch_id);
    }

    const qRes = await tx.query<{ quiet_hours_start: number; quiet_hours_end: number }>(
      `SELECT quiet_hours_start, quiet_hours_end FROM organization_retention_settings WHERE organization_id = $1 LIMIT 1`,
      [orgId],
    );
    const quietNow = isWithinQuietHoursManila(now, qRes.rows[0]?.quiet_hours_start ?? 21, qRes.rows[0]?.quiet_hours_end ?? 7);

    const eligibleSms = mRes.rows.filter(
      (r) => input.channel === 'sms' && r.sms_consent && !r.sms_opted_out_at && Boolean(r.phone_e164),
    );
    const creditsNeeded = quietNow ? 0 : eligibleSms.length;

    // Dry-run unless confirm === true
    if (!input.confirm) {
      return {
        dryRun: true,
        confirmRequired: true,
        recipientCount: mRes.rows.length,
        eligibleSmsCount: eligibleSms.length,
        creditsNeeded,
        quietHoursActive: quietNow,
        capped,
        cap: effectiveCap,
      };
    }

    const results = [];
    for (const row of mRes.rows) {
      const out = await enqueueMemberNotificationInTx(tx, {
        orgId,
        memberId: row.id,
        eventType: input.eventType,
        channel: input.channel,
        actorUserId: auth.userId,
        sms,
        now,
      });
      results.push({ memberId: row.id, ...out });
    }
    const first = results[0]!;
    return {
      dryRun: false,
      confirmRequired: false,
      recipientCount: results.length,
      eligibleSmsCount: eligibleSms.length,
      creditsNeeded,
      quietHoursActive: quietNow,
      capped,
      cap: effectiveCap,
      results,
      // Single-member response convenience
      id: first.id,
      status: first.status,
      replayed: first.replayed,
      isSimulated: first.isSimulated,
      suppressedReason: first.suppressedReason,
    };
  });

  if (data.dryRun) {
    return c.json({ data }, 200);
  }
  return c.json({ data }, data.replayed && data.recipientCount === 1 ? 200 : 201);
});

// 4.2 Revenue Recovery: overdue installments + lapsed members (integer centavos)
v5RetentionRoutes.get('/recovery', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const branchId = c.req.query('branchId');
  if (branchId) assertBranchScope(auth, branchId);
  const db = c.get('db');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const instParams: unknown[] = [orgId, todayManila];
    let instBranch = '';
    if (branchId) {
      instParams.push(branchId);
      instBranch = ` AND ii.branch_id = $${instParams.length}`;
    } else if (!auth.allBranches) {
      instParams.push(auth.allowedBranchIds);
      instBranch = ` AND ii.branch_id = ANY($${instParams.length}::uuid[])`;
    }

    const overdueRes = await tx.query<{
      item_id: string;
      plan_id: string;
      member_id: string;
      member_name: string;
      branch_id: string;
      due_date: string;
      owed_centavos: string;
    }>(
      `SELECT ii.id AS item_id, ii.plan_id, ip.member_id, m.full_name AS member_name,
              ii.branch_id, ii.due_date::text,
              (ii.amount_due_centavos - ii.amount_paid_centavos)::text AS owed_centavos
         FROM installment_items ii
         JOIN installment_plans ip ON ip.organization_id = ii.organization_id AND ip.id = ii.plan_id
         JOIN members m ON m.organization_id = ii.organization_id AND m.id = ip.member_id
        WHERE ii.organization_id = $1
          AND ii.status <> 'void'
          AND ii.due_date < $2::date
          AND ii.amount_paid_centavos < ii.amount_due_centavos
          AND ip.status <> 'cancelled'
          ${instBranch}
        ORDER BY ii.due_date ASC
        LIMIT 100`,
      instParams,
    );

    const overdueInstallments = overdueRes.rows.map((r) => ({
      itemId: r.item_id,
      planId: r.plan_id,
      memberId: r.member_id,
      memberName: r.member_name,
      branchId: r.branch_id,
      dueDate: String(r.due_date).slice(0, 10),
      owedCentavos: Number(r.owed_centavos),
    }));

    const lapsedParams: unknown[] = [orgId, todayManila];
    let lapsedBranch = '';
    if (branchId) {
      lapsedParams.push(branchId);
      lapsedBranch = ` AND m.home_branch_id = $${lapsedParams.length}`;
    } else if (!auth.allBranches) {
      lapsedParams.push(auth.allowedBranchIds);
      lapsedBranch = ` AND m.home_branch_id = ANY($${lapsedParams.length}::uuid[])`;
    }

    const lapsedRes = await tx.query<{
      member_id: string;
      member_name: string;
      branch_id: string;
      last_end_date: string;
      last_plan_price_centavos: string;
    }>(
      `SELECT m.id AS member_id, m.full_name AS member_name, m.home_branch_id AS branch_id,
              max(mm.current_end_date)::text AS last_end_date,
              COALESCE((SELECT p.price_centavos FROM member_memberships mm2
                          JOIN membership_plans p ON p.organization_id = mm2.organization_id AND p.id = mm2.plan_id
                         WHERE mm2.organization_id = m.organization_id AND mm2.member_id = m.id
                         ORDER BY mm2.current_end_date DESC LIMIT 1), 0)::text AS last_plan_price_centavos
         FROM members m
         JOIN member_memberships mm ON mm.organization_id = m.organization_id AND mm.member_id = m.id
        WHERE m.organization_id = $1
          AND m.deleted_at IS NULL
          AND m.status = 'active'
          ${lapsedBranch}
          AND NOT EXISTS (
            SELECT 1 FROM member_memberships act
             WHERE act.organization_id = m.organization_id AND act.member_id = m.id
               AND act.status IN ('active', 'frozen')
               AND act.current_end_date >= $2::date
          )
        GROUP BY m.id, m.full_name, m.home_branch_id, m.organization_id
        ORDER BY max(mm.current_end_date) DESC
        LIMIT 100`,
      lapsedParams,
    );

    const lapsedMembers = lapsedRes.rows.map((r) => ({
      memberId: r.member_id,
      memberName: r.member_name,
      branchId: r.branch_id,
      lastEndDate: String(r.last_end_date).slice(0, 10),
      estimatedRenewalCentavos: Number(r.last_plan_price_centavos),
    }));

    const overdueCentavos = overdueInstallments.reduce((s, x) => s + x.owedCentavos, 0);
    const lapsedPotentialCentavos = lapsedMembers.reduce((s, x) => s + x.estimatedRenewalCentavos, 0);

    return {
      asOfDate: todayManila,
      overdueInstallments,
      lapsedMembers,
      overdueReceivablesCentavos: overdueCentavos,
      lapsedPotentialCentavos,
      totalRecoverableCentavos: overdueCentavos + lapsedPotentialCentavos,
      methodNote: 'Rule-based sum of unpaid overdue installments plus last plan price of lapsed members (estimate only — separate from collected revenue).',
    };
  });

  return c.json({ data }, 200);
});

// 4.3 Basic BI: revenue by branch & period, new vs churned, payment method mix
// Plan gating: Solo Gym basic single-branch; cross-branch requires `multi_branch_dashboard`.
v5BiRoutes.get('/v5-bi', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const scope = c.req.query('scope') === 'cross_branch' ? 'cross_branch' : 'basic';
  const days = Math.min(365, Math.max(7, Number(c.req.query('days') ?? '30') || 30));
  const db = c.get('db');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    if (scope === 'cross_branch') {
      await assertFeatureEntitlement(tx, orgId, 'multi_branch_dashboard');
    }

    const revParams: unknown[] = [orgId, todayManila, days];
    let revBranchFilter = '';
    if (!auth.allBranches) {
      revParams.push(auth.allowedBranchIds);
      revBranchFilter = ` AND p.branch_id = ANY($${revParams.length}::uuid[])`;
    }

    const revByBranchRes = await tx.query<{
      branch_id: string;
      branch_name: string;
      gross_centavos: string;
      payment_count: string;
    }>(
      `SELECT p.branch_id, b.name AS branch_name,
              COALESCE(sum(p.amount_centavos), 0)::text AS gross_centavos,
              count(*)::text AS payment_count
         FROM member_payments p
         JOIN branches b ON b.organization_id = p.organization_id AND b.id = p.branch_id
        WHERE p.organization_id = $1
          AND p.status = 'confirmed'
          AND (p.paid_at AT TIME ZONE 'Asia/Manila')::date >= ($2::date - ($3::int - 1))
          ${revBranchFilter}
        GROUP BY p.branch_id, b.name
        ORDER BY sum(p.amount_centavos) DESC`,
      revParams,
    );

    const mixParams: unknown[] = [orgId, todayManila, days];
    let mixBranchFilter = '';
    if (!auth.allBranches) {
      mixParams.push(auth.allowedBranchIds);
      mixBranchFilter = ` AND branch_id = ANY($${mixParams.length}::uuid[])`;
    }

    const mixRes = await tx.query<{
      payment_method: string;
      total_centavos: string;
      payment_count: string;
    }>(
      `SELECT payment_method::text, COALESCE(sum(amount_centavos), 0)::text AS total_centavos, count(*)::text AS payment_count
         FROM member_payments
        WHERE organization_id = $1
          AND status = 'confirmed'
          AND (paid_at AT TIME ZONE 'Asia/Manila')::date >= ($2::date - ($3::int - 1))
          ${mixBranchFilter}
        GROUP BY payment_method
        ORDER BY sum(amount_centavos) DESC`,
      mixParams,
    );

    const newRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM members
        WHERE organization_id = $1 AND deleted_at IS NULL
          AND (created_at AT TIME ZONE 'Asia/Manila')::date >= ($2::date - ($3::int - 1))`,
      [orgId, todayManila, days],
    );
    const churnRes = await tx.query<{ cnt: string }>(
      `SELECT count(DISTINCT mm.member_id)::text AS cnt
         FROM member_memberships mm
        WHERE mm.organization_id = $1
          AND mm.current_end_date BETWEEN ($2::date - ($3::int - 1)) AND ($2::date - 1)
          AND NOT EXISTS (
            SELECT 1 FROM member_memberships act
             WHERE act.organization_id = mm.organization_id AND act.member_id = mm.member_id
               AND act.status IN ('active', 'frozen') AND act.current_end_date >= $2::date
          )`,
      [orgId, todayManila, days],
    );

    const branches = revByBranchRes.rows.map((r) => ({
      branchId: r.branch_id,
      branchName: r.branch_name,
      grossCentavos: Number(r.gross_centavos),
      paymentCount: Number(r.payment_count),
    }));

    return {
      scope,
      asOfDate: todayManila,
      windowDays: days,
      revenueByBranch: scope === 'cross_branch' ? branches : branches.slice(0, 1),
      totalGrossCentavos: branches.reduce((s, b) => s + b.grossCentavos, 0),
      newMembers: Number(newRes.rows[0]?.cnt ?? '0'),
      churnedMembers: Number(churnRes.rows[0]?.cnt ?? '0'),
      paymentMethodMix: mixRes.rows.map((r) => ({
        method: r.payment_method,
        totalCentavos: Number(r.total_centavos),
        paymentCount: Number(r.payment_count),
      })),
    };
  });

  return c.json({ data }, 200);
});
