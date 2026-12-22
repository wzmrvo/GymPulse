import {
  activateOrgSubscriptionSchema,
  assignOrgSubscriptionSchema,
  calculateSubscriptionQuote,
  deleteSubscriptionPlanSchema,
  grantOrgAddonSchema,
  quote,
  recordSubscriptionBillingSchema,
  submitManualPaymentRequestSchema,
  updateSubscriptionSelectionSchema,
  upsertSubscriptionAddonSchema,
  upsertSubscriptionDiscountSchema,
  upsertSubscriptionPlanSchema,
  validatePricingGuards,
  type QuotePlanInput,
  type SubscriptionAddonDto,
  type SubscriptionDiscountDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { ManualBillingProvider } from '../../providers/billing.js';
import { requireAdminPermission, writeAuditEvent } from '../administration/index.js';
import { dismissBillingNudge, evaluateBillingNudges } from './billing-nudges.service.js';
import { getSmsCreditBalance } from './sms-credits.service.js';
import {
  evaluateOrgActiveMembers,
  getOrgSubscriptionAndEntitlements,
  mapPlanRow,
  PLAN_SELECT_COLS,
  recordSubscriptionHistory,
  type PlanRow,
} from './subscriptions.service.js';

export const publicPlansRoutes = new Hono<AppEnv>();
export const subscriptionRoutes = new Hono<AppEnv>();
export const adminSubscriptionsRoutes = new Hono<AppEnv>();
const billingProvider = new ManualBillingProvider();

function planRowToQuoteInput(p: PlanRow): QuotePlanInput {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    monthlyPriceCentavos: p.monthly_price_centavos !== null ? Number(p.monthly_price_centavos) : 0,
    annualPriceCentavos: p.annual_price_centavos !== null ? Number(p.annual_price_centavos) : null,
    includedBranches: p.included_branches ?? 1,
    maxBranches: p.max_branches,
    extraBranchTiers: Array.isArray(p.extra_branch_tiers_json) ? p.extra_branch_tiers_json : [],
    perExtraBranch: p.per_extra_branch_json ?? { seats: 0, storageBytes: 0, smsCredits: 0 },
    maxStaff: p.max_staff ?? 0,
    includedStorageBytes: p.included_storage_bytes !== null ? Number(p.included_storage_bytes) : (p.max_storage_mb ?? 0) * 1024 * 1024,
    maxMembers: p.max_members ?? 0,
    smsMonthlyAllowance: p.sms_monthly_allowance ?? 0,
    annualMonthsFree: p.annual_months_free ?? 2,
    status: p.status === 'archived' ? 'archived' : 'active',
  };
}

// ============================================================================
// Public Catalog (/api/v1/public/plans) — zero private tenant data
// ============================================================================

publicPlansRoutes.get('/', rateLimit('read', 180), async (c) => {
  const db = c.get('db');
  const catalog = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{ payload: { plans: unknown[]; addons: unknown[] } }>(
      `SELECT public_subscription_catalog_get() AS payload`,
    );
    return res.rows[0]?.payload ?? { plans: [], addons: [] };
  });
  return c.json({ data: catalog }, 200);
});

publicPlansRoutes.get('/quote', rateLimit('read', 180), async (c) => {
  const branches = Math.max(1, Math.min(60, Number(c.req.query('branches') ?? '1') || 1));
  const billingPeriod = c.req.query('billing') === 'annual' ? 'annual' : 'monthly';
  const db = c.get('db');

  const result = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<PlanRow>(
      `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE status = 'active' ORDER BY display_order ASC`,
    );
    return quote({
      plans: res.rows.map(planRowToQuoteInput),
      branchCount: branches,
      billingPeriod,
    });
  });

  return c.json({ data: result }, 200);
});

// ============================================================================
// Tenant Routes (/api/v1/subscription)
// ============================================================================

subscriptionRoutes.use('*', requireAuth, rejectClientTenantOverride);

