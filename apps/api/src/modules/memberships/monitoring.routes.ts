import {
  DEFAULT_SMS_TEMPLATES,
  addCalendarDays,
  canTransitionLifecycle,
  computeExtendedEndDate,
  estimateSmsSegments,
  evaluateSmsEligibility,
  formatCentavos,
  getLocalDateInTimezone,
  maskPhone,
  normalizePhoneNumber,
  renderSmsTemplate,
  validateTemplateVariables,
  type ExtendedDurationType,
  type MembershipLifecycleState,
  type PaymentArrangement,
  type SmsNotificationCategory,
  type SubscriptionTemplateEvent,
  type TemplateVariableName,
} from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { isWithinQuietHoursManila } from '../../providers/sms.js';
import { writeAuditEvent } from '../administration/index.js';
import {
  debitSmsCreditsAtomic,
  getSmsCreditBalance,
  refundSmsCreditsAtomic,
} from '../subscriptions/index.js';

export const subscriptionMonitoringRoutes = new Hono<AppEnv>();

subscriptionMonitoringRoutes.use('*', requireAuth, rejectClientTenantOverride);

const LIFECYCLE_ENUM = z.enum([
  'pending_activation',
  'active',
  'expiring_soon',
  'expired',
  'renewal_pending',
  'frozen',
  'suspended',
  'cancelled',
]);

const ARRANGEMENT_ENUM = z.enum([
  'prepaid',
  'recurring',
  'installment',
  'partial',
  'custom_agreement',
]);

const TEMPLATE_EVENT_ENUM = z.enum([
  'welcome',
  'membership_activation',
  'expiration_reminder',
  'expiration_notification',
  'renewal_confirmation',
  'payment_confirmation',
  'installment_reminder',
  'overdue_payment_reminder',
  'payment_failure',
  'freeze_confirmation',
  'reactivation_confirmation',
  'cancellation_confirmation',
]);

