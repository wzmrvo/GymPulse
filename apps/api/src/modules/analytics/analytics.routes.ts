import {
  addCalendarDays,
  dashboardQuerySchema,
  getLocalDateInTimezone,
  type DashboardSummaryDto,
  type HelpGuideDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { requireAuth } from '../../middleware/auth.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { getTodayAttendanceMetrics } from '../attendance/index.js';
import { getTodayFinanceMetrics } from '../finance/index.js';
import { getMemberCountsForDashboard } from '../members/index.js';
import { getMembershipStatsForDashboard } from '../memberships/index.js';

export const dashboardRoutes = new Hono<AppEnv>();
export const helpRoutes = new Hono<AppEnv>();

dashboardRoutes.use('*', requireAuth, rejectClientTenantOverride);
helpRoutes.use('*', requireAuth);

const HELP_GUIDES: HelpGuideDto[] = [
  {
    id: 'guide-onboarding',
    kind: 'tutorial',
    title: 'Getting Started: First Gym Setup',
    summary: 'Complete these 8 core steps so your front desk can run daily operations smoothly.',
    steps: [
      'Complete your Gym Profile (contact info, timezone, walk-in rate).',
      'Configure your branding and branch operating hours.',
      'Create membership plans (daily, weekly, monthly, quarterly, annual, or custom).',
      'Confirm accepted manual payment methods (cash, GCash, bank transfer).',
      'Register your first member (records stable Gym ID like GYM-000001).',
      'Issue a Digital Gym ID with random QR token and print or download it.',
      'Run your first explicit QR or manual Gym ID check-in and check-out.',
      'Review your Owner Dashboard (unique visitors vs total sessions & daily net revenue).',
    ],
    appVersion: 'v0.1-mvp',
  },
  {
    id: 'guide-offline',
    kind: 'tutorial',
    title: 'Using Offline Check-In Safely',
    summary: 'Keep the front desk moving when Wi-Fi drops without risking duplicate scans.',
    steps: [
      'If connectivity drops, switch to (or rely on) Offline Mode on the Attendance screen.',
      'Every queued scan gets a unique idempotency key and device timestamp.',
      'Once online, tap Sync Now — double syncing never creates duplicates.',
      'Review any Needs Review or Rejected scans in the Manager Queue.',
    ],
    appVersion: 'v0.1-mvp',
  },
  {
    id: 'rec-sms-consent',
    kind: 'recommendation',
    title: 'Collect SMS Consent at Registration',
    summary: 'Record member permission before enabling automated expiry reminders. Frozen and opted-out members are always skipped automatically.',
    appVersion: 'v0.1-mvp',
  },
  {
    id: 'alert-receipt-label',
    kind: 'operational_alert',
    title: 'Receipts Are Internal Payment Records',
    summary: 'Product-generated PDFs/print views are labeled "Payment Record / Acknowledgement (Not an Official Receipt)" until Philippine BIR compliance review (T1) is complete.',
    appVersion: 'v0.1-mvp',
  },
];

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

helpRoutes.get('/guides', rateLimit('read', 180), (c) => {
  return c.json({ data: HELP_GUIDES }, 200);
});