subscriptionRoutes.get(
  '/',
  requireRoles('owner', 'branch_manager'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');

    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, true);
      const plansRes = await tx.query<PlanRow>(
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE status = 'active' ORDER BY display_order ASC, name ASC`,
      );
      const addonsRes = await tx.query<{
        id: string;
        code: string;
        name: string;
        description: string | null;
        addon_type: SubscriptionAddonDto['addonType'];
        unit_quantity: number;
        monthly_price_centavos: string | null;
        currency_code: string;
        billing_frequency: SubscriptionAddonDto['billingFrequency'];
        eligible_plan_codes_json: string[];
        annual_discount_eligible: boolean;
        is_proposed_default: boolean;
        status: SubscriptionAddonDto['status'];
      }>(`SELECT * FROM subscription_addons WHERE status = 'active' ORDER BY code ASC`);

      const quote = calculateSubscriptionQuote({
        monthlyBaseCentavos: sub.plan.monthlyPriceCentavos,
        annualBaseCentavos: sub.plan.annualPriceCentavos,
        includedBranches: sub.plan.includedBranches,
        extraBranchMonthlyCentavos: sub.plan.additionalBranchPriceCentavos,
        extraBranchAnnualCentavos: sub.plan.additionalBranchAnnualCentavos,
        billingPeriod: sub.billingPeriod,
        branchCount: sub.selectedBranchCount,
        currencyCode: sub.plan.currencyCode,
      });

      return {
        subscription: sub,
        quote,
        availablePlans: plansRes.rows.map(mapPlanRow),
        availableAddons: addonsRes.rows.map(
          (r): SubscriptionAddonDto => ({
            id: r.id,
            code: r.code,
            name: r.name,
            description: r.description,
            addonType: r.addon_type,
            unitQuantity: r.unit_quantity,
            monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
            currencyCode: r.currency_code.trim(),
            billingFrequency: r.billing_frequency,
            eligiblePlanCodes: Array.isArray(r.eligible_plan_codes_json) ? r.eligible_plan_codes_json : [],
            annualDiscountEligible: Boolean(r.annual_discount_eligible),
            isProposedDefault: r.is_proposed_default,
            status: r.status,
          }),
        ),
      };
    });

    return c.json({ data }, 200);
  },
);

/**
 * Allows an organization owner in `preview` or `pending_payment` state to switch
 * selected plan, billing period, or branch count IN-PLACE (zero duplicate orgs/subs).
 */
subscriptionRoutes.patch(
  '/selection',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 30),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const input = updateSubscriptionSelectionSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const cur = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      if (cur.status !== 'preview' && cur.status !== 'pending_payment' && cur.status !== 'trialing') {
        throw new AppError(
          409,
          'SELECTION_LOCKED',
          'Active subscriptions change plans via an upgrade/change request so pricing snapshots remain audited.',
        );
      }
      const planRes = await tx.query<PlanRow>(
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE code = $1 AND status = 'active' LIMIT 1`,
        [input.planCode],
      );
      if (!planRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Selected subscription plan not found');
      const nextPlan = mapPlanRow(planRes.rows[0]);

      if (nextPlan.maxBranches !== null && input.selectedBranchCount > nextPlan.maxBranches) {
        throw new AppError(
          400,
          'QUOTA_EXCEEDED',
          `${nextPlan.name} supports up to ${nextPlan.maxBranches} branch(es).`,
        );
      }

      const quote = calculateSubscriptionQuote({
        monthlyBaseCentavos: nextPlan.monthlyPriceCentavos,
        annualBaseCentavos: nextPlan.annualPriceCentavos,
        includedBranches: nextPlan.includedBranches,
        extraBranchMonthlyCentavos: nextPlan.additionalBranchPriceCentavos,
        extraBranchAnnualCentavos: nextPlan.additionalBranchAnnualCentavos,
        billingPeriod: input.billingPeriod,
        branchCount: input.selectedBranchCount,
        currencyCode: nextPlan.currencyCode,
      });

      await tx.query(
        `UPDATE organization_subscriptions
            SET plan_id = $2,
                billing_period = $3,
                selected_branch_count = $4,
                pricing_snapshot_json = $5::jsonb,
                updated_at = now()
          WHERE id = $1`,
        [cur.id, nextPlan.id, input.billingPeriod, input.selectedBranchCount, JSON.stringify(quote)],
      );

      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: cur.id,
        eventType: 'selection_updated',
        fromPlanCode: cur.plan.code,
        toPlanCode: nextPlan.code,
        fromStatus: cur.status,
        toStatus: cur.status,
        billingPeriod: input.billingPeriod,
        branchCount: input.selectedBranchCount,
        pricingSnapshot: quote,
        reason: 'Owner updated selected plan before activation',
        actorUserId: auth.userId,
      });

      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'subscription.selection_updated',
        entityType: 'organization_subscription',
        entityId: cur.id,
        afterJson: { planCode: nextPlan.code, billingPeriod: input.billingPeriod, branchCount: input.selectedBranchCount },
        requestId,
      });

      return getOrgSubscriptionAndEntitlements(tx, orgId, true);
    });

    return c.json({ data: updated }, 200);
  },
);

/**
 * Transitions `preview` / `trialing` -> `pending_payment` with a pending billing record.
 * Never auto-activates paid entitlements; Super Admin confirms manual receipt.
 */
subscriptionRoutes.post(
  '/submit-payment-request',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 15),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const input = submitManualPaymentRequestSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const cur = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      const quote = calculateSubscriptionQuote({
        monthlyBaseCentavos: cur.plan.monthlyPriceCentavos,
        annualBaseCentavos: cur.plan.annualPriceCentavos,
        includedBranches: cur.plan.includedBranches,
        extraBranchMonthlyCentavos: cur.plan.additionalBranchPriceCentavos,
        extraBranchAnnualCentavos: cur.plan.additionalBranchAnnualCentavos,
        billingPeriod: cur.billingPeriod,
        branchCount: cur.selectedBranchCount,
        currencyCode: cur.plan.currencyCode,
      });

      await tx.query(
        `UPDATE organization_subscriptions
            SET status = 'pending_payment',
                pricing_snapshot_json = $2::jsonb,
                updated_at = now()
          WHERE id = $1`,
        [cur.id, JSON.stringify(quote)],
      );

      await tx.query(
        `INSERT INTO subscription_billing_records (
           organization_id, subscription_id, record_type, amount_centavos,
           currency_code, status, provider_name, external_ref, notes, recorded_by
         ) VALUES ($1, $2, 'invoice', $3, $4, 'pending', 'manual_placeholder', $5, $6, $7)`,
        [
          orgId,
          cur.id,
          quote.totalDueCentavos,
          quote.currencyCode,
          input.paymentReference,
          input.notes ?? `Manual ${input.paymentMethod} payment submitted for review`,
          auth.userId,
        ],
      );

      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: cur.id,
        eventType: 'payment_submitted_pending',
        fromPlanCode: cur.plan.code,
        toPlanCode: cur.plan.code,
        fromStatus: cur.status,
        toStatus: 'pending_payment',
        billingPeriod: cur.billingPeriod,
        branchCount: cur.selectedBranchCount,
        pricingSnapshot: quote,
        reason: `Ref: ${input.paymentReference}`,
        actorUserId: auth.userId,
      });

      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'subscription.payment_request_submitted',
        entityType: 'organization_subscription',
        entityId: cur.id,
        afterJson: { paymentReference: input.paymentReference, totalDueCentavos: quote.totalDueCentavos },
        requestId,
      });

      return getOrgSubscriptionAndEntitlements(tx, orgId, true);
    });

    return c.json({ data: result }, 200);
  },
);

const changeRequestSchema = z
  .object({
    requestedPlanCode: z.string().trim().min(2).max(32),
    message: z.string().trim().min(5).max(500),
  })
  .strict();