const renewSchema = z.object({
  previousMembershipId: z.string().uuid(),
  planId: z.string().uuid().optional(),
  paymentArrangement: ARRANGEMENT_ENUM.default('prepaid'),
  discountCentavos: z.number().int().min(0).max(10_000_000).default(0),
  startMode: z.enum(['early_extend', 'today', 'custom']).default('early_extend'),
  customStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  agreementNotes: z.string().max(400).optional(),
  createPaymentRecord: z.boolean().optional().default(true),
  paymentMethod: z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual']).optional().default('cash'),
  externalReference: z.string().trim().max(120).optional().nullable(),
  confirmPaymentNow: z.boolean().optional().default(false),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const transitionSchema = z.object({
  action: z.enum([
    'activate',
    'upgrade',
    'downgrade',
    'extend',
    'suspend',
    'reactivate',
    'cancel',
    'adjust_expiry',
    'mark_renewal_pending',
  ]),
  newPlanId: z.string().uuid().optional(),
  extendDays: z.number().int().min(1).max(365).optional(),
  newEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(3).max(400),
});

const smsPrefsSchema = z.object({
  phoneRaw: z.string().max(40).optional().nullable(),
  transactionalSmsEnabled: z.boolean().optional(),
  smsConsent: z.boolean().optional(),
  marketingSmsConsent: z.boolean().optional(),
  consentSource: z.string().max(80).optional(),
  optOut: z.boolean().optional(),
});

const automationSettingsSchema = z.object({
  automationEnabled: z.boolean(),
  expiryReminderDays: z.array(z.number().int().min(0).max(90)).min(1).max(8),
  paymentReminderEnabled: z.boolean(),
  installmentReminderEnabled: z.boolean(),
  renewalConfirmationEnabled: z.boolean(),
  expirationNoticeEnabled: z.boolean(),
  welcomeEnabled: z.boolean(),
  freezeNoticeEnabled: z.boolean(),
  reactivationNoticeEnabled: z.boolean(),
  cancelNoticeEnabled: z.boolean(),
  quietHoursStart: z.number().int().min(0).max(23),
  quietHoursEnd: z.number().int().min(0).max(23),
  creditsPerSegment: z.number().int().min(1).max(10),
  defaultChannels: z.array(z.enum(['sms', 'in_app', 'email'])).min(1).max(3),
});

const saveTemplateSchema = z.object({
  category: z.enum(['transactional', 'marketing']).default('transactional'),
  bodyTemplate: z.string().trim().min(10).max(640),
  enabled: z.boolean().default(true),
});

const previewTemplateSchema = z.object({
  bodyTemplate: z.string().min(1).max(640),
  sampleVars: z.record(z.string()).optional(),
});

async function getOrgAutomation(tx: DbQueryClient, orgId: string) {
  const res = await tx.query<{
    automation_enabled: boolean;
    expiry_reminder_days_json: number[];
    payment_reminder_enabled: boolean;
    installment_reminder_enabled: boolean;
    renewal_confirmation_enabled: boolean;
    expiration_notice_enabled: boolean;
    welcome_enabled: boolean;
    freeze_notice_enabled: boolean;
    reactivation_notice_enabled: boolean;
    cancel_notice_enabled: boolean;
    quiet_hours_start: number;
    quiet_hours_end: number;
    credits_per_segment: number;
    default_channels_json: string[];
    timezone: string;
  }>(`SELECT * FROM sms_automation_settings WHERE organization_id = $1 LIMIT 1`, [orgId]);
  const r = res.rows[0];
  return {
    automationEnabled: r?.automation_enabled ?? true,
    expiryReminderDays: Array.isArray(r?.expiry_reminder_days_json) ? r.expiry_reminder_days_json : [7, 3, 1, 0],
    paymentReminderEnabled: r?.payment_reminder_enabled ?? true,
    installmentReminderEnabled: r?.installment_reminder_enabled ?? true,
    renewalConfirmationEnabled: r?.renewal_confirmation_enabled ?? true,
    expirationNoticeEnabled: r?.expiration_notice_enabled ?? true,
    welcomeEnabled: r?.welcome_enabled ?? true,
    freezeNoticeEnabled: r?.freeze_notice_enabled ?? true,
    reactivationNoticeEnabled: r?.reactivation_notice_enabled ?? true,
    cancelNoticeEnabled: r?.cancel_notice_enabled ?? true,
    quietHoursStart: r?.quiet_hours_start ?? 21,
    quietHoursEnd: r?.quiet_hours_end ?? 7,
    creditsPerSegment: r?.credits_per_segment ?? 1,
    defaultChannels: Array.isArray(r?.default_channels_json) ? r.default_channels_json : ['sms', 'in_app'],
    timezone: r?.timezone ?? 'Asia/Manila',
  };
}

async function scheduleExpiryRemindersForMembership(
  tx: DbQueryClient,
  args: {
    orgId: string;
    branchId: string;
    memberId: string;
    memberMembershipId: string;
    endDate: string;
    reminderDays: number[];
    creditsPerSegment: number;
    generationTag?: string;
  },
): Promise<number> {
  let inserted = 0;
  for (const offset of args.reminderDays) {
    const scheduledFor = addCalendarDays(args.endDate, -offset);
    const evType = offset === 0 ? 'expiration_notification' : 'expiration_reminder';
    const idemKey = `exp:${args.memberMembershipId}:${args.generationTag ?? args.endDate}:${offset}`;
    const r = await tx.query(
      `INSERT INTO scheduled_membership_reminders (
         organization_id, branch_id, member_id, member_membership_id,
         event_type, category, offset_days, scheduled_for_date, idempotency_key,
         status, credit_cost
       ) VALUES ($1, $2, $3, $4, $5, 'transactional', $6, $7::date, $8, 'pending', $9)
       ON CONFLICT (organization_id, idempotency_key) DO NOTHING`,
      [
        args.orgId,
        args.branchId,
        args.memberId,
        args.memberMembershipId,
        evType,
        offset,
        scheduledFor,
        idemKey,
        args.creditsPerSegment,
      ],
    );
    inserted += r.rowCount ?? 0;
  }
  return inserted;
}

// ── 1. OWNER SUBSCRIPTION MONITORING DASHBOARD ──
subscriptionMonitoringRoutes.get(
  '/dashboard',
  requireRoles('owner', 'branch_manager', 'staff'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

    const branchId = c.req.query('branchId');
    const planId = c.req.query('planId');
    const stateFilter = c.req.query('lifecycleState');
    const expiryDaysParam = c.req.query('expiryWindowDays');
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    if (branchId) assertBranchScope(auth, branchId);
    const expiryWindowDays = expiryDaysParam ? Math.min(365, Math.max(1, Number(expiryDaysParam) || 7)) : 7;

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const params: unknown[] = [orgId];
      let scopeSql = '';
      if (branchId) {
        params.push(branchId);
        scopeSql = ` AND mm.branch_id = $${params.length}`;
      } else if (!auth.allBranches) {
        params.push(auth.allowedBranchIds);
        scopeSql = ` AND mm.branch_id = ANY($${params.length}::uuid[])`;
      }

      const mmRes = await tx.query<{
        id: string;
        member_id: string;
        gym_id: string;
        member_name: string;
        branch_id: string;
        branch_name: string;
        plan_id: string;
        plan_name: string;
        duration_type: string;
        price_centavos: string;
        price_snapshot_centavos: string | null;
        discount_centavos: string;
        start_date: string;
        current_end_date: string;
        lifecycle_state: MembershipLifecycleState;
        payment_arrangement: PaymentArrangement;
        next_billing_date: string | null;
        status: string;
        phone_e164: string | null;
        sms_consent: boolean;
        sms_opted_out_at: Date | null;
      }>(
        `SELECT mm.id, mm.member_id, m.gym_id, m.full_name AS member_name,
                mm.branch_id, b.name AS branch_name, mm.plan_id, p.name AS plan_name,
                p.duration_type::text, p.price_centavos::text,
                mm.price_snapshot_centavos::text, mm.discount_centavos::text,
                mm.start_date::text, mm.current_end_date::text,
                mm.lifecycle_state, mm.payment_arrangement, mm.next_billing_date::text,
                mm.status::text, m.phone_e164, m.sms_consent, m.sms_opted_out_at
           FROM member_memberships mm
           JOIN members m ON m.organization_id = mm.organization_id AND m.id = mm.member_id
           JOIN branches b ON b.organization_id = mm.organization_id AND b.id = mm.branch_id
           JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
          WHERE mm.organization_id = $1 AND m.deleted_at IS NULL ${scopeSql}
          ORDER BY mm.current_end_date ASC
          LIMIT 300`,
        params,
      );

      const cutoffIso = addCalendarDays(todayManila, expiryWindowDays);
      const counts = {
        active: 0,
        expiringSoon: 0,
        expired: 0,
        renewalPending: 0,
        frozen: 0,
        suspended: 0,
        cancelled: 0,
        pendingActivation: 0,
      };
      let pendingRenewalEstimateCentavos = 0;
      let mrrCentavos = 0;
      let annualSalesCentavos = 0;

      const items = [];
      for (const r of mmRes.rows) {
        const endDate = String(r.current_end_date).slice(0, 10);
        const effPrice = Math.max(
          0,
          Number(r.price_snapshot_centavos ?? r.price_centavos) - Number(r.discount_centavos),
        );
        let effectiveState: MembershipLifecycleState = r.lifecycle_state;
        if (effectiveState === 'active' || effectiveState === 'expiring_soon') {
          if (endDate < todayManila) effectiveState = 'expired';
          else if (endDate <= cutoffIso) effectiveState = 'expiring_soon';
          else effectiveState = 'active';
        }
        if (effectiveState === 'active') counts.active += 1;
        else if (effectiveState === 'expiring_soon') {
          counts.expiringSoon += 1;
          pendingRenewalEstimateCentavos += effPrice;
        } else if (effectiveState === 'expired') {
          counts.expired += 1;
          pendingRenewalEstimateCentavos += effPrice;
        } else if (effectiveState === 'renewal_pending') {
          counts.renewalPending += 1;
          pendingRenewalEstimateCentavos += effPrice;
        } else if (effectiveState === 'frozen') counts.frozen += 1;
        else if (effectiveState === 'suspended') counts.suspended += 1;
        else if (effectiveState === 'cancelled') counts.cancelled += 1;
        else if (effectiveState === 'pending_activation') counts.pendingActivation += 1;

        if (effectiveState === 'active' || effectiveState === 'expiring_soon') {
          if (r.duration_type === 'monthly') mrrCentavos += effPrice;
          else if (r.duration_type === 'annual') {
            mrrCentavos += Math.round(effPrice / 12);
            annualSalesCentavos += effPrice;
          } else if (r.duration_type === 'quarterly') mrrCentavos += Math.round(effPrice / 3);
          else if (r.duration_type === 'semiannual') mrrCentavos += Math.round(effPrice / 6);
        }

        if (planId && r.plan_id !== planId) continue;
        if (stateFilter && effectiveState !== stateFilter) continue;
        if (q && !r.member_name.toLowerCase().includes(q) && !r.gym_id.toLowerCase().includes(q)) continue;

        items.push({
          membershipId: r.id,
          memberId: r.member_id,
          gymId: r.gym_id,
          memberName: r.member_name,
          branchId: r.branch_id,
          branchName: r.branch_name,
          planId: r.plan_id,
          planName: r.plan_name,
          durationType: r.duration_type,
          effectivePriceCentavos: effPrice,
          startDate: String(r.start_date).slice(0, 10),
          endDate,
          lifecycleState: effectiveState,
          paymentArrangement: r.payment_arrangement,
          nextBillingDate: r.next_billing_date ? String(r.next_billing_date).slice(0, 10) : null,
          phoneMasked: maskPhone(r.phone_e164),
          smsEligible: Boolean(r.phone_e164 && r.sms_consent && !r.sms_opted_out_at),
        });
      }

      // Installment & collected revenue strictly separated!
      const finRes = await tx.query<{
        collected_centavos: string;
        refunds_centavos: string;
      }>(
        `SELECT
           COALESCE((SELECT sum(amount_centavos) FROM member_payments WHERE organization_id = $1 AND status = 'confirmed'), 0)::text AS collected_centavos,
           COALESCE((SELECT sum(amount_centavos) FROM member_refunds WHERE organization_id = $1), 0)::text AS refunds_centavos`,
        [orgId],
      );
      const instAgg = await tx.query<{
        upcoming_count: string;
        overdue_count: string;
        outstanding_centavos: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE due_date >= $2::date AND amount_paid_centavos < amount_due_centavos)::text AS upcoming_count,
           count(*) FILTER (WHERE due_date < $2::date AND amount_paid_centavos < amount_due_centavos)::text AS overdue_count,
           COALESCE(sum(GREATEST(0, amount_due_centavos - amount_paid_centavos)), 0)::text AS outstanding_centavos
         FROM installment_items WHERE organization_id = $1 AND status <> 'void'`,
        [orgId, todayManila],
      );

      const renCountRes = await tx.query<{ renewed: string }>(
        `SELECT count(*)::text AS renewed FROM member_memberships
          WHERE organization_id = $1 AND renewal_of_id IS NOT NULL`,
        [orgId],
      );
      const renewedTotal = Number(renCountRes.rows[0]?.renewed ?? '0');
      const churnBase = renewedTotal + counts.expired;
      const renewalRatePct = churnBase > 0 ? Math.round((renewedTotal / churnBase) * 1000) / 10 : 0;

      return {
        asOfDate: todayManila,
        expiryWindowDays,
        counts,
        finance: {
          revenueCollectedCentavos: Number(finRes.rows[0]?.collected_centavos ?? '0'),
          refundsCentavos: Number(finRes.rows[0]?.refunds_centavos ?? '0'),
          outstandingInstallmentsCentavos: Number(instAgg.rows[0]?.outstanding_centavos ?? '0'),
          upcomingInstallmentsCount: Number(instAgg.rows[0]?.upcoming_count ?? '0'),
          overdueInstallmentsCount: Number(instAgg.rows[0]?.overdue_count ?? '0'),
          pendingRenewalEstimateCentavos,
          mrrCentavos,
          annualSalesCentavos,
          renewalRatePct,
          note: 'Pending renewal estimates are projected opportunities only and are strictly excluded from collected revenue.',
        },
        items,
      };
    });

    return c.json({ data }, 200);
  },
);

// ── 2. RENEWAL (creates NEW membership period, preserves history, cancels old reminders) ──
subscriptionMonitoringRoutes.post(
  '/renew',
  requireRoles('owner', 'branch_manager', 'staff'),
  requireCsrf,
  rateLimit('write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    if (auth.role === 'staff' && !auth.capabilities.can_manage_membership) {
      throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_manage_membership capability');
    }
    const input = renewSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');
    const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const prevRes = await tx.query<{
        id: string;
        member_id: string;
        branch_id: string;
        plan_id: string;
        branch_access_scope: string;
        current_end_date: string;
        lifecycle_state: string;
      }>(
        `SELECT id, member_id, branch_id, plan_id, branch_access_scope::text, current_end_date::text, lifecycle_state
           FROM member_memberships
          WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
        [orgId, input.previousMembershipId],
      );
      const prev = prevRes.rows[0];
      if (!prev) throw new AppError(404, 'NOT_FOUND', 'Previous membership not found');
      assertBranchScope(auth, prev.branch_id);

      // Prevent duplicate renewal for the same previous membership period
      const dupRes = await tx.query<{ id: string }>(
        `SELECT id FROM member_memberships
          WHERE organization_id = $1 AND renewal_of_id = $2 LIMIT 1`,
        [orgId, prev.id],
      );
      if (dupRes.rows[0]) {
        return { id: dupRes.rows[0].id, replayed: true, cancelledOldReminders: 0 };
      }

      const targetPlanId = input.planId ?? prev.plan_id;
      const planRes = await tx.query<{
        id: string;
        name: string;
        duration_type: ExtendedDurationType;
        duration_days: number | null;
        price_centavos: string;
        currency_code: string;
        grace_days: number;
        branch_access_scope: string;
        renewal_eligible: boolean;
      }>(
        `SELECT id, name, duration_type::text, duration_days, price_centavos::text,
                currency_code, grace_days, branch_access_scope::text, renewal_eligible
           FROM membership_plans WHERE organization_id = $1 AND id = $2 LIMIT 1`,
        [orgId, targetPlanId],
      );
      const plan = planRes.rows[0];
      if (!plan) throw new AppError(404, 'NOT_FOUND', 'Plan not found');
      if (!plan.renewal_eligible) {
        throw new AppError(422, 'PLAN_NOT_RENEWABLE', 'This membership plan is not eligible for renewal');
      }

      const prevEnd = String(prev.current_end_date).slice(0, 10);
      const isEarly = input.startMode === 'early_extend' && prevEnd >= todayManila;
      const startDate =
        input.startMode === 'custom' && input.customStartDate
          ? input.customStartDate
          : isEarly
            ? addCalendarDays(prevEnd, 1)
            : todayManila;
      const endDate = computeExtendedEndDate(startDate, plan.duration_type, plan.duration_days);
      const graceEnd = addCalendarDays(endDate, plan.grace_days);
      const priceSnapshot = Number(plan.price_centavos);
      const payableCentavos = Math.max(0, priceSnapshot - input.discountCentavos);
      const shouldCreatePayment = input.createPaymentRecord !== false && payableCentavos > 0;
      const confirmNow = shouldCreatePayment && Boolean(input.confirmPaymentNow);
      const initialLifecycle = shouldCreatePayment && !confirmNow ? 'renewal_pending' : 'active';

      // Create brand-new membership row (NEVER overwrites previous period!)
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO member_memberships (
           organization_id, branch_id, member_id, plan_id, branch_access_scope,
           start_date, original_end_date, current_end_date, grace_end_date,
           status, lifecycle_state, payment_arrangement, price_snapshot_centavos,
           discount_centavos, renewal_of_id, previous_plan_id, agreement_notes,
           agreement_staff_id, assigned_by
         ) VALUES (
           $1, $2, $3, $4, $5::branch_access_scope_enum,
           $6::date, $7::date, $7::date, $8::date,
           'active', $9, $10, $11,
           $12, $13, $14, $15,
           $16, $16
         ) RETURNING id`,
        [
          orgId,
          prev.branch_id,
          prev.member_id,
          plan.id,
          plan.branch_access_scope,
          startDate,
          endDate,
          graceEnd,
          initialLifecycle,
          input.paymentArrangement,
          priceSnapshot,
          input.discountCentavos,
          prev.id,
          prev.plan_id,
          input.agreementNotes ?? null,
          auth.userId,
        ],
      );
      const newMmId = ins.rows[0]!.id;

      // Interconnect renewal with Payments & Finance (pending until confirmed or webhook-verified!)
      let paymentId: string | null = null;
      let paymentStatus: 'pending' | 'confirmed' | null = null;
      if (shouldCreatePayment) {
        const providerName =
          input.paymentMethod === 'gcash'
            ? 'gcash_manual'
            : input.paymentMethod === 'bank_transfer'
              ? 'bank_manual'
              : 'manual';
        let receiptNumber: string | null = null;
        if (confirmNow) {
          const seqRes = await tx.query<{ seq: string }>(
            `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
              WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
            [orgId],
          );
          receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;
        }
        const payRes = await tx.query<{ id: string }>(
          `INSERT INTO member_payments (
             organization_id, branch_id, member_id, member_membership_id, purpose,
             payment_method, external_reference, amount_centavos, currency_code,
             status, receipt_number, idempotency_key, notes,
             recorded_by_user_id, confirmed_by_user_id, paid_at,
             provider_name, provider_fee_centavos, net_settlement_centavos
           ) VALUES (
             $1, $2, $3, $4, 'membership',
             $5, $6, $7, $8,
             $9, $10, $11, $12,
             $13, $14, $15,
             $16, 0, $7
           ) RETURNING id`,
          [
            orgId,
            prev.branch_id,
            prev.member_id,
            newMmId,
            input.paymentMethod,
            input.externalReference ?? null,
            payableCentavos,
            plan.currency_code.trim(),
            confirmNow ? 'confirmed' : 'pending',
            receiptNumber,
            `mm_renew_pay:${newMmId}`,
            `Renewal for ${plan.name}`,
            auth.userId,
            confirmNow ? auth.userId : null,
            confirmNow ? new Date() : null,
            providerName,
          ],
        );
        paymentId = payRes.rows[0]!.id;
        paymentStatus = confirmNow ? 'confirmed' : 'pending';
      }

      // Cancel ALL pending reminders belonging to the previous membership period!
      const cancelRem = await tx.query(
        `UPDATE scheduled_membership_reminders
            SET status = 'cancelled_renewed', reason_code = 'membership_renewed', updated_at = now()
          WHERE organization_id = $1 AND member_membership_id = $2
            AND status IN ('pending', 'queued_quiet_hours', 'blocked_credits')`,
        [orgId, prev.id],
      );

      // Append-only lifecycle event history
      await tx.query(
        `INSERT INTO membership_lifecycle_events (
           organization_id, branch_id, member_id, member_membership_id,
           event_type, from_state, to_state, previous_plan_id, new_plan_id,
           previous_end_date, new_end_date, price_centavos, discount_centavos,
           payment_arrangement, reason, actor_user_id
         ) VALUES (
           $1, $2, $3, $4, $5, $6, 'active', $7, $8,
           $9::date, $10::date, $11, $12, $13, $14, $15
         )`,
        [
          orgId,
          prev.branch_id,
          prev.member_id,
          newMmId,
          isEarly ? 'renewed_early' : 'renewed',
          prev.lifecycle_state,
          prev.plan_id,
          plan.id,
          prevEnd,
          endDate,
          priceSnapshot,
          input.discountCentavos,
          input.paymentArrangement,
          input.agreementNotes ?? (isEarly ? 'Early renewal' : 'Normal renewal'),
          auth.userId,
        ],
      );

      const settings = await getOrgAutomation(tx, orgId);
      let scheduledReminders = 0;
      if (settings.automationEnabled) {
        scheduledReminders = await scheduleExpiryRemindersForMembership(tx, {
          orgId,
          branchId: prev.branch_id,
          memberId: prev.member_id,
          memberMembershipId: newMmId,
          endDate,
          reminderDays: settings.expiryReminderDays,
          creditsPerSegment: settings.creditsPerSegment,
        });
      }

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: prev.branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: isEarly ? 'membership.renewed_early' : 'membership.renewed',
        entityType: 'member_membership',
        entityId: newMmId,
        afterJson: {
          renewalOf: prev.id,
          startDate,
          endDate,
          priceSnapshot,
          discountCentavos: input.discountCentavos,
          paymentArrangement: input.paymentArrangement,
          cancelledOldReminders: cancelRem.rowCount ?? 0,
        },
        requestId,
      });

      return {
        id: newMmId,
        replayed: false,
        startDate,
        endDate,
        isEarly,
        cancelledOldReminders: cancelRem.rowCount ?? 0,
        scheduledReminders,
        paymentId,
        paymentStatus,
      };
    });

    return c.json({ data }, data.replayed ? 200 : 201);
  },
);

