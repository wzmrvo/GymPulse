import {
  addCalendarDays,
  analyticsQuerySchema,
  dashboardQuerySchema,
  getLocalDateInTimezone,
  upsertGuideSchema,
  type AnalyticsPeriod,
  type BusinessAnalyticsDto,
  type DashboardSummaryDto,
  type HelpGuideDto,
  type OperationalAlertDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { getTodayAttendanceMetrics } from '../attendance/index.js';
import { calculateFinanceSummary, getTodayFinanceMetrics } from '../finance/index.js';
import { getMemberCountsForDashboard } from '../members/index.js';
import { getMembershipStatsForDashboard } from '../memberships/index.js';
import { getOrgSubscriptionAndEntitlements } from '../subscriptions/index.js';

export const dashboardRoutes = new Hono<AppEnv>();
export const analyticsRoutes = new Hono<AppEnv>();
export const helpRoutes = new Hono<AppEnv>();
export const adminLearningRoutes = new Hono<AppEnv>();

dashboardRoutes.use('*', requireAuth, rejectClientTenantOverride);
analyticsRoutes.use('*', requireAuth, rejectClientTenantOverride);
helpRoutes.use('*', requireAuth);
adminLearningRoutes.use('*', requireAuth, requireRoles('super_admin'));

function periodStartDate(todayIso: string, period: AnalyticsPeriod): { fromDate: string; days: number } {
  switch (period) {
    case 'daily':
      return { fromDate: todayIso, days: 1 };
    case 'weekly':
      return { fromDate: addCalendarDays(todayIso, -6), days: 7 };
    case 'monthly':
      return { fromDate: addCalendarDays(todayIso, -29), days: 30 };
    case 'yearly':
      return { fromDate: addCalendarDays(todayIso, -364), days: 365 };
  }
}

dashboardRoutes.get('/summary', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = dashboardQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const summary = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const tz = auth.defaultTimezone ?? 'Asia/Manila';
    const currencyCode = auth.currencyCode ?? 'PHP';
    const todayIso = getLocalDateInTimezone(new Date(), tz);
    const in7DaysIso = addCalendarDays(todayIso, 7);

    const orgRes = await tx.query<{ address_text: string | null; payment_methods_json: string[] }>(
      'SELECT address_text, payment_methods_json FROM organizations WHERE id = $1',
      [orgId],
    );

    const memberStats = await getMemberCountsForDashboard(tx, orgId, query.branchId);
    const membershipStats = await getMembershipStatsForDashboard(tx, orgId, todayIso, in7DaysIso, query.branchId);
    const attStats = await getTodayAttendanceMetrics(tx, orgId, tz, query.branchId);
    const finStats = await getTodayFinanceMetrics(
      tx,
      orgId,
      currencyCode,
      tz,
      query.branchId,
      auth.allBranches ? undefined : auth.allowedBranchIds,
    );

    const dto: DashboardSummaryDto = {
      currencyCode,
      activeMembers: memberStats.totalActiveMembers,
      expiringIn7Days: membershipStats.expiringIn7Days,
      todayUniqueVisitors: attStats.uniqueVisitors,
      todayTotalSessions: attStats.totalSessions,
      pendingOfflineReviews: attStats.pendingOfflineReviews,
      unfinishedSessions: attStats.unfinishedSessions,
      todayFinance: finStats.summary,
      onboarding: {
        profileComplete: Boolean(orgRes.rows[0]?.address_text),
        hasPlan: membershipStats.hasPlan,
        hasPaymentMethod: (orgRes.rows[0]?.payment_methods_json?.length ?? 0) > 0,
        hasFirstMember: memberStats.hasFirstMember,
        hasFirstQr: memberStats.hasFirstQr,
        hasFirstCheckIn: attStats.hasFirstCheckIn,
        hasFirstPayment: finStats.hasFirstPayment,
      },
    };
    return dto;
  });

  return c.json({ data: summary }, 200);
});

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Centralized Organization Business Analytics (members, attendance, finance, packages).
 * Explicitly separates Unique Visitors from Total Attendance Sessions and
 * Gross Revenue from Net Revenue and Operating Profit.
 */