subscriptionRoutes.post(
  '/request-change',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 20),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const input = changeRequestSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const ticketId = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO support_tickets (
           organization_id, created_by_user_id, subject, category, priority, status, description
         ) VALUES ($1, $2, $3, 'subscription', 'normal', 'open', $4)
         RETURNING id`,
        [
          orgId,
          auth.userId,
          `Subscription change request: ${input.requestedPlanCode}`,
          input.message,
        ],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'subscription.change_requested',
        entityType: 'support_ticket',
        entityId: res.rows[0]!.id,
        afterJson: { requestedPlanCode: input.requestedPlanCode },
        requestId,
      });
      return res.rows[0]!.id;
    });

    return c.json({ data: { ticketId, requested: true } }, 201);
  },
);

subscriptionRoutes.get(
  '/nudges',
  requireRoles('owner', 'branch_manager'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const nudges = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      return evaluateBillingNudges(tx, sub);
    });
    return c.json({ data: nudges }, 200);
  },
);

subscriptionRoutes.post(
  '/nudges/:id/dismiss',
  requireRoles('owner', 'branch_manager'),
  requireCsrf,
  rateLimit('write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const id = c.req.param('id');
    const db = c.get('db');
    const dismissed = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) =>
      dismissBillingNudge(tx, orgId, id),
    );
    return c.json({ data: { dismissed } }, 200);
  },
);

subscriptionRoutes.get(
  '/sms-credits',
  requireRoles('owner', 'branch_manager'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      const balance = await getSmsCreditBalance(tx, orgId);
      const ledgerRes = await tx.query<{
        id: string;
        entry_type: string;
        credits_delta: number;
        source_ref: string | null;
        period_key: string | null;
        expires_at: Date | null;
        notes: string | null;
        created_at: Date;
      }>(
        `SELECT id, entry_type, credits_delta, source_ref, period_key, expires_at, notes, created_at
           FROM sms_credit_ledger
          WHERE organization_id = $1
          ORDER BY created_at DESC
          LIMIT 40`,
        [orgId],
      );
      return {
        balance,
        entries: ledgerRes.rows.map((r) => ({
          id: r.id,
          entryType: r.entry_type,
          creditsDelta: r.credits_delta,
          sourceRef: r.source_ref,
          periodKey: r.period_key,
          expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
          notes: r.notes,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      };
    });
    return c.json({ data }, 200);
  },
);

/**
 * v4.1 Active Member Explain View: shows the exact rule that counted or excluded each member.
 */
subscriptionRoutes.get(
  '/active-members-explain',
  requireRoles('owner', 'branch_manager'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const explain = await db.withTenantTx({ orgId, userId: auth.userId }, (tx) =>
      evaluateOrgActiveMembers(tx, orgId),
    );
    return c.json({ data: explain }, 200);
  },
);

/**
 * v4.1 Self-Serve Cancel: schedules cancellation at end of current period -> falls back to read_only.
 * Zero data deleted. No support ticket required.
 */
subscriptionRoutes.post(
  '/cancel',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 15),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const body = z.object({ reason: z.string().trim().max(400).optional() }).parse(await c.req.json().catch(() => ({})));
    const db = c.get('db');
    const requestId = c.get('requestId');

    const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const cur = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      await tx.query(
        `UPDATE organization_subscriptions
            SET cancel_at_period_end = true,
                cancel_reason = $2,
                cancelled_at = now(),
                auto_renew = false,
                updated_at = now()
          WHERE id = $1`,
        [cur.id, body.reason ?? null],
      );
      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: cur.id,
        eventType: 'self_serve_cancel_scheduled',
        fromPlanCode: cur.plan.code,
        toPlanCode: cur.plan.code,
        fromStatus: cur.status,
        toStatus: 'read_only',
        billingPeriod: cur.billingPeriod,
        branchCount: cur.selectedBranchCount,
        reason: body.reason ?? 'Owner scheduled self-serve cancellation at period end',
        actorUserId: auth.userId,
      });
      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'subscription.self_serve_cancelled',
        entityType: 'organization_subscription',
        entityId: cur.id,
        reason: body.reason ?? 'Period-end cancel; data preserved in read_only',
        requestId,
      });
      return getOrgSubscriptionAndEntitlements(tx, orgId, true);
    });

    return c.json({ data: { subscription: updated, cancelAtPeriodEnd: true, fallbackStatus: 'read_only', dataPreserved: true } }, 200);
  },
);

/**
 * v4.1 Self-Serve Downgrade: schedules lower plan / fewer branches at renewal.
 * Warns about overage; never deletes data or deactivates staff.
 */
subscriptionRoutes.post(
  '/downgrade',
  requireRoles('owner'),
  requireCsrf,
  rateLimit('write', 15),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const input = z
      .object({
        targetPlanCode: z.string().trim().min(2).max(32),
        targetBranchCount: z.number().int().min(1).max(25).default(1),
        reason: z.string().trim().max(400).optional(),
      })
      .strict()
      .parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const cur = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      const targetRes = await tx.query<PlanRow>(
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE code = $1 AND status = 'active' LIMIT 1`,
        [input.targetPlanCode],
      );
      if (!targetRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Target subscription plan not found');
      const targetPlan = mapPlanRow(targetRes.rows[0]);
      const effectiveAt = cur.currentPeriodEnd ? new Date(cur.currentPeriodEnd) : new Date(Date.now() + 30 * 86_400_000);

      const warnings: string[] = [];
      if (targetPlan.maxBranches !== null && cur.usage.branches.used > targetPlan.maxBranches) {
        warnings.push(`Currently using ${cur.usage.branches.used} branches; ${targetPlan.name} allows ${targetPlan.maxBranches}. Existing branches stay intact but new branches will be blocked.`);
      }
      if (targetPlan.maxStaff !== null && cur.usage.staff.used > targetPlan.maxStaff) {
        warnings.push(`Currently using ${cur.usage.staff.used} staff seats; ${targetPlan.name} includes ${targetPlan.maxStaff}. Existing staff stay active.`);
      }

      await tx.query(
        `UPDATE organization_subscriptions
            SET pending_plan_id = $2,
                pending_plan_effective_at = $3,
                pending_branch_count = $4,
                updated_at = now()
          WHERE id = $1`,
        [cur.id, targetPlan.id, effectiveAt, input.targetBranchCount],
      );
      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: cur.id,
        eventType: 'self_serve_downgrade_scheduled',
        fromPlanCode: cur.plan.code,
        toPlanCode: targetPlan.code,
        fromStatus: cur.status,
        toStatus: cur.status,
        billingPeriod: cur.billingPeriod,
        branchCount: input.targetBranchCount,
        reason: input.reason ?? `Owner scheduled downgrade to ${targetPlan.name} at renewal`,
        actorUserId: auth.userId,
      });
      await writeAuditEvent(tx, {
        organizationId: orgId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'subscription.self_serve_downgrade_scheduled',
        entityType: 'organization_subscription',
        entityId: cur.id,
        reason: input.reason ?? 'Scheduled downgrade at renewal',
        afterJson: { targetPlanCode: targetPlan.code, targetBranchCount: input.targetBranchCount, effectiveAt: effectiveAt.toISOString() },
        requestId,
      });

      return {
        pendingPlanCode: targetPlan.code,
        pendingPlanName: targetPlan.name,
        pendingBranchCount: input.targetBranchCount,
        effectiveAt: effectiveAt.toISOString(),
        warnings,
        dataPreserved: true,
      };
    });

    return c.json({ data: result }, 200);
  },
);