// ── 3. LIFECYCLE TRANSITIONS (upgrade, downgrade, extend, suspend, reactivate, cancel, adjust_expiry) ──
subscriptionMonitoringRoutes.post(
  '/memberships/:id/transition',
  requireRoles('owner', 'branch_manager'),
  requireCsrf,
  rateLimit('write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const mmId = c.req.param('id');
    const input = transitionSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mmRes = await tx.query<{
        id: string;
        member_id: string;
        branch_id: string;
        plan_id: string;
        current_end_date: string;
        grace_end_date: string;
        lifecycle_state: MembershipLifecycleState;
        payment_arrangement: string;
      }>(
        `SELECT id, member_id, branch_id, plan_id, current_end_date::text, grace_end_date::text,
                lifecycle_state, payment_arrangement
           FROM member_memberships WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
        [orgId, mmId],
      );
      const mm = mmRes.rows[0];
      if (!mm) throw new AppError(404, 'NOT_FOUND', 'Membership not found');
      assertBranchScope(auth, mm.branch_id);

      const oldEnd = String(mm.current_end_date).slice(0, 10);
      let toState: MembershipLifecycleState = mm.lifecycle_state;
      let nextPlanId = mm.plan_id;
      let nextEnd = oldEnd;
      let legacyStatus: string | null = null;
      let eventType = 'extended';

      if (input.action === 'activate' || input.action === 'reactivate') {
        toState = 'active';
        legacyStatus = 'active';
        eventType = input.action === 'activate' ? 'activated' : 'reactivated';
      } else if (input.action === 'suspend') {
        toState = 'suspended';
        legacyStatus = 'frozen';
        eventType = 'suspended';
      } else if (input.action === 'cancel') {
        toState = 'cancelled';
        legacyStatus = 'cancelled';
        eventType = 'cancelled';
      } else if (input.action === 'mark_renewal_pending') {
        toState = 'renewal_pending';
        eventType = 'expiry_adjusted';
      } else if (input.action === 'extend') {
        nextEnd = addCalendarDays(oldEnd, input.extendDays ?? 7);
        eventType = 'extended';
      } else if (input.action === 'adjust_expiry') {
        if (!input.newEndDate) throw new AppError(400, 'END_DATE_REQUIRED', 'newEndDate is required');
        nextEnd = input.newEndDate;
        eventType = 'expiry_adjusted';
      } else if (input.action === 'upgrade' || input.action === 'downgrade') {
        if (!input.newPlanId) throw new AppError(400, 'PLAN_REQUIRED', 'newPlanId is required');
        nextPlanId = input.newPlanId;
        eventType = input.action === 'upgrade' ? 'upgraded' : 'downgraded';
      }

      if (!canTransitionLifecycle(mm.lifecycle_state, toState)) {
        throw new AppError(
          409,
          'INVALID_LIFECYCLE_TRANSITION',
          `Cannot transition membership from '${mm.lifecycle_state}' to '${toState}'`,
        );
      }

      await tx.query(
        `UPDATE member_memberships
            SET lifecycle_state = $3,
                plan_id = $4,
                previous_plan_id = CASE WHEN $4 <> plan_id THEN plan_id ELSE previous_plan_id END,
                current_end_date = $5::date,
                status = COALESCE($6::membership_status_enum, status),
                cancellation_reason = CASE WHEN $3 = 'cancelled' THEN $7 ELSE cancellation_reason END,
                cancelled_at = CASE WHEN $3 = 'cancelled' THEN now() ELSE cancelled_at END,
                cancelled_by_user_id = CASE WHEN $3 = 'cancelled' THEN $8 ELSE cancelled_by_user_id END,
                updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [orgId, mmId, toState, nextPlanId, nextEnd, legacyStatus, input.reason, auth.userId],
      );

      // Cancel pending reminders on cancel/suspend; reschedule when end date changes!
      let rescheduledReminders = 0;
      if (toState === 'cancelled' || toState === 'suspended') {
        await tx.query(
          `UPDATE scheduled_membership_reminders
              SET status = 'cancelled_ineligible', reason_code = $3, updated_at = now()
            WHERE organization_id = $1 AND member_membership_id = $2
              AND status IN ('pending', 'queued_quiet_hours', 'blocked_credits')`,
          [orgId, mmId, `membership_${toState}`],
        );
      } else if (nextEnd !== oldEnd) {
        await tx.query(
          `UPDATE scheduled_membership_reminders
              SET status = 'rescheduled', reason_code = 'expiry_date_changed', updated_at = now()
            WHERE organization_id = $1 AND member_membership_id = $2
              AND status IN ('pending', 'queued_quiet_hours')`,
          [orgId, mmId],
        );
        const settings = await getOrgAutomation(tx, orgId);
        if (settings.automationEnabled) {
          rescheduledReminders = await scheduleExpiryRemindersForMembership(tx, {
            orgId,
            branchId: mm.branch_id,
            memberId: mm.member_id,
            memberMembershipId: mmId,
            endDate: nextEnd,
            reminderDays: settings.expiryReminderDays,
            creditsPerSegment: settings.creditsPerSegment,
            generationTag: `${nextEnd}:${Date.now()}`,
          });
        }
      }

      await tx.query(
        `INSERT INTO membership_lifecycle_events (
           organization_id, branch_id, member_id, member_membership_id,
           event_type, from_state, to_state, previous_plan_id, new_plan_id,
           previous_end_date, new_end_date, payment_arrangement, reason, actor_user_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11::date, $12, $13, $14)`,
        [
          orgId,
          mm.branch_id,
          mm.member_id,
          mmId,
          eventType,
          mm.lifecycle_state,
          toState,
          mm.plan_id,
          nextPlanId,
          oldEnd,
          nextEnd,
          mm.payment_arrangement,
          input.reason,
          auth.userId,
        ],
      );

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: mm.branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: `membership.${input.action}`,
        entityType: 'member_membership',
        entityId: mmId,
        reason: input.reason,
        beforeJson: { lifecycleState: mm.lifecycle_state, planId: mm.plan_id, endDate: oldEnd },
        afterJson: { lifecycleState: toState, planId: nextPlanId, endDate: nextEnd },
        requestId,
      });

      return { id: mmId, fromState: mm.lifecycle_state, toState, oldEnd, newEnd: nextEnd, rescheduledReminders };
    });

    return c.json({ data }, 200);
  },
);

