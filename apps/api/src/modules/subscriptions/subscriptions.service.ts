import type {
  OrganizationSubscriptionDto,
  QuotaUsageDto,
  SubscriptionBillingRecordDto,
  SubscriptionHistoryDto,
  SubscriptionPlanDto,
  SubscriptionStatus,
} from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { getConfig } from '../administration/index.js';

export interface PlanRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthly_price_centavos: string | null;
  annual_price_centavos: string | null;
  additional_branch_price_centavos: string | null;
  additional_branch_annual_centavos: string | null;
  currency_code: string;
  included_branches: number;
  max_branches: number | null;
  max_staff: number | null;
  max_storage_mb: number | null;
  max_members: number | null;
  analytics_tier: string;
  support_level: string;
  support_sla_label: string | null;
  sms_monthly_allowance: number | null;
  max_custom_roles: number | null;
  max_active_promo_codes: number | null;
  max_winback_automations: number | null;
  audit_log_retention_days: number | null;
  badge_label: string | null;
  badge_color: string | null;
  badge_public_visible: boolean;
  display_order: number;
  is_primary_tier: boolean;
  pricing_status: 'provisional' | 'approved';
  grandfather_existing: boolean;
  entitlements_json: Record<string, boolean> | null;
  trial_days: number;
  is_proposed_default: boolean;
  status: SubscriptionPlanDto['status'];
  updated_at: Date;
}

export const PLAN_SELECT_COLS = `
  id, code, name, description, monthly_price_centavos, annual_price_centavos,
  additional_branch_price_centavos, additional_branch_annual_centavos, currency_code,
  included_branches, max_branches, max_staff, max_storage_mb, max_members,
  analytics_tier, support_level, support_sla_label, sms_monthly_allowance,
  max_custom_roles, max_active_promo_codes, max_winback_automations,
  audit_log_retention_days, badge_label, badge_color, badge_public_visible,
  display_order, is_primary_tier, pricing_status, grandfather_existing,
  entitlements_json, trial_days, is_proposed_default, status, updated_at
`;