// ============================================================================
// Super Admin Routes (/api/v1/admin/subscriptions) — Full Authority
// ============================================================================

adminSubscriptionsRoutes.use('*', requireAuth);

adminSubscriptionsRoutes.get(
  '/plans',
  requireAdminPermission('subscriptions.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const plans = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<PlanRow>(
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans ORDER BY is_primary_tier DESC, display_order ASC, code ASC`,
      );
      return res.rows.map(mapPlanRow);
    });
    return c.json({ data: plans }, 200);
  },
);

adminSubscriptionsRoutes.post(
  '/plans',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = upsertSubscriptionPlanSchema.parse(await c.req.json());

    const saved = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      // Validate G1–G7 pricing guard rules against the prospective active catalog
      if (input.status === 'active' && input.isPrimaryTier && input.monthlyPriceCentavos !== null && input.monthlyPriceCentavos !== undefined) {
        const curPlansRes = await tx.query<PlanRow>(
          `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE status = 'active' AND is_primary_tier = true`,
        );
        const candidate: QuotePlanInput = {
          code: input.code,
          name: input.name,
          monthlyPriceCentavos: input.monthlyPriceCentavos,
          annualPriceCentavos: input.annualPriceCentavos ?? null,
          includedBranches: input.includedBranches,
          maxBranches: input.maxBranches ?? null,
          extraBranchTiers: input.extraBranchTiers ?? (input.additionalBranchPriceCentavos ? [{ fromBranch: input.includedBranches + 1, toBranch: input.maxBranches ?? null, monthlyCentavos: input.additionalBranchPriceCentavos }] : []),
          perExtraBranch: input.perExtraBranch ?? { seats: 0, storageBytes: 0, smsCredits: 0 },
          maxStaff: input.maxStaff ?? 0,
          includedStorageBytes: input.includedStorageBytes ?? (input.maxStorageMb ?? 0) * 1024 * 1024,
          maxMembers: input.maxMembers ?? 0,
          smsMonthlyAllowance: input.smsMonthlyAllowance ?? 0,
          annualMonthsFree: input.annualMonthsFree ?? 2,
          status: 'active',
        };
        const prospective = [
          ...curPlansRes.rows.filter((r) => r.code !== input.code).map(planRowToQuoteInput),
          candidate,
        ];
        const guard = validatePricingGuards(prospective);
        if (!guard.ok) {
          throw new AppError(
            400,
            'PRICING_GUARD_VIOLATION',
            `Plan edit rejected by pricing guard rules: ${guard.violations.map((v) => `${v.rule}: ${v.message}`).join(' | ')}`,
          );
        }
      }

      const nextExtraTiers =
        input.extraBranchTiers ??
        (input.additionalBranchPriceCentavos !== null && input.additionalBranchPriceCentavos !== undefined
          ? [{ fromBranch: input.includedBranches + 1, toBranch: input.maxBranches ?? null, monthlyCentavos: input.additionalBranchPriceCentavos }]
          : []);
      const nextPerExtra = input.perExtraBranch ?? { seats: 0, storageBytes: 0, smsCredits: 0 };
      const nextStorageBytes =
        input.includedStorageBytes ??
        (input.maxStorageMb !== null && input.maxStorageMb !== undefined ? input.maxStorageMb * 1024 * 1024 : null);

      const res = await tx.query<PlanRow>(
        `INSERT INTO subscription_plans (
           code, name, description, monthly_price_centavos, annual_price_centavos,
           additional_branch_price_centavos, additional_branch_annual_centavos,
           currency_code, included_branches, max_branches, max_staff, max_storage_mb,
           max_members, analytics_tier, support_level, support_sla_label,
           sms_monthly_allowance, max_custom_roles, max_active_promo_codes,
           max_winback_automations, audit_log_retention_days,
           extra_branch_tiers_json, per_extra_branch_json, included_storage_bytes,
           report_history_months, profile_limit, annual_months_free, price_version,
           badge_label, badge_color, badge_public_visible,
           display_order, is_primary_tier, pricing_status, grandfather_existing,
           entitlements_json, trial_days, is_proposed_default, status, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
           $13, $14, $15, $16, $17, $18, $19, $20, $21,
           $22::jsonb, $23::jsonb, $24, $25, $26, $27, 1,
           $28, $29, $30, $31, $32, $33, $34, $35::jsonb, $36, false, $37, now()
         )
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           monthly_price_centavos = EXCLUDED.monthly_price_centavos,
           annual_price_centavos = EXCLUDED.annual_price_centavos,
           additional_branch_price_centavos = EXCLUDED.additional_branch_price_centavos,
           additional_branch_annual_centavos = EXCLUDED.additional_branch_annual_centavos,
           currency_code = EXCLUDED.currency_code,
           included_branches = EXCLUDED.included_branches,
           max_branches = EXCLUDED.max_branches,
           max_staff = EXCLUDED.max_staff,
           max_storage_mb = EXCLUDED.max_storage_mb,
           max_members = EXCLUDED.max_members,
           analytics_tier = EXCLUDED.analytics_tier,
           support_level = EXCLUDED.support_level,
           support_sla_label = EXCLUDED.support_sla_label,
           sms_monthly_allowance = EXCLUDED.sms_monthly_allowance,
           max_custom_roles = EXCLUDED.max_custom_roles,
           max_active_promo_codes = EXCLUDED.max_active_promo_codes,
           max_winback_automations = EXCLUDED.max_winback_automations,
           audit_log_retention_days = EXCLUDED.audit_log_retention_days,
           extra_branch_tiers_json = EXCLUDED.extra_branch_tiers_json,
           per_extra_branch_json = EXCLUDED.per_extra_branch_json,
           included_storage_bytes = EXCLUDED.included_storage_bytes,
           report_history_months = EXCLUDED.report_history_months,
           profile_limit = EXCLUDED.profile_limit,
           annual_months_free = EXCLUDED.annual_months_free,
           price_version = CASE
             WHEN subscription_plans.monthly_price_centavos IS DISTINCT FROM EXCLUDED.monthly_price_centavos
               OR subscription_plans.annual_price_centavos IS DISTINCT FROM EXCLUDED.annual_price_centavos
               OR subscription_plans.extra_branch_tiers_json IS DISTINCT FROM EXCLUDED.extra_branch_tiers_json
             THEN subscription_plans.price_version + 1
             ELSE subscription_plans.price_version
           END,
           badge_label = EXCLUDED.badge_label,
           badge_color = EXCLUDED.badge_color,
           badge_public_visible = EXCLUDED.badge_public_visible,
           display_order = EXCLUDED.display_order,
           is_primary_tier = EXCLUDED.is_primary_tier,
           pricing_status = EXCLUDED.pricing_status,
           grandfather_existing = EXCLUDED.grandfather_existing,
           entitlements_json = EXCLUDED.entitlements_json,
           trial_days = EXCLUDED.trial_days,
           is_proposed_default = false,
           status = EXCLUDED.status,
           updated_at = now()
         RETURNING ${PLAN_SELECT_COLS}`,
        [
          input.code,
          input.name,
          input.description ?? null,
          input.monthlyPriceCentavos ?? null,
          input.annualPriceCentavos ?? null,
          input.additionalBranchPriceCentavos ?? null,
          input.additionalBranchAnnualCentavos ?? null,
          input.currencyCode,
          input.includedBranches,
          input.maxBranches ?? null,
          input.maxStaff ?? null,
          input.maxStorageMb ?? null,
          input.maxMembers ?? null,
          input.analyticsTier,
          input.supportLevel,
          input.supportSlaLabel ?? null,
          input.smsMonthlyAllowance ?? null,
          input.maxCustomRoles ?? null,
          input.maxActivePromoCodes ?? null,
          input.maxWinbackAutomations ?? null,
          input.auditLogRetentionDays ?? null,
          JSON.stringify(nextExtraTiers),
          JSON.stringify(nextPerExtra),
          nextStorageBytes,
          input.reportHistoryMonths ?? null,
          input.profileLimit ?? null,
          input.annualMonthsFree ?? 2,
          input.badgeLabel ?? input.name,
          input.badgeColor ?? '#0066FF',
          input.badgePublicVisible,
          input.displayOrder,
          input.isPrimaryTier,
          input.pricingStatus,
          input.grandfatherExisting,
          JSON.stringify(input.entitlements),
          input.trialDays,
          input.status,
        ],
      );
      const dto = mapPlanRow(res.rows[0]!);
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_plan_upserted',
        entityType: 'subscription_plan',
        entityId: dto.id,
        reason: input.reason,
        afterJson: {
          code: dto.code,
          monthlyPriceCentavos: dto.monthlyPriceCentavos,
          annualPriceCentavos: dto.annualPriceCentavos,
          status: dto.status,
          pricingStatus: dto.pricingStatus,
        },
        requestId,
      });
      return dto;
    });

    return c.json({ data: saved }, 200);
  },
);

adminSubscriptionsRoutes.patch(
  '/plans/:id/status',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const id = c.req.param('id');
    const body = z.object({ status: z.enum(['active', 'archived']), reason: z.string().trim().min(10).max(500) }).parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const upd = await tx.query<PlanRow>(
        `UPDATE subscription_plans SET status = $2, updated_at = now() WHERE id = $1 RETURNING ${PLAN_SELECT_COLS}`,
        [id, body.status],
      );
      if (!upd.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Subscription plan not found');
      const mapped = mapPlanRow(upd.rows[0]);
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_plan_status_changed',
        entityType: 'subscription_plan',
        entityId: id,
        reason: body.reason,
        afterJson: { code: mapped.code, status: mapped.status },
        requestId,
      });
      return mapped;
    });
    return c.json({ data: dto }, 200);
  },
);

adminSubscriptionsRoutes.delete(
  '/plans/:id',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 30),
  async (c) => {
    const auth = c.get('auth');
    const id = c.req.param('id');
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid subscription plan ID');
    }
    const input = deleteSubscriptionPlanSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const result = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const planRes = await tx.query<PlanRow>(
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE id = $1 LIMIT 1`,
        [id],
      );
      if (!planRes.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Subscription plan not found');
      }
      const targetPlan = mapPlanRow(planRes.rows[0]);

      const assignedRes = await tx.query<{
        id: string;
        organization_id: string;
        status: string;
        billing_period: 'monthly' | 'annual';
        selected_branch_count: number;
      }>(
        `SELECT id, organization_id, status, billing_period, selected_branch_count
           FROM organization_subscriptions
          WHERE plan_id = $1`,
        [id],
      );
      const assignedRows = assignedRes.rows;

      if (assignedRows.length > 0) {
        if (!input.reassignToPlanId) {
          throw new AppError(
            409,
            'PLAN_IN_USE',
            `${assignedRows.length} organization(s) currently use "${targetPlan.name}". Select a replacement plan to migrate them before deleting.`,
          );
        }
        if (input.reassignToPlanId === id) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Replacement plan must be different from the plan being deleted',
          );
        }
        const replacementRes = await tx.query<PlanRow>(
          `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE id = $1 AND status = 'active' LIMIT 1`,
          [input.reassignToPlanId],
        );
        if (!replacementRes.rows[0]) {
          throw new AppError(404, 'NOT_FOUND', 'Replacement active subscription plan not found');
        }
        const replacementPlan = mapPlanRow(replacementRes.rows[0]);

        await tx.query(
          `UPDATE organization_subscriptions
              SET plan_id = $2,
                  updated_by = $3,
                  updated_at = now()
            WHERE plan_id = $1`,
          [id, input.reassignToPlanId, auth.userId],
        );

        for (const row of assignedRows) {
          await recordSubscriptionHistory(tx, {
            organizationId: row.organization_id,
            subscriptionId: row.id,
            eventType: 'plan_migrated_on_delete',
            fromPlanCode: targetPlan.code,
            toPlanCode: replacementPlan.code,
            fromStatus: row.status as never,
            toStatus: row.status as never,
            billingPeriod: row.billing_period,
            branchCount: row.selected_branch_count,
            reason: input.reason,
            actorUserId: auth.userId,
          });
        }
      }

      await tx.query(`DELETE FROM subscription_plans WHERE id = $1`, [id]);

      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_plan_deleted',
        entityType: 'subscription_plan',
        entityId: id,
        reason: input.reason,
        beforeJson: {
          code: targetPlan.code,
          name: targetPlan.name,
          monthlyPriceCentavos: targetPlan.monthlyPriceCentavos,
          annualPriceCentavos: targetPlan.annualPriceCentavos,
          status: targetPlan.status,
        },
        afterJson: {
          reassignedOrganizations: assignedRows.length,
          reassignToPlanId: input.reassignToPlanId ?? null,
        },
        requestId,
      });

      return {
        deletedId: id,
        code: targetPlan.code,
        reassignedOrganizations: assignedRows.length,
      };
    });

    return c.json({ data: result }, 200);
  },
);