// ── 3b. DELETE MEMBERSHIP HISTORY ROW (owner-only, protects confirmed financial records per Stage A) ──
subscriptionMonitoringRoutes.delete(
  '/memberships/:id',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const mmId = c.req.param('id');
    const db = c.get('db');
    const requestId = c.get('requestId');

    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mmRes = await tx.query<{
        id: string;
        member_id: string;
        branch_id: string;
        plan_id: string;
        start_date: string;
        current_end_date: string;
        lifecycle_state: string;
      }>(
        `SELECT id, member_id, branch_id, plan_id, start_date::text, current_end_date::text, lifecycle_state
           FROM member_memberships WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
        [orgId, mmId],
      );
      const mm = mmRes.rows[0];
      if (!mm) throw new AppError(404, 'NOT_FOUND', 'Membership record not found');
      assertBranchScope(auth, mm.branch_id);

      // V5 Stage A financial integrity: NEVER allow deleting memberships tied to confirmed payments!
      const confirmedPayRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM member_payments
          WHERE organization_id = $1 AND member_membership_id = $2 AND status = 'confirmed'`,
        [orgId, mmId],
      );
      if (Number(confirmedPayRes.rows[0]?.cnt ?? '0') > 0) {
        throw new AppError(
          409,
          'CONFIRMED_PAYMENT_LINKED',
          'Cannot delete a membership linked to a confirmed payment. Financial records are protected; void/refund in Finance or cancel this membership instead.',
        );
      }

      // Preserve any unconfirmed member_payments & attendance records by unlinking FK (zero financial deletions!)
      await tx.query(
        `UPDATE member_payments SET member_membership_id = NULL
          WHERE organization_id = $1 AND member_membership_id = $2 AND status <> 'confirmed'`,
        [orgId, mmId],
      );
      await tx.query(
        `UPDATE attendance_sessions SET member_membership_id = NULL
          WHERE organization_id = $1 AND member_membership_id = $2`,
        [orgId, mmId],
      );
      await tx.query(
        `UPDATE installment_plans SET member_membership_id = NULL
          WHERE organization_id = $1 AND member_membership_id = $2`,
        [orgId, mmId],
      );
      await tx.query(
        `UPDATE member_memberships SET renewal_of_id = NULL
          WHERE organization_id = $1 AND renewal_of_id = $2`,
        [orgId, mmId],
      );

      // Remove non-financial child records & the membership row from PostgreSQL
      await tx.query(`DELETE FROM scheduled_membership_reminders WHERE organization_id = $1 AND member_membership_id = $2`, [orgId, mmId]);
      await tx.query(`DELETE FROM membership_lifecycle_events WHERE organization_id = $1 AND member_membership_id = $2`, [orgId, mmId]);
      await tx.query(`DELETE FROM membership_freezes WHERE organization_id = $1 AND member_membership_id = $2`, [orgId, mmId]);
      await tx.query(`DELETE FROM member_membership_branches WHERE organization_id = $1 AND member_membership_id = $2`, [orgId, mmId]);
      await tx.query(`DELETE FROM member_memberships WHERE organization_id = $1 AND id = $2`, [orgId, mmId]);

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: mm.branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'membership.deleted_history',
        entityType: 'member_membership',
        entityId: mmId,
        beforeJson: {
          memberId: mm.member_id,
          planId: mm.plan_id,
          startDate: String(mm.start_date).slice(0, 10),
          endDate: String(mm.current_end_date).slice(0, 10),
          lifecycleState: mm.lifecycle_state,
        },
        reason: 'Owner deleted membership history record for storage management',
        requestId,
      });

      return { deleted: true, id: mmId };
    });

    return c.json({ data: result }, 200);
  },
);