export function mapPlanRow(r: PlanRow): SubscriptionPlanDto {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    monthlyPriceCentavos: r.monthly_price_centavos !== null ? Number(r.monthly_price_centavos) : null,
    annualPriceCentavos: r.annual_price_centavos !== null ? Number(r.annual_price_centavos) : null,
    additionalBranchPriceCentavos:
      r.additional_branch_price_centavos !== null ? Number(r.additional_branch_price_centavos) : null,
    additionalBranchAnnualCentavos:
      r.additional_branch_annual_centavos !== null ? Number(r.additional_branch_annual_centavos) : null,
    currencyCode: r.currency_code.trim(),
    includedBranches: r.included_branches ?? 1,
    maxBranches: r.max_branches,
    maxStaff: r.max_staff,
    maxStorageMb: r.max_storage_mb,
    maxMembers: r.max_members,
    analyticsTier: r.analytics_tier ?? 'standard',
    supportLevel: r.support_level ?? 'standard',
    supportSlaLabel: r.support_sla_label ?? null,
    smsMonthlyAllowance: r.sms_monthly_allowance ?? null,
    maxCustomRoles: r.max_custom_roles ?? null,
    maxActivePromoCodes: r.max_active_promo_codes ?? null,
    maxWinbackAutomations: r.max_winback_automations ?? null,
    auditLogRetentionDays: r.audit_log_retention_days ?? null,
    badgeLabel: r.badge_label ?? r.name,
    badgeColor: r.badge_color ?? '#0066FF',
    badgePublicVisible: Boolean(r.badge_public_visible),
    displayOrder: r.display_order ?? 10,
    isPrimaryTier: Boolean(r.is_primary_tier),
    pricingStatus: r.pricing_status ?? 'provisional',
    grandfatherExisting: Boolean(r.grandfather_existing),
    entitlements: r.entitlements_json ?? {},
    trialDays: r.trial_days,
    isProposedDefault: r.is_proposed_default,
    status: r.status,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function recordSubscriptionHistory(
  tx: DbQueryClient,
  args: {
    organizationId: string;
    subscriptionId: string;
    eventType: string;
    fromPlanCode?: string | null;
    toPlanCode?: string | null;
    fromStatus?: string | null;
    toStatus?: string | null;
    billingPeriod?: string | null;
    branchCount?: number | null;
    pricingSnapshot?: Record<string, unknown>;
    reason?: string | null;
    actorUserId?: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO subscription_history (
       organization_id, subscription_id, event_type, from_plan_code, to_plan_code,
       from_status, to_status, billing_period, branch_count, pricing_snapshot_json,
       reason, actor_user_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
    [
      args.organizationId,
      args.subscriptionId,
      args.eventType,
      args.fromPlanCode ?? null,
      args.toPlanCode ?? null,
      args.fromStatus ?? null,
      args.toStatus ?? null,
      args.billingPeriod ?? null,
      args.branchCount ?? null,
      JSON.stringify(args.pricingSnapshot ?? {}),
      args.reason ?? null,
      args.actorUserId ?? null,
    ],
  );
}

export async function ensureOrgSubscription(
  tx: DbQueryClient,
  orgId: string,
): Promise<{
  id: string;
  plan_id: string;
  status: SubscriptionStatus;
  billing_period: 'monthly' | 'annual';
  selected_branch_count: number;
  pricing_snapshot_json: Record<string, unknown>;
  price_locked_until: Date | null;
  activated_at: Date | null;
  trial_ends_at: Date | null;
  current_period_start: Date | null;
  current_period_end: Date | null;
  grace_ends_at: Date | null;
  auto_renew: boolean;
  override_quotas_json: Record<string, number | null>;
  override_entitlements_json: Record<string, boolean>;
  updated_at: Date;
}> {
  const existing = await tx.query<{
    id: string;
    plan_id: string;
    status: SubscriptionStatus;
    billing_period: 'monthly' | 'annual';
    selected_branch_count: number;
    pricing_snapshot_json: Record<string, unknown>;
    price_locked_until: Date | null;
    activated_at: Date | null;
    trial_ends_at: Date | null;
    current_period_start: Date | null;
    current_period_end: Date | null;
    grace_ends_at: Date | null;
    auto_renew: boolean;
    override_quotas_json: Record<string, number | null>;
    override_entitlements_json: Record<string, boolean>;
    updated_at: Date;
  }>(
    `SELECT id, plan_id, status, billing_period, selected_branch_count,
            pricing_snapshot_json, price_locked_until, activated_at,
            trial_ends_at, current_period_start, current_period_end,
            grace_ends_at, auto_renew, override_quotas_json,
            override_entitlements_json, updated_at
       FROM organization_subscriptions
      WHERE organization_id = $1
      LIMIT 1`,
    [orgId],
  );
  if (existing.rows[0]) return existing.rows[0];

  // Default 30-day higher-tier trial (D-015 proposal) when no explicit plan was selected.
  const defaultPlanRes = await tx.query<{ id: string; code: string; trial_days: number }>(
    `SELECT id, code, trial_days FROM subscription_plans WHERE code = 'enterprise' AND status = 'active' LIMIT 1`,
  );
  let defaultPlan = defaultPlanRes.rows[0];
  if (!defaultPlan) {
    const fallbackRes = await tx.query<{ id: string; code: string; trial_days: number }>(
      `SELECT id, code, trial_days FROM subscription_plans WHERE status = 'active' ORDER BY display_order ASC LIMIT 1`,
    );
    defaultPlan = fallbackRes.rows[0];
  }
  if (!defaultPlan) {
    throw new AppError(500, 'SUBSCRIPTION_CONFIG_MISSING', 'Default subscription plan is missing');
  }
  const subPolicy = await getConfig<{ defaultTrialDays?: number }>(tx, 'subscriptions.policy', {
    defaultTrialDays: defaultPlan.trial_days,
  });
  const trialDays = subPolicy.defaultTrialDays ?? defaultPlan.trial_days;
  const trialEnds = new Date(Date.now() + trialDays * 86_400_000);
  const ins = await tx.query<{
    id: string;
    plan_id: string;
    status: SubscriptionStatus;
    billing_period: 'monthly' | 'annual';
    selected_branch_count: number;
    pricing_snapshot_json: Record<string, unknown>;
    price_locked_until: Date | null;
    activated_at: Date | null;
    trial_ends_at: Date | null;
    current_period_start: Date | null;
    current_period_end: Date | null;
    grace_ends_at: Date | null;
    auto_renew: boolean;
    override_quotas_json: Record<string, number | null>;
    override_entitlements_json: Record<string, boolean>;
    updated_at: Date;
  }>(
    `INSERT INTO organization_subscriptions (
       organization_id, plan_id, status, billing_period, selected_branch_count,
       trial_ends_at, current_period_start, auto_renew
     ) VALUES ($1, $2, 'trialing', 'monthly', 1, $3, now(), false)
     ON CONFLICT (organization_id) DO UPDATE SET organization_id = EXCLUDED.organization_id
     RETURNING id, plan_id, status, billing_period, selected_branch_count,
               pricing_snapshot_json, price_locked_until, activated_at,
               trial_ends_at, current_period_start, current_period_end,
               grace_ends_at, auto_renew, override_quotas_json,
               override_entitlements_json, updated_at`,
    [orgId, defaultPlan.id, trialEnds],
  );
  return ins.rows[0]!;
}

export async function getOrgSubscriptionAndEntitlements(
  tx: DbQueryClient,
  orgId: string,
  includeBilling = true,
): Promise<OrganizationSubscriptionDto> {
  const sub = await ensureOrgSubscription(tx, orgId);
  const planRes = await tx.query<PlanRow>(
    `SELECT ${PLAN_SELECT_COLS} FROM subscription_plans WHERE id = $1 LIMIT 1`,
    [sub.plan_id],
  );
  const plan = mapPlanRow(planRes.rows[0]!);

  const overrideQuotas = sub.override_quotas_json ?? {};
  const overrideEntitlements = sub.override_entitlements_json ?? {};

  const addonsRes = await tx.query<{ addon_type: string; bonus: string }>(
    `SELECT sa.addon_type, COALESCE(sum(oa.quantity * sa.unit_quantity), 0)::text AS bonus
       FROM organization_addons oa
       JOIN subscription_addons sa ON sa.id = oa.addon_id
      WHERE oa.organization_id = $1
        AND oa.status = 'active'
        AND oa.effective_from <= now()
        AND (oa.expires_at IS NULL OR oa.expires_at > now())
      GROUP BY sa.addon_type`,
    [orgId],
  );
  const bonusMap = new Map(addonsRes.rows.map((r) => [r.addon_type, Number(r.bonus)]));

  const branchUsedRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM branches WHERE organization_id = $1 AND status = 'active'`,
    [orgId],
  );
  const staffUsedRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM organization_memberships WHERE organization_id = $1 AND status = 'active'`,
    [orgId],
  );
  const memberUsedRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM members WHERE organization_id = $1 AND status = 'active'`,
    [orgId],
  );
  const storageUsedRes = await tx.query<{ bytes: string }>(
    `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes FROM stored_files WHERE organization_id = $1 AND deleted_at IS NULL`,
    [orgId],
  );

  const baseBranches =
    overrideQuotas.maxBranches !== undefined
      ? overrideQuotas.maxBranches
      : plan.maxBranches !== null
        ? plan.maxBranches
        : plan.code === 'multi_branch' || sub.status !== 'trialing' || sub.selected_branch_count > 1
          ? Math.max(1, sub.selected_branch_count)
          : null;
  const baseStaff =
    overrideQuotas.maxStaff !== undefined ? overrideQuotas.maxStaff : plan.maxStaff;
  const baseStorageMb =
    overrideQuotas.maxStorageMb !== undefined ? overrideQuotas.maxStorageMb : plan.maxStorageMb;
  const baseMembers =
    overrideQuotas.maxMembers !== undefined ? overrideQuotas.maxMembers : plan.maxMembers;

  const maxBranches = baseBranches !== null ? baseBranches + (bonusMap.get('extra_branch') ?? 0) : null;
  const maxStaff = baseStaff !== null ? baseStaff + (bonusMap.get('extra_staff') ?? 0) : null;
  const maxStorageMb =
    baseStorageMb !== null ? baseStorageMb + (bonusMap.get('extra_storage_mb') ?? 0) : null;

  const storageUsedMb =
    Math.round((Number(storageUsedRes.rows[0]?.bytes ?? '0') / (1024 * 1024)) * 100) / 100;

  const thresholds = await getConfig<{
    warningPct: number;
    criticalPct: number;
    blockUploadsOnCritical: boolean;
  }>(tx, 'storage.thresholds', {
    warningPct: 80,
    criticalPct: 95,
    blockUploadsOnCritical: false,
  });

  let storageAlertLevel: 'ok' | 'warning' | 'critical' = 'ok';
  if (maxStorageMb !== null && maxStorageMb > 0) {
    const pct = (storageUsedMb / maxStorageMb) * 100;
    if (pct >= thresholds.criticalPct) storageAlertLevel = 'critical';
    else if (pct >= thresholds.warningPct) storageAlertLevel = 'warning';
  }

  const usage: QuotaUsageDto = {
    branches: { used: Number(branchUsedRes.rows[0]?.cnt ?? '0'), limit: maxBranches },
    staff: { used: Number(staffUsedRes.rows[0]?.cnt ?? '0'), limit: maxStaff },
    members: { used: Number(memberUsedRes.rows[0]?.cnt ?? '0'), limit: baseMembers },
    storageMb: { used: storageUsedMb, limit: maxStorageMb },
    storageAlertLevel,
  };

  let billingRecords: SubscriptionBillingRecordDto[] = [];
  let history: SubscriptionHistoryDto[] = [];
  if (includeBilling) {
    const billRes = await tx.query<{
      id: string;
      organization_id: string;
      subscription_id: string;
      record_type: SubscriptionBillingRecordDto['recordType'];
      amount_centavos: string;
      currency_code: string;
      status: SubscriptionBillingRecordDto['status'];
      provider_name: string;
      external_ref: string | null;
      notes: string | null;
      recorded_at: Date;
    }>(
      `SELECT id, organization_id, subscription_id, record_type, amount_centavos::text,
              currency_code, status, provider_name, external_ref, notes, recorded_at
         FROM subscription_billing_records
        WHERE organization_id = $1
        ORDER BY recorded_at DESC
        LIMIT 30`,
      [orgId],
    );
    billingRecords = billRes.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      subscriptionId: r.subscription_id,
      recordType: r.record_type,
      amountCentavos: Number(r.amount_centavos),
      currencyCode: r.currency_code.trim(),
      status: r.status,
      providerName: r.provider_name,
      externalRef: r.external_ref,
      notes: r.notes,
      recordedAt: new Date(r.recorded_at).toISOString(),
    }));

    const histRes = await tx.query<{
      id: string;
      event_type: string;
      from_plan_code: string | null;
      to_plan_code: string | null;
      from_status: string | null;
      to_status: string | null;
      billing_period: string | null;
      branch_count: number | null;
      pricing_snapshot_json: Record<string, unknown>;
      reason: string | null;
      created_at: Date;
    }>(
      `SELECT id, event_type, from_plan_code, to_plan_code, from_status, to_status,
              billing_period, branch_count, pricing_snapshot_json, reason, created_at
         FROM subscription_history
        WHERE organization_id = $1
        ORDER BY created_at DESC
        LIMIT 20`,
      [orgId],
    );
    history = histRes.rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      fromPlanCode: r.from_plan_code,
      toPlanCode: r.to_plan_code,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      billingPeriod: r.billing_period,
      branchCount: r.branch_count,
      pricingSnapshot: r.pricing_snapshot_json ?? {},
      reason: r.reason,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  return {
    id: sub.id,
    organizationId: orgId,
    plan,
    status: sub.status,
    billingPeriod: sub.billing_period,
    selectedBranchCount: sub.selected_branch_count ?? 1,
    pricingSnapshot: sub.pricing_snapshot_json ?? {},
    priceLockedUntil: sub.price_locked_until ? new Date(sub.price_locked_until).toISOString() : null,
    activatedAt: sub.activated_at ? new Date(sub.activated_at).toISOString() : null,
    trialEndsAt: sub.trial_ends_at ? new Date(sub.trial_ends_at).toISOString() : null,
    currentPeriodStart: sub.current_period_start ? new Date(sub.current_period_start).toISOString() : null,
    currentPeriodEnd: sub.current_period_end ? new Date(sub.current_period_end).toISOString() : null,
    graceEndsAt: sub.grace_ends_at ? new Date(sub.grace_ends_at).toISOString() : null,
    autoRenew: sub.auto_renew,
    overrideQuotas,
    overrideEntitlements,
    effectiveEntitlements: { ...plan.entitlements, ...overrideEntitlements },
    usage,
    billingRecords,
    history,
    updatedAt: new Date(sub.updated_at).toISOString(),
  };
}

export async function assertBranchQuota(tx: DbQueryClient, orgId: string): Promise<void> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const limit = sub.usage.branches.limit;
  if (limit !== null && sub.usage.branches.used >= limit) {
    throw new AppError(
      403,
      'QUOTA_EXCEEDED',
      `Active branch limit reached (${sub.usage.branches.used}/${limit}) for your ${sub.plan.name} plan. Upgrade to Multi-Branch or Enterprise to add more branches.`,
    );
  }
}

export async function assertStaffQuota(tx: DbQueryClient, orgId: string): Promise<void> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const limit = sub.usage.staff.limit;
  if (limit !== null && sub.usage.staff.used >= limit) {
    throw new AppError(
      403,
      'QUOTA_EXCEEDED',
      `Active staff limit reached (${sub.usage.staff.used}/${limit}) for your current subscription plan.`,
    );
  }
}

export async function assertMemberQuota(tx: DbQueryClient, orgId: string): Promise<void> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const limit = sub.usage.members.limit;
  if (limit !== null && sub.usage.members.used >= limit) {
    throw new AppError(
      403,
      'QUOTA_EXCEEDED',
      `Active member limit reached (${sub.usage.members.used}/${limit}) for your current subscription plan.`,
    );
  }
}

export async function assertStorageQuota(
  tx: DbQueryClient,
  orgId: string,
  incomingBytes: number,
): Promise<void> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const thresholds = await getConfig<{ blockUploadsOnCritical: boolean }> (
    tx,
    'storage.thresholds',
    { blockUploadsOnCritical: false },
  );
  if (thresholds.blockUploadsOnCritical && sub.usage.storageAlertLevel === 'critical') {
    throw new AppError(
      403,
      'STORAGE_QUOTA_EXCEEDED',
      'Uploads are temporarily blocked because your organization reached the critical storage threshold.',
    );
  }
  const limitMb = sub.usage.storageMb.limit;
  if (limitMb !== null) {
    const projectedMb = sub.usage.storageMb.used + incomingBytes / (1024 * 1024);
    if (projectedMb > limitMb) {
      throw new AppError(
        403,
        'STORAGE_QUOTA_EXCEEDED',
        `Storage limit (${limitMb} MB) would be exceeded. Free up temporary files or upgrade your plan.`,
      );
    }
  }
}

export async function assertFeatureEntitlement(
  tx: DbQueryClient,
  orgId: string,
  featureKey: string,
): Promise<void> {
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  if (sub.effectiveEntitlements[featureKey] === false) {
    throw new AppError(
      403,
      'FEATURE_NOT_ENTITLED',
      `Feature "${featureKey}" is not enabled on your organization's ${sub.plan.name} plan.`,
    );
  }
}