adminSubscriptionsRoutes.get(
  '/addons',
  requireAdminPermission('subscriptions.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        name: string;
        description: string | null;
        addon_type: SubscriptionAddonDto['addonType'];
        unit_quantity: number;
        monthly_price_centavos: string | null;
        currency_code: string;
        billing_frequency: SubscriptionAddonDto['billingFrequency'];
        eligible_plan_codes_json: string[];
        annual_discount_eligible: boolean;
        is_proposed_default: boolean;
        status: SubscriptionAddonDto['status'];
      }>(`SELECT * FROM subscription_addons ORDER BY code ASC`);
      return res.rows.map(
        (r): SubscriptionAddonDto => ({
          id: r.id,
          code: r.code,
          name: r.name,
          description: r.description,
          addonType: r.addon_type,
          unitQuantity: r.unit_quantity,
          monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
          currencyCode: r.currency_code.trim(),
          billingFrequency: r.billing_frequency,
          eligiblePlanCodes: Array.isArray(r.eligible_plan_codes_json) ? r.eligible_plan_codes_json : [],
          annualDiscountEligible: Boolean(r.annual_discount_eligible),
          isProposedDefault: r.is_proposed_default,
          status: r.status,
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

adminSubscriptionsRoutes.post(
  '/addons',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = upsertSubscriptionAddonSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        name: string;
        description: string | null;
        addon_type: SubscriptionAddonDto['addonType'];
        unit_quantity: number;
        monthly_price_centavos: string | null;
        currency_code: string;
        billing_frequency: SubscriptionAddonDto['billingFrequency'];
        eligible_plan_codes_json: string[];
        annual_discount_eligible: boolean;
        is_proposed_default: boolean;
        status: SubscriptionAddonDto['status'];
      }>(
        `INSERT INTO subscription_addons (
           code, name, description, addon_type, unit_quantity, monthly_price_centavos,
           currency_code, billing_frequency, eligible_plan_codes_json, annual_discount_eligible,
           is_proposed_default, status, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, false, $11, now())
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           addon_type = EXCLUDED.addon_type,
           unit_quantity = EXCLUDED.unit_quantity,
           monthly_price_centavos = EXCLUDED.monthly_price_centavos,
           currency_code = EXCLUDED.currency_code,
           billing_frequency = EXCLUDED.billing_frequency,
           eligible_plan_codes_json = EXCLUDED.eligible_plan_codes_json,
           annual_discount_eligible = EXCLUDED.annual_discount_eligible,
           is_proposed_default = false,
           status = EXCLUDED.status,
           updated_at = now()
         RETURNING *`,
        [
          input.code,
          input.name,
          input.description ?? null,
          input.addonType,
          input.unitQuantity,
          input.monthlyPriceCentavos ?? null,
          input.currencyCode,
          input.billingFrequency,
          JSON.stringify(input.eligiblePlanCodes),
          input.annualDiscountEligible,
          input.status,
        ],
      );
      const r = res.rows[0]!;
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_addon_upserted',
        entityType: 'subscription_addon',
        entityId: r.id,
        reason: input.reason,
        afterJson: { code: r.code, addonType: r.addon_type, annualDiscountEligible: r.annual_discount_eligible },
        requestId,
      });
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        addonType: r.addon_type,
        unitQuantity: r.unit_quantity,
        monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
        currencyCode: r.currency_code.trim(),
        billingFrequency: r.billing_frequency,
        eligiblePlanCodes: Array.isArray(r.eligible_plan_codes_json) ? r.eligible_plan_codes_json : [],
        annualDiscountEligible: Boolean(r.annual_discount_eligible),
        isProposedDefault: r.is_proposed_default,
        status: r.status,
      } satisfies SubscriptionAddonDto;
    });
    return c.json({ data: dto }, 200);
  },
);