// ── 4. MEMBER PROFILE SUBSCRIPTION SUMMARY + SMS PREFS ──
subscriptionMonitoringRoutes.get(
  '/members/:memberId/summary',
  requireRoles('owner', 'branch_manager', 'staff'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const memberId = c.req.param('memberId');
    const db = c.get('db');

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mRes = await tx.query<{
        id: string;
        home_branch_id: string;
        gym_id: string;
        phone_e164: string | null;
        phone_normalized: string | null;
        phone_verified_at: Date | null;
        sms_consent: boolean;
        transactional_sms_enabled: boolean;
        marketing_sms_consent: boolean;
        sms_opted_out_at: Date | null;
        last_sms_activity_at: Date | null;
      }>(
        `SELECT id, home_branch_id, gym_id, phone_e164, phone_normalized, phone_verified_at,
                sms_consent, transactional_sms_enabled, marketing_sms_consent,
                sms_opted_out_at, last_sms_activity_at
           FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
        [orgId, memberId],
      );
      const member = mRes.rows[0];
      if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
      assertBranchScope(auth, member.home_branch_id);

      const msRes = await tx.query(
        `SELECT mm.id, mm.plan_id, p.name AS plan_name, mm.start_date::text, mm.current_end_date::text,
                mm.lifecycle_state, mm.payment_arrangement, mm.renewal_of_id,
                COALESCE(mm.price_snapshot_centavos, p.price_centavos)::text AS price_centavos,
                mm.discount_centavos::text
           FROM member_memberships mm
           JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
          WHERE mm.organization_id = $1 AND mm.member_id = $2
          ORDER BY mm.created_at DESC LIMIT 20`,
        [orgId, memberId],
      );
      const eventsRes = await tx.query(
        `SELECT id, event_type, from_state, to_state, previous_end_date::text, new_end_date::text,
                reason, created_at
           FROM membership_lifecycle_events
          WHERE organization_id = $1 AND member_id = $2
          ORDER BY created_at DESC LIMIT 30`,
        [orgId, memberId],
      );
      const instRes = await tx.query<{
        id: string;
        due_date: string;
        amount_due_centavos: string;
        amount_paid_centavos: string;
        status: string;
      }>(
        `SELECT ii.id, ii.due_date::text, ii.amount_due_centavos::text, ii.amount_paid_centavos::text, ii.status
           FROM installment_items ii
           JOIN installment_plans ip ON ip.organization_id = ii.organization_id AND ip.id = ii.plan_id
          WHERE ii.organization_id = $1 AND ip.member_id = $2 AND ii.status <> 'void'
          ORDER BY ii.due_date ASC LIMIT 20`,
        [orgId, memberId],
      );
      const smsHistRes = await tx.query(
        `SELECT id, event_type, status, phone_masked, provider_name, credit_cost,
                is_simulated, reason_code, sent_at, created_at
           FROM scheduled_membership_reminders
          WHERE organization_id = $1 AND member_id = $2
          ORDER BY created_at DESC LIMIT 20`,
        [orgId, memberId],
      );

      const remainingBalanceCentavos = instRes.rows.reduce(
        (s, r) => s + Math.max(0, Number(r.amount_due_centavos) - Number(r.amount_paid_centavos)),
        0,
      );

      return {
        memberId: member.id,
        gymId: member.gym_id,
        smsPreferences: {
          phoneMasked: maskPhone(member.phone_normalized ?? member.phone_e164),
          hasValidPhone: normalizePhoneNumber(member.phone_normalized ?? member.phone_e164).valid,
          phoneVerified: Boolean(member.phone_verified_at),
          smsConsent: member.sms_consent,
          transactionalSmsEnabled: member.transactional_sms_enabled,
          marketingSmsConsent: member.marketing_sms_consent,
          optedOut: Boolean(member.sms_opted_out_at),
          lastSmsActivityAt: member.last_sms_activity_at ? new Date(member.last_sms_activity_at).toISOString() : null,
        },
        remainingBalanceCentavos,
        memberships: msRes.rows.map((r) => ({
          id: r.id,
          planId: r.plan_id,
          planName: r.plan_name,
          startDate: String(r.start_date).slice(0, 10),
          endDate: String(r.current_end_date).slice(0, 10),
          lifecycleState: r.lifecycle_state,
          paymentArrangement: r.payment_arrangement,
          renewalOfId: r.renewal_of_id,
          priceCentavos: Number(r.price_centavos),
          discountCentavos: Number(r.discount_centavos),
        })),
        upcomingInstallments: instRes.rows.map((r) => ({
          id: r.id,
          dueDate: String(r.due_date).slice(0, 10),
          amountDueCentavos: Number(r.amount_due_centavos),
          amountPaidCentavos: Number(r.amount_paid_centavos),
          remainingCentavos: Math.max(0, Number(r.amount_due_centavos) - Number(r.amount_paid_centavos)),
          status: r.status,
        })),
        history: eventsRes.rows.map((e) => ({
          id: e.id,
          eventType: e.event_type,
          fromState: e.from_state,
          toState: e.to_state,
          previousEndDate: e.previous_end_date ? String(e.previous_end_date).slice(0, 10) : null,
          newEndDate: e.new_end_date ? String(e.new_end_date).slice(0, 10) : null,
          reason: e.reason,
          createdAt: new Date(e.created_at as Date).toISOString(),
        })),
        smsHistory: smsHistRes.rows,
      };
    });

    return c.json({ data }, 200);
  },
);

subscriptionMonitoringRoutes.patch(
  '/members/:memberId/sms-preferences',
  requireRoles('owner', 'branch_manager', 'staff'),
  requireCsrf,
  rateLimit('write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const memberId = c.req.param('memberId');
    const input = smsPrefsSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    let phoneNormalized: string | null | undefined = undefined;
    if (input.phoneRaw !== undefined) {
      if (input.phoneRaw === null || input.phoneRaw.trim() === '') {
        phoneNormalized = null;
      } else {
        const p = normalizePhoneNumber(input.phoneRaw);
        if (!p.valid || !p.e164) {
          throw new AppError(400, 'INVALID_PHONE', 'Enter a valid Philippine mobile (e.g. 09171234567) or E.164 number');
        }
        phoneNormalized = p.e164;
      }
    }

    const out = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const mRes = await tx.query<{ home_branch_id: string; gym_id: string }>(
        `SELECT home_branch_id, gym_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
        [orgId, memberId],
      );
      const member = mRes.rows[0];
      if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
      assertBranchScope(auth, member.home_branch_id);

      // IMPORTANT: NEVER mutates gym_id or QR tokens!
      await tx.query(
        `UPDATE members
            SET phone_e164 = CASE WHEN $3::boolean THEN $4 ELSE phone_e164 END,
                phone_normalized = CASE WHEN $3::boolean THEN $4 ELSE phone_normalized END,
                transactional_sms_enabled = COALESCE($5, transactional_sms_enabled),
                sms_consent = COALESCE($6, sms_consent),
                sms_consent_at = CASE WHEN $6 = true THEN now() ELSE sms_consent_at END,
                sms_consent_source = CASE WHEN $6 = true THEN COALESCE($7, sms_consent_source) ELSE sms_consent_source END,
                marketing_sms_consent = COALESCE($8, marketing_sms_consent),
                marketing_sms_consent_at = CASE WHEN $8 = true THEN now() ELSE marketing_sms_consent_at END,
                marketing_sms_consent_source = CASE WHEN $8 = true THEN COALESCE($7, marketing_sms_consent_source) ELSE marketing_sms_consent_source END,
                sms_opted_out_at = CASE WHEN $9 = true THEN now() WHEN $9 = false THEN NULL ELSE sms_opted_out_at END,
                updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [
          orgId,
          memberId,
          phoneNormalized !== undefined,
          phoneNormalized ?? null,
          input.transactionalSmsEnabled ?? null,
          input.smsConsent ?? null,
          input.consentSource ?? 'front_desk',
          input.marketingSmsConsent ?? null,
          input.optOut ?? null,
        ],
      );

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId: member.home_branch_id,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'member.sms_preferences_updated',
        entityType: 'member',
        entityId: memberId,
        afterJson: {
          phoneUpdated: phoneNormalized !== undefined,
          transactionalSmsEnabled: input.transactionalSmsEnabled,
          smsConsent: input.smsConsent,
          marketingSmsConsent: input.marketingSmsConsent,
          optOut: input.optOut,
        },
        requestId,
      });

      return { gymIdUnchanged: member.gym_id, phoneMasked: phoneNormalized ? maskPhone(phoneNormalized) : null };
    });

    return c.json({ data: out }, 200);
  },
);

// ── 5. AUTOMATION SETTINGS & VERSIONED SMS TEMPLATES ──
subscriptionMonitoringRoutes.get('/automation/settings', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const sms = c.get('sms');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const settings = await getOrgAutomation(tx, orgId);
    const balance = await getSmsCreditBalance(tx, orgId);
    const statusLabel = !settings.automationEnabled
      ? 'disabled'
      : balance < settings.creditsPerSegment
        ? 'paused_insufficient_credits'
        : sms.isSimulated
          ? 'enabled_simulated'
          : 'enabled_live';
    return { ...settings, creditBalance: balance, provider: sms.name, isSimulated: sms.isSimulated, statusLabel };
  });

  return c.json({ data }, 200);
});

subscriptionMonitoringRoutes.put('/automation/settings', requireRoles('owner'), requireCsrf, rateLimit('write', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = automationSettingsSchema.parse(await c.req.json());
  const db = c.get('db');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await tx.query(
      `INSERT INTO sms_automation_settings (
         organization_id, automation_enabled, expiry_reminder_days_json,
         payment_reminder_enabled, installment_reminder_enabled, renewal_confirmation_enabled,
         expiration_notice_enabled, welcome_enabled, freeze_notice_enabled,
         reactivation_notice_enabled, cancel_notice_enabled,
         quiet_hours_start, quiet_hours_end, credits_per_segment, default_channels_json,
         timezone, updated_by_user_id, updated_at
       ) VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,'Asia/Manila',$16,now())
       ON CONFLICT (organization_id) DO UPDATE SET
         automation_enabled = EXCLUDED.automation_enabled,
         expiry_reminder_days_json = EXCLUDED.expiry_reminder_days_json,
         payment_reminder_enabled = EXCLUDED.payment_reminder_enabled,
         installment_reminder_enabled = EXCLUDED.installment_reminder_enabled,
         renewal_confirmation_enabled = EXCLUDED.renewal_confirmation_enabled,
         expiration_notice_enabled = EXCLUDED.expiration_notice_enabled,
         welcome_enabled = EXCLUDED.welcome_enabled,
         freeze_notice_enabled = EXCLUDED.freeze_notice_enabled,
         reactivation_notice_enabled = EXCLUDED.reactivation_notice_enabled,
         cancel_notice_enabled = EXCLUDED.cancel_notice_enabled,
         quiet_hours_start = EXCLUDED.quiet_hours_start,
         quiet_hours_end = EXCLUDED.quiet_hours_end,
         credits_per_segment = EXCLUDED.credits_per_segment,
         default_channels_json = EXCLUDED.default_channels_json,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = now()`,
      [
        orgId,
        input.automationEnabled,
        JSON.stringify([...new Set(input.expiryReminderDays)].sort((a, b) => b - a)),
        input.paymentReminderEnabled,
        input.installmentReminderEnabled,
        input.renewalConfirmationEnabled,
        input.expirationNoticeEnabled,
        input.welcomeEnabled,
        input.freezeNoticeEnabled,
        input.reactivationNoticeEnabled,
        input.cancelNoticeEnabled,
        input.quietHoursStart,
        input.quietHoursEnd,
        input.creditsPerSegment,
        JSON.stringify([...new Set(input.defaultChannels)]),
        auth.userId,
      ],
    );
  });

  return c.json({ data: input }, 200);
});

subscriptionMonitoringRoutes.get('/templates', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      event_type: SubscriptionTemplateEvent;
      version: number;
      category: SmsNotificationCategory;
      body_template: string;
      enabled: boolean;
      char_count: number;
      estimated_segments: number;
      created_at: Date;
    }>(
      `SELECT event_type, version, category, body_template, enabled, char_count, estimated_segments, created_at
         FROM sms_message_templates WHERE organization_id = $1 AND is_current = true`,
      [orgId],
    );
    const map = new Map(res.rows.map((r) => [r.event_type, r]));
    return (Object.keys(DEFAULT_SMS_TEMPLATES) as SubscriptionTemplateEvent[]).map((eventType) => {
      const saved = map.get(eventType);
      const body = saved?.body_template ?? DEFAULT_SMS_TEMPLATES[eventType];
      const seg = estimateSmsSegments(body);
      return {
        eventType,
        version: saved?.version ?? 0,
        category: saved?.category ?? 'transactional',
        bodyTemplate: body,
        enabled: saved?.enabled ?? true,
        charCount: seg.charCount,
        encoding: seg.encoding,
        estimatedSegments: seg.segments,
        isDefault: !saved,
      };
    });
  });

  return c.json({ data }, 200);
});

subscriptionMonitoringRoutes.put('/templates/:eventType', requireRoles('owner'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const eventType = TEMPLATE_EVENT_ENUM.parse(c.req.param('eventType'));
  const input = saveTemplateSchema.parse(await c.req.json());
  const validation = validateTemplateVariables(input.bodyTemplate);
  if (!validation.valid) {
    throw new AppError(400, 'INVALID_TEMPLATE_VARIABLE', `Unknown template variable(s): ${validation.unknownVariables.join(', ')}`);
  }
  const seg = estimateSmsSegments(input.bodyTemplate);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const verRes = await tx.query<{ max_ver: string }>(
      `SELECT COALESCE(max(version), 0)::text AS max_ver FROM sms_message_templates
        WHERE organization_id = $1 AND event_type = $2`,
      [orgId, eventType],
    );
    const nextVer = Number(verRes.rows[0]?.max_ver ?? '0') + 1;
    await tx.query(
      `UPDATE sms_message_templates SET is_current = false
        WHERE organization_id = $1 AND event_type = $2 AND is_current = true`,
      [orgId, eventType],
    );
    await tx.query(
      `INSERT INTO sms_message_templates (
         organization_id, event_type, version, category, body_template,
         enabled, is_current, char_count, estimated_segments, created_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9)`,
      [orgId, eventType, nextVer, input.category, input.bodyTemplate, input.enabled, seg.charCount, seg.segments, auth.userId],
    );
    return { eventType, version: nextVer, ...seg, enabled: input.enabled, category: input.category };
  });

  return c.json({ data }, 200);
});

subscriptionMonitoringRoutes.post('/templates/preview', requireRoles('owner', 'branch_manager'), rateLimit('read', 60), async (c) => {
  const input = previewTemplateSchema.parse(await c.req.json());
  const validation = validateTemplateVariables(input.bodyTemplate);
  const rendered = renderSmsTemplate(input.bodyTemplate, {
    member_name: 'Juan Dela Cruz',
    gym_name: 'Bakal Gym',
    membership_name: 'Monthly Regular',
    expiration_date: '2027-01-31',
    amount_due: formatCentavos(150000),
    payment_due_date: '2027-01-15',
    renewal_amount: formatCentavos(150000),
    gym_contact: '0917-000-0000',
    renewal_instructions: 'Visit our front desk to renew.',
    ...(input.sampleVars as Partial<Record<TemplateVariableName, string>>),
  });
  return c.json({ data: { rendered, validation, ...estimateSmsSegments(rendered) } }, 200);
});

// ── 6. DISPATCH SCHEDULED REMINDERS (uses existing SMS wallet & provider!) ──
subscriptionMonitoringRoutes.post(
  '/reminders/dispatch',
  requireRoles('owner', 'branch_manager'),
  requireCsrf,
  rateLimit('write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const sms = c.get('sms');
    const now = new Date();
    const todayManila = getLocalDateInTimezone(now, 'Asia/Manila');

    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const settings = await getOrgAutomation(tx, orgId);
      const orgRes = await tx.query<{ name: string; contact_phone: string | null }>(
        `SELECT name, contact_phone FROM organizations WHERE id = $1 LIMIT 1`,
        [orgId],
      );
      const orgName = orgRes.rows[0]?.name ?? 'GYMPULSE';
      const orgContact = orgRes.rows[0]?.contact_phone ?? 'our front desk';

      const pendingRes = await tx.query<{
        id: string;
        member_id: string;
        member_membership_id: string;
        event_type: SubscriptionTemplateEvent;
        category: SmsNotificationCategory;
        idempotency_key: string;
        full_name: string;
        phone_e164: string | null;
        phone_normalized: string | null;
        sms_consent: boolean;
        transactional_sms_enabled: boolean;
        marketing_sms_consent: boolean;
        sms_opted_out_at: Date | null;
        plan_name: string;
        current_end_date: string;
        lifecycle_state: string;
      }>(
        `SELECT r.id, r.member_id, r.member_membership_id, r.event_type, r.category, r.idempotency_key,
                m.full_name, m.phone_e164, m.phone_normalized, m.sms_consent,
                m.transactional_sms_enabled, m.marketing_sms_consent, m.sms_opted_out_at,
                p.name AS plan_name, mm.current_end_date::text, mm.lifecycle_state
           FROM scheduled_membership_reminders r
           JOIN members m ON m.organization_id = r.organization_id AND m.id = r.member_id
           JOIN member_memberships mm ON mm.organization_id = r.organization_id AND mm.id = r.member_membership_id
           JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
          WHERE r.organization_id = $1
            AND r.status IN ('pending', 'queued_quiet_hours', 'blocked_credits')
            AND r.scheduled_for_date <= $2::date
          ORDER BY r.scheduled_for_date ASC
          LIMIT 100
          FOR UPDATE OF r`,
        [orgId, todayManila],
      );

      const stats = { sent: 0, suppressed: 0, blockedCredits: 0, queuedQuietHours: 0, failed: 0, cancelled: 0 };

      for (const row of pendingRes.rows) {
        if (row.lifecycle_state === 'cancelled' || row.lifecycle_state === 'suspended') {
          await tx.query(
            `UPDATE scheduled_membership_reminders SET status = 'cancelled_ineligible', reason_code = $3, updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id, `membership_${row.lifecycle_state}`],
          );
          stats.cancelled += 1;
          continue;
        }

        const elig = evaluateSmsEligibility({
          phoneRaw: row.phone_normalized ?? row.phone_e164,
          category: row.category,
          smsConsent: row.sms_consent,
          transactionalEnabled: row.transactional_sms_enabled,
          marketingConsent: row.marketing_sms_consent,
          optedOutAt: row.sms_opted_out_at,
          orgAutomationEnabled: settings.automationEnabled,
        });
        if (!elig.eligible || !elig.normalizedPhone) {
          await tx.query(
            `UPDATE scheduled_membership_reminders SET status = 'suppressed', reason_code = $3, updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id, elig.reason ?? 'ineligible'],
          );
          stats.suppressed += 1;
          continue;
        }

        if (isWithinQuietHoursManila(now, settings.quietHoursStart, settings.quietHoursEnd)) {
          await tx.query(
            `UPDATE scheduled_membership_reminders SET status = 'queued_quiet_hours', reason_code = 'quiet_hours_manila', updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id],
          );
          stats.queuedQuietHours += 1;
          continue;
        }

        const tplRes = await tx.query<{ body_template: string; enabled: boolean }>(
          `SELECT body_template, enabled FROM sms_message_templates
            WHERE organization_id = $1 AND event_type = $2 AND is_current = true LIMIT 1`,
          [orgId, row.event_type],
        );
        if (tplRes.rows[0] && !tplRes.rows[0].enabled) {
          await tx.query(
            `UPDATE scheduled_membership_reminders SET status = 'suppressed', reason_code = 'template_disabled', updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id],
          );
          stats.suppressed += 1;
          continue;
        }
        const tplBody = tplRes.rows[0]?.body_template ?? DEFAULT_SMS_TEMPLATES[row.event_type] ?? DEFAULT_SMS_TEMPLATES.expiration_reminder;
        const rendered = renderSmsTemplate(tplBody, {
          member_name: row.full_name.trim().split(/\s+/)[0] || 'Member',
          gym_name: orgName,
          membership_name: row.plan_name,
          expiration_date: String(row.current_end_date).slice(0, 10),
          gym_contact: orgContact,
          renewal_instructions: 'Visit the front desk to renew.',
        });
        const seg = estimateSmsSegments(rendered);
        const creditCost = Math.max(1, seg.segments * settings.creditsPerSegment);

        const debit = await debitSmsCreditsAtomic(tx, {
          orgId,
          credits: creditCost,
          sourceRef: row.event_type,
          idempotencyKey: `smr:${row.idempotency_key}`,
          actorUserId: auth.userId,
          notes: `Subscription reminder (${row.event_type}, ${seg.segments} seg)`,
        });
        if (!debit.ok) {
          await tx.query(
            `UPDATE scheduled_membership_reminders
                SET status = 'blocked_credits', reason_code = 'insufficient_sms_credits',
                    rendered_body = $3, segments = $4, credit_cost = $5, updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id, rendered, seg.segments, creditCost],
          );
          stats.blockedCredits += 1;
          continue;
        }

        let sendRes;
        try {
          sendRes = await sms.send({
            organizationId: orgId,
            toE164: elig.normalizedPhone,
            body: rendered,
            idempotencyKey: `smr:${row.idempotency_key}`,
          });
        } catch {
          sendRes = { providerMsgId: '', status: 'failed' as const, isSimulated: sms.isSimulated, errorCode: 'PROVIDER_ERROR' };
        }

        if (sendRes.status === 'sent') {
          await tx.query(
            `UPDATE scheduled_membership_reminders
                SET status = 'sent', rendered_body = $3, segments = $4, credit_cost = $5,
                    provider_name = $6, provider_msg_id = $7, is_simulated = $8,
                    phone_masked = $9, sent_at = now(), updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id, rendered, seg.segments, creditCost, sms.name, sendRes.providerMsgId, sendRes.isSimulated, maskPhone(elig.normalizedPhone)],
          );
          await tx.query(`UPDATE members SET last_sms_activity_at = now() WHERE organization_id = $1 AND id = $2`, [orgId, row.member_id]);
          stats.sent += 1;
        } else {
          if (!debit.alreadyDebited) {
            await refundSmsCreditsAtomic(tx, {
              orgId,
              credits: creditCost,
              sourceRef: row.event_type,
              idempotencyKey: `smr_refund:${row.idempotency_key}`,
              actorUserId: auth.userId,
              notes: `Auto-refund for failed subscription SMS (${sendRes.errorCode ?? 'SEND_FAILED'})`,
            });
          }
          await tx.query(
            `UPDATE scheduled_membership_reminders
                SET status = 'failed', reason_code = $3, rendered_body = $4, segments = $5,
                    credit_cost = $6, provider_name = $7, is_simulated = $8,
                    phone_masked = $9, updated_at = now()
              WHERE organization_id = $1 AND id = $2`,
            [orgId, row.id, sendRes.errorCode ?? 'SEND_FAILED', rendered, seg.segments, creditCost, sms.name, sendRes.isSimulated, maskPhone(elig.normalizedPhone)],
          );
          stats.failed += 1;
        }
      }

      return { ...stats, provider: sms.name, isSimulated: sms.isSimulated };
    });

    return c.json({ data: result }, 200);
  },
);

// ── 7. OWNER SMS MONITORING DASHBOARD ──
subscriptionMonitoringRoutes.get('/sms/monitor', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const sms = c.get('sms');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const aggRes = await tx.query<{ status: string; cnt: string }>(
      `SELECT status, count(*)::text AS cnt FROM scheduled_membership_reminders
        WHERE organization_id = $1 GROUP BY status`,
      [orgId],
    );
    const counts: Record<string, number> = {};
    for (const r of aggRes.rows) counts[r.status] = Number(r.cnt);
    const balance = await getSmsCreditBalance(tx, orgId);
    const settings = await getOrgAutomation(tx, orgId);

    const histRes = await tx.query(
      `SELECT r.id, m.full_name AS member_name, r.event_type, r.status, r.phone_masked,
              r.provider_name, r.segments, r.credit_cost, r.is_simulated, r.reason_code,
              r.scheduled_for_date::text, r.sent_at, r.created_at
         FROM scheduled_membership_reminders r
         JOIN members m ON m.organization_id = r.organization_id AND m.id = r.member_id
        WHERE r.organization_id = $1
        ORDER BY r.created_at DESC LIMIT 80`,
      [orgId],
    );

    return {
      provider: sms.name,
      isSimulated: sms.isSimulated,
      creditBalance: balance,
      creditsPerSegment: settings.creditsPerSegment,
      estimatedRemainingMessages: Math.floor(balance / Math.max(1, settings.creditsPerSegment)),
      totals: {
        pending: counts.pending ?? 0,
        queuedQuietHours: counts.queued_quiet_hours ?? 0,
        sent: counts.sent ?? 0,
        delivered: counts.delivered ?? 0,
        failed: counts.failed ?? 0,
        blockedCredits: counts.blocked_credits ?? 0,
        suppressed: counts.suppressed ?? 0,
        cancelledRenewed: counts.cancelled_renewed ?? 0,
      },
      history: histRes.rows.map((r) => ({
        id: r.id,
        memberName: r.member_name,
        eventType: r.event_type,
        status: r.status,
        phoneMasked: r.phone_masked,
        providerName: r.provider_name,
        segments: r.segments,
        creditCost: r.credit_cost,
        isSimulated: Boolean(r.is_simulated),
        reasonCode: r.reason_code,
        scheduledForDate: String(r.scheduled_for_date).slice(0, 10),
        sentAt: r.sent_at ? new Date(r.sent_at as Date).toISOString() : null,
      })),
    };
  });

  return c.json({ data }, 200);
});