analyticsRoutes.get('/overview', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = analyticsQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);
  const requestedBranchIds = query.branchIds
    ? query.branchIds.split(',').map((s) => s.trim()).filter((s) => /^[0-9a-fA-F-]{36}$/.test(s))
    : [];
  for (const bid of requestedBranchIds) assertBranchScope(auth, bid);

  const tz = auth.defaultTimezone ?? 'Asia/Manila';
  const currencyCode = auth.currencyCode ?? 'PHP';
  const toDate = getLocalDateInTimezone(new Date(), tz);
  const { fromDate, days } = periodStartDate(toDate, query.period);

  const analytics = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    if (sub.overrideEntitlements.advanced_analytics === false) {
      throw new AppError(
        403,
        'FEATURE_NOT_ENTITLED',
        `Feature "advanced_analytics" is not enabled on your organization's ${sub.plan.name} plan.`,
      );
    }
    const insightsLevel: 'solo_value' | 'basic' | 'advanced' =
      sub.effectiveEntitlements.advanced_analytics === true || sub.plan.analyticsTier === 'enterprise'
        ? 'advanced'
        : sub.effectiveEntitlements.basic_insights === true
          ? 'basic'
          : 'solo_value';
    const allowedBranches = query.branchId
      ? [query.branchId]
      : requestedBranchIds.length > 0
        ? requestedBranchIds
        : auth.allBranches
          ? null
          : auth.allowedBranchIds;

    // 1. Member metrics
    const memParams: unknown[] = [orgId, fromDate, toDate, tz];
    let memBranchSql = '';
    if (allowedBranches) {
      memParams.push(allowedBranches);
      memBranchSql = ` AND m.home_branch_id = ANY($${memParams.length}::uuid[])`;
    }
    const memRes = await tx.query<{
      total_registered: string;
      new_in_period: string;
      active_cnt: string;
    }>(
      `SELECT
         count(*)::text AS total_registered,
         count(*) FILTER (
           WHERE (m.registered_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
         )::text AS new_in_period,
         count(*) FILTER (WHERE m.status = 'active')::text AS active_cnt
       FROM members m
      WHERE m.organization_id = $1${memBranchSql}`,
      memParams,
    );

    const mmStatsRes = await tx.query<{
      expired_cnt: string;
      renewals_cnt: string;
    }>(
      `SELECT
         count(DISTINCT member_id) FILTER (WHERE status = 'expired')::text AS expired_cnt,
         count(*) FILTER (
           WHERE start_date BETWEEN $2::date AND $3::date
         )::text AS renewals_cnt
       FROM member_memberships
      WHERE organization_id = $1`,
      [orgId, fromDate, toDate],
    );

    const inactiveRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
         FROM members m
        WHERE m.organization_id = $1
          AND m.status = 'active'
          AND NOT EXISTS (
            SELECT 1 FROM attendance_sessions a
             WHERE a.organization_id = m.organization_id
               AND a.member_id = m.id
               AND a.sync_status = 'accepted'
               AND a.status <> 'cancelled'
               AND a.is_test_record = false
               AND a.check_in_at >= now() - interval '30 days'
          )`,
      [orgId],
    );

    const totalRegistered = Number(memRes.rows[0]?.total_registered ?? '0');
    const newInPeriod = Number(memRes.rows[0]?.new_in_period ?? '0');
    const activeMembers = Number(memRes.rows[0]?.active_cnt ?? '0');
    const expiredMembers = Number(mmStatsRes.rows[0]?.expired_cnt ?? '0');
    const inactiveMembers = Number(inactiveRes.rows[0]?.cnt ?? '0');
    const renewalsInPeriod = Number(mmStatsRes.rows[0]?.renewals_cnt ?? '0');
    const retentionPct =
      totalRegistered > 0 ? Math.round((activeMembers / totalRegistered) * 1000) / 10 : 0;

    // 2. Attendance metrics
    const attParams: unknown[] = [orgId, fromDate, toDate, tz];
    let attBrSql = '';
    if (allowedBranches) {
      attParams.push(allowedBranches);
      attBrSql = ` AND a.branch_id = ANY($${attParams.length}::uuid[])`;
    }

    const attTotalsRes = await tx.query<{
      unique_visitors: string;
      total_sessions: string;
      active_days: string;
    }>(
      `SELECT
         count(DISTINCT a.member_id)::text AS unique_visitors,
         count(*)::text AS total_sessions,
         count(DISTINCT (a.check_in_at AT TIME ZONE $4)::date)::text AS active_days
       FROM attendance_sessions a
      WHERE a.organization_id = $1
        AND a.sync_status = 'accepted'
        AND a.status <> 'cancelled'
        AND a.is_test_record = false
        AND (a.check_in_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date${attBrSql}`,
      attParams,
    );

    const peakDayRes = await tx.query<{ dow: number; cnt: string }>(
      `SELECT extract(dow FROM (a.check_in_at AT TIME ZONE $4))::int AS dow, count(*)::text AS cnt
         FROM attendance_sessions a
        WHERE a.organization_id = $1
          AND a.sync_status = 'accepted'
          AND a.status <> 'cancelled'
          AND a.is_test_record = false
          AND (a.check_in_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date${attBrSql}
        GROUP BY dow
        ORDER BY count(*) DESC
        LIMIT 1`,
      attParams,
    );

    const peakHourRes = await tx.query<{ hr: number; cnt: string }>(
      `SELECT extract(hour FROM (a.check_in_at AT TIME ZONE $4))::int AS hr, count(*)::text AS cnt
         FROM attendance_sessions a
        WHERE a.organization_id = $1
          AND a.sync_status = 'accepted'
          AND a.status <> 'cancelled'
          AND a.is_test_record = false
          AND (a.check_in_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date${attBrSql}
        GROUP BY hr
        ORDER BY count(*) DESC
        LIMIT 1`,
      attParams,
    );

    const brListRes = await tx.query<{ id: string; name: string }>(
      allowedBranches
        ? `SELECT id, name FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY is_main DESC, name ASC`
        : `SELECT id, name FROM branches WHERE organization_id = $1 AND status = 'active' ORDER BY is_main DESC, name ASC`,
      allowedBranches ? [orgId, allowedBranches] : [orgId],
    );

    const attByBranchRes = await tx.query<{
      branch_id: string;
      unique_visitors: string;
      total_sessions: string;
    }>(
      `SELECT a.branch_id,
              count(DISTINCT a.member_id)::text AS unique_visitors,
              count(*)::text AS total_sessions
         FROM attendance_sessions a
        WHERE a.organization_id = $1
          AND a.sync_status = 'accepted'
          AND a.status <> 'cancelled'
          AND a.is_test_record = false
          AND (a.check_in_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date${attBrSql}
        GROUP BY a.branch_id`,
      attParams,
    );
    const attBrMap = new Map(attByBranchRes.rows.map((r) => [r.branch_id, r]));

    const uniqueVisitors = Number(attTotalsRes.rows[0]?.unique_visitors ?? '0');
    const totalSessions = Number(attTotalsRes.rows[0]?.total_sessions ?? '0');
    const activeDays = Number(attTotalsRes.rows[0]?.active_days ?? '0');

    // 3. Finance metrics
    const finSummary = await calculateFinanceSummary(tx, orgId, {
      currencyCode,
      tz,
      branchId: query.branchId,
      allowedBranchIds: auth.allBranches ? undefined : auth.allowedBranchIds,
      fromDate,
      toDate,
    });

    const pendingParams: unknown[] = [orgId];
    let pendingBrSql = '';
    if (allowedBranches) {
      pendingParams.push(allowedBranches);
      pendingBrSql = ` AND branch_id = ANY($${pendingParams.length}::uuid[])`;
    }
    const pendingRes = await tx.query<{ total: string; cnt: string }>(
      `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
         FROM member_payments
        WHERE organization_id = $1 AND status = 'pending'${pendingBrSql}`,
      pendingParams,
    );

    const finByBranch = [];
    for (const br of brListRes.rows) {
      const brFin = await calculateFinanceSummary(tx, orgId, {
        currencyCode,
        tz,
        branchId: br.id,
        fromDate,
        toDate,
      });
      finByBranch.push({
        branchId: br.id,
        branchName: br.name,
        grossRevenueCentavos: brFin.grossRevenueCentavos,
        refundsCentavos: brFin.refundsCentavos,
        netRevenueCentavos: brFin.netRevenueCentavos,
        operatingExpensesCentavos: brFin.operatingExpensesCentavos,
        operatingProfitCentavos: brFin.operatingProfitCentavos,
      });
    }

    // 4. Package popularity
    const pkgRes = await tx.query<{
      plan_id: string;
      plan_name: string;
      duration_type: BusinessAnalyticsDto['packagePopularity'][number]['durationType'];
      active_count: string;
      total_assigned: string;
    }>(
      `SELECT p.id AS plan_id,
              p.name AS plan_name,
              p.duration_type,
              count(mm.id) FILTER (WHERE mm.status IN ('active', 'grace'))::text AS active_count,
              count(mm.id)::text AS total_assigned
         FROM membership_plans p
         LEFT JOIN member_memberships mm
           ON mm.organization_id = p.organization_id AND mm.plan_id = p.id
        WHERE p.organization_id = $1
        GROUP BY p.id, p.name, p.duration_type
        ORDER BY count(mm.id) FILTER (WHERE mm.status IN ('active', 'grace')) DESC, p.name ASC`,
      [orgId],
    );

    const expiringRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_memberships
        WHERE organization_id = $1 AND status = 'active'
          AND current_end_date BETWEEN $2::date AND ($2::date + 7)`,
      [orgId, toDate],
    );
    const verRes = await tx.query<{ verification_status: string }>(
      `SELECT verification_status FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const alerts: OperationalAlertDto[] = [];
    const expCnt = Number(expiringRes.rows[0]?.cnt ?? '0');
    if (expCnt > 0) {
      alerts.push({
        id: 'expiring-7d',
        severity: 'warning',
        title: `${expCnt} membership(s) expiring within 7 days`,
        description: 'Follow up early to improve retention and reduce renewal lapse.',
        actionPath: '/memberships',
        actionLabel: 'Review Plans',
      });
    }
    if (inactiveMembers > 0) {
      alerts.push({
        id: 'inactive-30d',
        severity: 'info',
        title: `${inactiveMembers} active member(s) have no visit in 30 days`,
        description: 'Consider sending a check-in reminder through SMS Reminders.',
        actionPath: '/notifications',
        actionLabel: 'Open Reminders',
      });
    }
    const pendingCount = Number(pendingRes.rows[0]?.cnt ?? '0');
    if (pendingCount > 0) {
      alerts.push({
        id: 'pending-payments',
        severity: 'alert',
        title: `${pendingCount} unconfirmed pending payment(s)`,
        description: 'Pending kiosk or manual records are excluded from recognized revenue until confirmed.',
        actionPath: '/finance',
        actionLabel: 'Confirm Payments',
      });
    }
    if ((verRes.rows[0]?.verification_status ?? 'unverified') === 'unverified') {
      alerts.push({
        id: 'gym-unverified',
        severity: 'info',
        title: 'GYMPULSE Verified badge not requested yet',
        description: 'Submit your business & brand details in Gym Profile to display verified credibility.',
        actionPath: '/organization',
        actionLabel: 'Gym Profile',
      });
    }

    const vrRes = await tx.query<{ cnt: string; rev: string }>(
      `SELECT count(DISTINCT mm.id)::text AS cnt,
              COALESCE(sum(mp.amount_centavos), 0)::text AS rev
         FROM member_memberships mm
         LEFT JOIN member_payments mp
           ON mp.organization_id = mm.organization_id
          AND mp.member_membership_id = mm.id
          AND mp.status = 'confirmed'
        WHERE mm.organization_id = $1
          AND mm.start_date >= date_trunc('month', $2::date)::date`,
      [orgId, toDate],
    );
    const valueReport = {
      renewalsRecoveredThisMonth: Number(vrRes.rows[0]?.cnt ?? '0'),
      recoveredRevenueCentavos: Number(vrRes.rows[0]?.rev ?? '0'),
    };

    const out: BusinessAnalyticsDto = {
      period: query.period,
      fromDate,
      toDate,
      currencyCode,
      members: {
        totalRegistered,
        newInPeriod,
        active: activeMembers,
        expired: expiredMembers,
        inactive: inactiveMembers,
        renewalsInPeriod,
        retentionPct,
      },
      attendance: {
        uniqueVisitors,
        totalSessions,
        avgDailyVisitors: Math.round((totalSessions / days) * 10) / 10,
        peakDayOfWeek: peakDayRes.rows[0] ? (DAY_NAMES[peakDayRes.rows[0].dow] ?? null) : null,
        peakHour: peakHourRes.rows[0] ? peakHourRes.rows[0].hr : null,
        consistencyPct: Math.min(100, Math.round((activeDays / days) * 1000) / 10),
        byBranch: brListRes.rows.map((br) => ({
          branchId: br.id,
          branchName: br.name,
          uniqueVisitors: Number(attBrMap.get(br.id)?.unique_visitors ?? '0'),
          totalSessions: Number(attBrMap.get(br.id)?.total_sessions ?? '0'),
        })),
      },
      finance: {
        ...finSummary,
        outstandingPendingCentavos: Number(pendingRes.rows[0]?.total ?? '0'),
        outstandingPendingCount: Number(pendingRes.rows[0]?.cnt ?? '0'),
        revenuePerActiveMemberCentavos:
          activeMembers > 0 ? Math.round(finSummary.netRevenueCentavos / activeMembers) : 0,
        byBranch: finByBranch,
      },
      packagePopularity: pkgRes.rows.map((r) => ({
        planId: r.plan_id,
        planName: r.plan_name,
        durationType: r.duration_type,
        activeCount: Number(r.active_count),
        totalAssigned: Number(r.total_assigned),
      })),
      alerts,
      insightsLevel,
      valueReport,
    };
    return out;
  });

  return c.json({ data: analytics }, 200);
});

function csvSafeCell(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

analyticsRoutes.get('/export', requireRoles('owner', 'branch_manager'), rateLimit('read', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = analyticsQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);
  const tz = auth.defaultTimezone ?? 'Asia/Manila';
  const currencyCode = auth.currencyCode ?? 'PHP';
  const toDate = getLocalDateInTimezone(new Date(), tz);
  const { fromDate } = periodStartDate(toDate, query.period);

  const csv = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    if (sub.overrideEntitlements.csv_export === false) {
      throw new AppError(403, 'FEATURE_NOT_ENTITLED', 'CSV export is disabled by your organization policy.');
    }
    const brRes = await tx.query<{ id: string; name: string }>(
      auth.allBranches
        ? `SELECT id, name FROM branches WHERE organization_id = $1 ORDER BY is_main DESC, name ASC`
        : `SELECT id, name FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY is_main DESC, name ASC`,
      auth.allBranches ? [orgId] : [orgId, auth.allowedBranchIds],
    );

    const lines = [
      ['Period', 'From', 'To', 'Branch', 'Unique Visitors', 'Total Sessions', 'Gross Revenue (PHP)', 'Refunds (PHP)', 'Net Revenue (PHP)', 'Operating Expenses (PHP)', 'Operating Profit (PHP)']
        .map(csvSafeCell)
        .join(','),
    ];

    for (const br of brRes.rows) {
      if (query.branchId && br.id !== query.branchId) continue;
      const att = await tx.query<{ u: string; s: string }>(
        `SELECT count(DISTINCT member_id)::text AS u, count(*)::text AS s
           FROM attendance_sessions
          WHERE organization_id = $1 AND branch_id = $2
            AND sync_status = 'accepted' AND status <> 'cancelled' AND is_test_record = false
            AND (check_in_at AT TIME ZONE $5)::date BETWEEN $3::date AND $4::date`,
        [orgId, br.id, fromDate, toDate, tz],
      );
      const fin = await calculateFinanceSummary(tx, orgId, {
        currencyCode,
        tz,
        branchId: br.id,
        fromDate,
        toDate,
      });
      lines.push(
        [
          query.period,
          fromDate,
          toDate,
          br.name,
          att.rows[0]?.u ?? '0',
          att.rows[0]?.s ?? '0',
          (fin.grossRevenueCentavos / 100).toFixed(2),
          (fin.refundsCentavos / 100).toFixed(2),
          (fin.netRevenueCentavos / 100).toFixed(2),
          (fin.operatingExpensesCentavos / 100).toFixed(2),
          (fin.operatingProfitCentavos / 100).toFixed(2),
        ]
          .map(csvSafeCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  });

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gympulse-insights-${query.period}-${toDate}.csv"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// Learning Center (tenant read from CMS table)
helpRoutes.get('/guides', rateLimit('read', 180), async (c) => {
  const db = c.get('db');
  const kind = c.req.query('kind');
  const moduleKey = c.req.query('moduleKey');

  const guides = await db.withPlatformTx(async (tx) => {
    const params: unknown[] = [];
    const clauses: string[] = ['is_published = true'];
    if (kind) {
      params.push(kind);
      clauses.push(`kind = $${params.length}`);
    }
    if (moduleKey) {
      params.push(moduleKey);
      clauses.push(`module_key = $${params.length}`);
    }
    const res = await tx.query<{
      id: string;
      slug: string;
      kind: HelpGuideDto['kind'];
      module_key: string;
      title: string;
      summary: string;
      steps_json: string[] | null;
      video_placeholder_label: string | null;
      sort_order: number;
      is_published: boolean;
      app_version: string;
    }>(
      `SELECT id, slug, kind, module_key, title, summary, steps_json,
              video_placeholder_label, sort_order, is_published, app_version
         FROM learning_guides
        WHERE ${clauses.join(' AND ')}
        ORDER BY sort_order ASC, title ASC`,
      params,
    );
    return res.rows.map(
      (r): HelpGuideDto => ({
        id: r.id,
        slug: r.slug,
        kind: r.kind,
        moduleKey: r.module_key,
        title: r.title,
        summary: r.summary,
        steps: Array.isArray(r.steps_json) ? r.steps_json : [],
        videoPlaceholderLabel: r.video_placeholder_label,
        sortOrder: r.sort_order,
        isPublished: r.is_published,
        appVersion: r.app_version,
      }),
    );
  });

  return c.json({ data: guides }, 200);
});

// Super Admin Learning Center CMS (/api/v1/admin/learning-guides)
adminLearningRoutes.get('/', rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const guides = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const res = await tx.query<{
      id: string;
      slug: string;
      kind: HelpGuideDto['kind'];
      module_key: string;
      title: string;
      summary: string;
      steps_json: string[] | null;
      video_placeholder_label: string | null;
      sort_order: number;
      is_published: boolean;
      app_version: string;
    }>(
      `SELECT id, slug, kind, module_key, title, summary, steps_json,
              video_placeholder_label, sort_order, is_published, app_version
         FROM learning_guides
        ORDER BY sort_order ASC, title ASC`,
    );
    return res.rows.map(
      (r): HelpGuideDto => ({
        id: r.id,
        slug: r.slug,
        kind: r.kind,
        moduleKey: r.module_key,
        title: r.title,
        summary: r.summary,
        steps: Array.isArray(r.steps_json) ? r.steps_json : [],
        videoPlaceholderLabel: r.video_placeholder_label,
        sortOrder: r.sort_order,
        isPublished: r.is_published,
        appVersion: r.app_version,
      }),
    );
  });
  return c.json({ data: guides }, 200);
});

adminLearningRoutes.post('/', requireCsrf, rateLimit('auth', 30), async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const requestId = c.get('requestId');
  const input = upsertGuideSchema.parse(await c.req.json());

  const guide = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
    const res = await tx.query<{
      id: string;
      slug: string;
      kind: HelpGuideDto['kind'];
      module_key: string;
      title: string;
      summary: string;
      steps_json: string[];
      video_placeholder_label: string | null;
      sort_order: number;
      is_published: boolean;
      app_version: string;
    }>(
      `INSERT INTO learning_guides (
         slug, kind, module_key, title, summary, steps_json,
         video_placeholder_label, sort_order, is_published, created_by, updated_by, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $10, now())
       ON CONFLICT (slug) DO UPDATE SET
         kind = EXCLUDED.kind,
         module_key = EXCLUDED.module_key,
         title = EXCLUDED.title,
         summary = EXCLUDED.summary,
         steps_json = EXCLUDED.steps_json,
         video_placeholder_label = EXCLUDED.video_placeholder_label,
         sort_order = EXCLUDED.sort_order,
         is_published = EXCLUDED.is_published,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING id, slug, kind, module_key, title, summary, steps_json,
                 video_placeholder_label, sort_order, is_published, app_version`,
      [
        input.slug,
        input.kind,
        input.moduleKey,
        input.title,
        input.summary,
        JSON.stringify(input.steps),
        input.videoPlaceholderLabel ?? null,
        input.sortOrder,
        input.isPublished,
        auth.userId,
      ],
    );
    const r = res.rows[0]!;
    await writeAuditEvent(tx, {
      organizationId: null,
      isPlatformEvent: true,
      actorUserId: auth.userId,
      actorRole: 'super_admin',
      action: 'super_admin.learning_guide_upserted',
      entityType: 'learning_guide',
      entityId: r.id,
      afterJson: { slug: r.slug, kind: r.kind, isPublished: r.is_published },
      requestId,
    });
    return {
      id: r.id,
      slug: r.slug,
      kind: r.kind,
      moduleKey: r.module_key,
      title: r.title,
      summary: r.summary,
      steps: r.steps_json ?? [],
      videoPlaceholderLabel: r.video_placeholder_label,
      sortOrder: r.sort_order,
      isPublished: r.is_published,
      appVersion: r.app_version,
    } satisfies HelpGuideDto;
  });

  return c.json({ data: guide }, 200);
});