adminSubscriptionsRoutes.get(
  '/discounts',
  requireAdminPermission('subscriptions.read'),
  rateLimit('read', 60),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        name: string;
        discount_type: SubscriptionDiscountDto['discountType'];
        value_amount: number;
        max_redemptions: number | null;
        redemption_count: number;
        valid_from: Date | null;
        valid_until: Date | null;
        status: SubscriptionDiscountDto['status'];
      }>(`SELECT * FROM subscription_discounts ORDER BY code ASC`);
      return res.rows.map(
        (r): SubscriptionDiscountDto => ({
          id: r.id,
          code: r.code,
          name: r.name,
          discountType: r.discount_type,
          valueAmount: r.value_amount,
          maxRedemptions: r.max_redemptions,
          redemptionCount: r.redemption_count,
          validFrom: r.valid_from ? new Date(r.valid_from).toISOString() : null,
          validUntil: r.valid_until ? new Date(r.valid_until).toISOString() : null,
          status: r.status,
        }),
      );
    });
    return c.json({ data: rows }, 200);
  },
);

adminSubscriptionsRoutes.post(
  '/discounts',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = upsertSubscriptionDiscountSchema.parse(await c.req.json());

    const dto = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        name: string;
        discount_type: SubscriptionDiscountDto['discountType'];
        value_amount: number;
        max_redemptions: number | null;
        redemption_count: number;
        valid_from: Date | null;
        valid_until: Date | null;
        status: SubscriptionDiscountDto['status'];
      }>(
        `INSERT INTO subscription_discounts (
           code, name, discount_type, value_amount, max_redemptions, valid_from, valid_until, status, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           discount_type = EXCLUDED.discount_type,
           value_amount = EXCLUDED.value_amount,
           max_redemptions = EXCLUDED.max_redemptions,
           valid_from = EXCLUDED.valid_from,
           valid_until = EXCLUDED.valid_until,
           status = EXCLUDED.status,
           updated_at = now()
         RETURNING *`,
        [
          input.code,
          input.name,
          input.discountType,
          input.valueAmount,
          input.maxRedemptions ?? null,
          input.validFrom ?? null,
          input.validUntil ?? null,
          input.status,
        ],
      );
      const r = res.rows[0]!;
      await writeAuditEvent(tx, {
        organizationId: null,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_discount_upserted',
        entityType: 'subscription_discount',
        entityId: r.id,
        reason: input.reason,
        afterJson: { code: r.code, discountType: r.discount_type, valueAmount: r.value_amount },
        requestId,
      });
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        discountType: r.discount_type,
        valueAmount: r.value_amount,
        maxRedemptions: r.max_redemptions,
        redemptionCount: r.redemption_count,
        validFrom: r.valid_from ? new Date(r.valid_from).toISOString() : null,
        validUntil: r.valid_until ? new Date(r.valid_until).toISOString() : null,
        status: r.status,
      } satisfies SubscriptionDiscountDto;
    });
    return c.json({ data: dto }, 200);
  },
);

