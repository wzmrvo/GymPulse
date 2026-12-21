import {
  assignOrgSubscriptionSchema,
  grantOrgAddonSchema,
  recordSubscriptionBillingSchema,
  upsertSubscriptionAddonSchema,
  upsertSubscriptionDiscountSchema,
  upsertSubscriptionPlanSchema,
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
import { requireAdminPermission, writeAuditEvent } from '../administration/index.js';
import {
  getOrgSubscriptionAndEntitlements,
  mapPlanRow,
  PLAN_SELECT_COLS,
  type PlanRow,
} from './subscriptions.service.js';

export const subscriptionRoutes = new Hono<AppEnv>();
export const adminSubscriptionsRoutes = new Hono<AppEnv>();

// Tenant routes (/api/v1/subscription)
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
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE status = 'active' ORDER BY name ASC`,
      );
      return {
        subscription: sub,
        availablePlans: plansRes.rows.map(mapPlanRow),
      };
    });

    return c.json({ data }, 200);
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

// Super Admin routes (/api/v1/admin/subscriptions) — delegated RBAC enforced!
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
        `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans ORDER BY code ASC`,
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
  rateLimit('auth', 30),
  async (c) => {
    const auth = c.get('auth');
    const db = c.get('db');
    const requestId = c.get('requestId');
    const input = upsertSubscriptionPlanSchema.parse(await c.req.json());

    const saved = await db.withSuperAdminPlatformTx(auth.userId, async (tx) => {
      const res = await tx.query<PlanRow>(
        `INSERT INTO subscription_plans (
           code, name, description, monthly_price_centavos, annual_price_centavos,
           additional_branch_price_centavos, currency_code, max_branches, max_staff,
           max_storage_mb, max_members, analytics_tier, support_level, grandfather_existing,
           entitlements_json, trial_days, is_proposed_default, status, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, false, $17, now())
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           monthly_price_centavos = EXCLUDED.monthly_price_centavos,
           annual_price_centavos = EXCLUDED.annual_price_centavos,
           additional_branch_price_centavos = EXCLUDED.additional_branch_price_centavos,
           currency_code = EXCLUDED.currency_code,
           max_branches = EXCLUDED.max_branches,
           max_staff = EXCLUDED.max_staff,
           max_storage_mb = EXCLUDED.max_storage_mb,
           max_members = EXCLUDED.max_members,
           analytics_tier = EXCLUDED.analytics_tier,
           support_level = EXCLUDED.support_level,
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
          input.currencyCode,
          input.maxBranches ?? null,
          input.maxStaff ?? null,
          input.maxStorageMb ?? null,
          input.maxMembers ?? null,
          input.analyticsTier,
          input.supportLevel,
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
          maxBranches: dto.maxBranches,
          maxStaff: dto.maxStaff,
          maxStorageMb: dto.maxStorageMb,
          maxMembers: dto.maxMembers,
        },
        requestId,
      });
      return dto;
    });

    return c.json({ data: saved }, 200);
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
        addon_type: SubscriptionAddonDto['addonType'];
        unit_quantity: number;
        monthly_price_centavos: string | null;
        currency_code: string;
        is_proposed_default: boolean;
        status: SubscriptionAddonDto['status'];
      }>(`SELECT * FROM subscription_addons ORDER BY code ASC`);
      return res.rows.map(
        (r): SubscriptionAddonDto => ({
          id: r.id,
          code: r.code,
          name: r.name,
          addonType: r.addon_type,
          unitQuantity: r.unit_quantity,
          monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
          currencyCode: r.currency_code.trim(),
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
  rateLimit('auth', 30),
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
        addon_type: SubscriptionAddonDto['addonType'];
        unit_quantity: number;
        monthly_price_centavos: string | null;
        currency_code: string;
        is_proposed_default: boolean;
        status: SubscriptionAddonDto['status'];
      }>(
        `INSERT INTO subscription_addons (
           code, name, addon_type, unit_quantity, monthly_price_centavos, currency_code, is_proposed_default, status, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, false, $7, now())
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           addon_type = EXCLUDED.addon_type,
           unit_quantity = EXCLUDED.unit_quantity,
           monthly_price_centavos = EXCLUDED.monthly_price_centavos,
           currency_code = EXCLUDED.currency_code,
           is_proposed_default = false,
           status = EXCLUDED.status,
           updated_at = now()
         RETURNING *`,
        [
          input.code,
          input.name,
          input.addonType,
          input.unitQuantity,
          input.monthlyPriceCentavos ?? null,
          input.currencyCode,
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
        afterJson: { code: r.code, addonType: r.addon_type, unitQuantity: r.unit_quantity },
        requestId,
      });
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        addonType: r.addon_type,
        unitQuantity: r.unit_quantity,
        monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
        currencyCode: r.currency_code.trim(),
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
  rateLimit('auth', 30),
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
  rateLimit('auth', 30),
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
      const orgCheck = await tx.query('SELECT id FROM organizations WHERE id = $1 LIMIT 1', [orgId]);
      if (!orgCheck.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

      const planCheck = await tx.query('SELECT id FROM subscription_plans WHERE id = $1 LIMIT 1', [
        input.planId,
      ]);
      if (!planCheck.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Subscription plan not found');

      const now = new Date();
      const periodEnd = input.periodDays
        ? new Date(now.getTime() + input.periodDays * 86_400_000)
        : null;
      const graceEnds = input.graceDays
        ? new Date(now.getTime() + input.graceDays * 86_400_000)
        : null;

      await tx.query(
        `INSERT INTO organization_subscriptions (
           organization_id, plan_id, status, billing_period, auto_renew,
           current_period_start, current_period_end, grace_ends_at,
           override_quotas_json, override_entitlements_json, updated_by, updated_at
         ) VALUES ($1, $2, $3, $4, $5, now(), $6, $7, $8::jsonb, $9::jsonb, $10, now())
         ON CONFLICT (organization_id) DO UPDATE SET
           plan_id = EXCLUDED.plan_id,
           status = EXCLUDED.status,
           billing_period = EXCLUDED.billing_period,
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
        ],
      );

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
          planId: input.planId,
          status: input.status,
          overrideQuotas: input.overrideQuotas ?? {},
          overrideEntitlements: input.overrideEntitlements ?? {},
        },
        requestId,
      });

      return getOrgSubscriptionAndEntitlements(tx, orgId, true);
    });

    return c.json({ data: updated }, 200);
  },
);

adminSubscriptionsRoutes.post(
  '/organizations/:orgId/addons',
  requireAdminPermission('subscriptions.write'),
  requireCsrf,
  rateLimit('auth', 30),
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
  rateLimit('auth', 30),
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
      const res = await tx.query<{ id: string }>(
        `INSERT INTO subscription_billing_records (
           organization_id, subscription_id, record_type, amount_centavos,
           currency_code, status, provider_name, external_ref, notes, recorded_by
         ) VALUES ($1, $2, $3, $4, $5, $6, 'manual_placeholder', $7, $8, $9)
         RETURNING id`,
        [
          orgId,
          sub.id,
          input.recordType,
          input.amountCentavos,
          input.currencyCode,
          input.status,
          input.externalRef ?? null,
          input.notes ?? null,
          auth.userId,
        ],
      );
      await writeAuditEvent(tx, {
        organizationId: orgId,
        isPlatformEvent: true,
        actorUserId: auth.userId,
        actorRole: 'super_admin',
        action: 'super_admin.subscription_billing_recorded',
        entityType: 'subscription_billing_record',
        entityId: res.rows[0]!.id,
        afterJson: { recordType: input.recordType, amountCentavos: input.amountCentavos, status: input.status },
        requestId,
      });
      return res.rows[0]!.id;
    });

    return c.json({ data: { id: recordId } }, 201);
  },
);