adminSubscriptionsRoutes.get(
  '/organizations',
  requireAdminPermission('subscriptions.read'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');

    const rows = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const orgsRes = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM organizations ORDER BY created_at DESC LIMIT 100`,
      );
      const out = [];
      for (const org of orgsRes.rows) {
        const sub = await getOrgSubscriptionAndEntitlements(tx, org.id, true);
        out.push({ ...sub, organizationName: org.name });
      }
      return out;
    });

    return c.json({ data: rows }, 200);
  },
);

adminSubscriptionsRoutes.put(
  '/organizations/:orgId',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('orgId');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = assignOrgSubscriptionSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const updated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const prev = await getOrgSubscriptionAndEntitlements(tx, orgId, false).catch(() => null);
      const orgCheck = await tx.query('SELECT id FROM organizations WHERE id = $1 LIMIT 1', [orgId]);
      if (!orgCheck.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

      const planRes = await tx.query<PlanRow>(`SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE id = $1 LIMIT 1`, [
        input.planId,
      ]);
      if (!planRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Subscription plan not found');
      const nextPlan = mapPlanRow(planRes.rows[0]);

      const now = new Date();
      const periodEnd = input.periodDays
        ? new Date(now.getTime() + input.periodDays * 86_400_000)
        : null;
      const graceEnds = input.graceDays
        ? new Date(now.getTime() + input.graceDays * 86_400_000)
        : null;

      await tx.query(
        `INSERT INTO organization_subscriptions (
           organization_id, plan_id, status, billing_period, selected_branch_count, auto_renew,
           current_period_start, current_period_end, grace_ends_at,
           override_quotas_json, override_entitlements_json, updated_by, updated_at
         ) VALUES ($1, $2, $3, $4, $11, $5, now(), $6, $7, $8::jsonb, $9::jsonb, $10, now())
         ON CONFLICT (organization_id) DO UPDATE SET
           plan_id = EXCLUDED.plan_id,
           status = EXCLUDED.status,
           billing_period = EXCLUDED.billing_period,
           selected_branch_count = EXCLUDED.selected_branch_count,
           auto_renew = EXCLUDED.auto_renew,
           current_period_end = COALESCE(EXCLUDED.current_period_end, organization_subscriptions.current_period_end),
           grace_ends_at = COALESCE(EXCLUDED.grace_ends_at, organization_subscriptions.grace_ends_at),
           override_quotas_json = EXCLUDED.override_quotas_json,
           override_entitlements_json = EXCLUDED.override_entitlements_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [
          orgId,
          input.planId,
          input.status,
          input.billingPeriod,
          input.autoRenew,
          periodEnd,
          graceEnds,
          JSON.stringify(input.overrideQuotas ?? {}),
          JSON.stringify(input.overrideEntitlements ?? {}),
          auth.userId,
          input.selectedBranchCount ?? prev?.selectedBranchCount ?? 1,
        ],
      );

      const next = await getOrgSubscriptionAndEntitlements(tx, orgId, true);
      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: next.id,
        eventType: 'admin_updated',
        fromPlanCode: prev?.plan.code ?? null,
        toPlanCode: nextPlan.code,
        fromStatus: prev?.status ?? null,
        toStatus: input.status,
        billingPeriod: input.billingPeriod,
        branchCount: next.selectedBranchCount,
        reason: input.reason,
        actorUserId: auth.userId,
      });

      await writeAuditEvent(tx, {
        organizationId: orgId,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_updated',
        entityType: 'organization_subscription',
        entityId: orgId,
        reason: input.reason,
        afterJson: {
          planCode: nextPlan.code,
          status: input.status,
          overrideQuotas: input.overrideQuotas ?? {},
          overrideEntitlements: input.overrideEntitlements ?? {},
        },
        requestId,
      });

      return next;
    });

    return c.json({ data: updated }, 200);
  },
);

/**
 * Super Admin manual payment confirmation & subscription activation.
 * Locks the pricing snapshot and sets 12-month price lock for annual terms.
 */
adminSubscriptionsRoutes.post(
  '/organizations/:orgId/activate',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('orgId');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = activateOrgSubscriptionSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const activated = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const prev = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      const billingPeriod = input.billingPeriod ?? prev.billingPeriod;
      const branchCount = input.selectedBranchCount ?? prev.selectedBranchCount;

      const quote = calculateSubscriptionQuote({
        monthlyBaseCentavos: prev.plan.monthlyPriceCentavos,
        annualBaseCentavos: prev.plan.annualPriceCentavos,
        includedBranches: prev.plan.includedBranches,
        extraBranchMonthlyCentavos: prev.plan.additionalBranchPriceCentavos,
        extraBranchAnnualCentavos: prev.plan.additionalBranchAnnualCentavos,
        billingPeriod,
        branchCount,
        currencyCode: prev.plan.currencyCode,
      });

      const now = new Date();
      const termDays = billingPeriod === 'annual' ? 365 : 30;
      const periodEnd = new Date(now.getTime() + termDays * 86_400_000);
      const priceLockedUntil = billingPeriod === 'annual' ? periodEnd : null;
      const snapshot = {
        ...quote,
        planCode: prev.plan.code,
        planName: prev.plan.name,
        confirmedAmountCentavos: input.amountCentavos,
        paymentReference: input.paymentReference,
        activatedAt: now.toISOString(),
      };

      await tx.query(
        `UPDATE organization_subscriptions
            SET status = 'active',
                billing_period = $2,
                selected_branch_count = $3,
                pricing_snapshot_json = $4::jsonb,
                current_period_start = $5,
                current_period_end = $6,
                price_locked_until = $7,
                activated_at = $5,
                activated_by = $8,
                updated_by = $8,
                updated_at = now()
          WHERE id = $1`,
        [
          prev.id,
          billingPeriod,
          branchCount,
          JSON.stringify(snapshot),
          now,
          periodEnd,
          priceLockedUntil,
          auth.userId,
        ],
      );

      await billingProvider.recordEntry(tx, {
        organizationId: orgId,
        subscriptionId: prev.id,
        recordType: 'payment',
        amountCentavos: input.amountCentavos,
        currencyCode: prev.plan.currencyCode,
        status: 'paid',
        paymentMethod: 'manual_transfer',
        externalRef: input.paymentReference,
        notes: `Manual payment confirmed by Super Admin: ${input.reason}`,
        periodStart: now,
        periodEnd,
        priceVersion: prev.plan.priceVersion ?? 1,
        recordedBy: auth.userId,
      });

      await recordSubscriptionHistory(tx, {
        organizationId: orgId,
        subscriptionId: prev.id,
        eventType: 'activated',
        fromPlanCode: prev.plan.code,
        toPlanCode: prev.plan.code,
        fromStatus: prev.status,
        toStatus: 'active',
        billingPeriod,
        branchCount,
        pricingSnapshot: snapshot,
        reason: input.reason,
        actorUserId: auth.userId,
      });

      await writeAuditEvent(tx, {
        organizationId: orgId,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_activated',
        entityType: 'organization_subscription',
        entityId: prev.id,
        reason: input.reason,
        afterJson: snapshot,
        requestId,
      });

      return getOrgSubscriptionAndEntitlements(tx, orgId, true);
    });

    return c.json({ data: activated }, 200);
  },
);

adminSubscriptionsRoutes.post(
  '/organizations/:orgId/addons',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('orgId');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = grantOrgAddonSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const id = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO organization_addons (organization_id, addon_id, quantity, expires_at, granted_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [orgId, input.addonId, input.quantity, input.expiresAt ?? null, auth.userId],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.org_addon_granted',
        entityType: 'organization_addon',
        entityId: ins.rows[0]!.id,
        reason: input.reason,
        afterJson: { addonId: input.addonId, quantity: input.quantity },
        requestId,
      });
      return ins.rows[0]!.id;
    });

    return c.json({ data: { id } }, 201);
  },
);

adminSubscriptionsRoutes.post(
  '/organizations/:orgId/billing',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('admin_write', 40),
  async (c) => {
    const auth = c.get('auth');
    const orgId = c.req.param('orgId');
    if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid organization ID');
    }
    const input = recordSubscriptionBillingSchema.parse(await c.req.json());
    const db = c.get('db');
    const requestId = c.get('requestId');

    const recordId = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
      const billed = await billingProvider.recordEntry(tx, {
        organizationId: orgId,
        subscriptionId: sub.id,
        recordType: input.recordType,
        amountCentavos: input.amountCentavos,
        currencyCode: input.currencyCode,
        status: input.status,
        externalRef: input.externalRef ?? null,
        notes: input.notes ?? null,
        priceVersion: sub.plan.priceVersion ?? 1,
        recordedBy: auth.userId,
      });
      await writeAuditEvent(tx, {
        organizationId: orgId,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_billing_recorded',
        entityType: 'subscription_billing_record',
        entityId: billed.recordId,
        afterJson: {
          recordType: input.recordType,
          amountCentavos: input.amountCentavos,
          status: input.status,
          invoiceNumber: billed.invoiceNumber,
          receiptNumber: billed.receiptNumber,
        },
        requestId,
      });
      return billed.recordId;
    });

    return c.json({ data: { id: recordId } }, 201);
  },
);
