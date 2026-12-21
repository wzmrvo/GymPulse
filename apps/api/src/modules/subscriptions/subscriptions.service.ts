import type {
  OrganizationSubscriptionDto,
  QuotaUsageDto,
  SubscriptionBillingRecordDto,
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
  currency_code: string;
  max_branches: number | null;
  max_staff: number | null;
  max_storage_mb: number | null;
  max_members: number | null;
  analytics_tier: string;
  support_level: string;
  grandfather_existing: boolean;
  entitlements_json: Record<string, boolean> | null;
  trial_days: number;
  is_proposed_default: boolean;
  status: SubscriptionPlanDto['status'];
  updated_at: Date;
}

export const PLAN_SELECT_COLS = `
  id, code, name, description, monthly_price_centavos, annual_price_centavos,
  additional_branch_price_centavos, currency_code, max_branches, max_staff,
  max_storage_mb, max_members, analytics_tier, support_level, grandfather_existing,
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
    currencyCode: r.currency_code.trim(),
    maxBranches: r.max_branches,
    maxStaff: r.max_staff,
    maxStorageMb: r.max_storage_mb,
    maxMembers: r.max_members,
    analyticsTier: r.analytics_tier ?? 'standard',
    supportLevel: r.support_level ?? 'standard',
    grandfatherExisting: Boolean(r.grandfather_existing),
    entitlements: r.entitlements_json ?? {},
    trialDays: r.trial_days,
    isProposedDefault: r.is_proposed_default,
    status: r.status,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function ensureOrgSubscription(
  tx: DbQueryClient,
  orgId: string,
): Promise<{
  id: string;
  plan_id: string;
  status: SubscriptionStatus;
  billing_period: 'monthly' | 'annual';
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
    trial_ends_at: Date | null;
    current_period_start: Date | null;
    current_period_end: Date | null;
    grace_ends_at: Date | null;
    auto_renew: boolean;
    override_quotas_json: Record<string, number | null>;
    override_entitlements_json: Record<string, boolean>;
    updated_at: Date;
  }>(
    `SELECT id, plan_id, status, billing_period, trial_ends_at, current_period_start,
            current_period_end, grace_ends_at, auto_renew, override_quotas_json,
            override_entitlements_json, updated_at
       FROM organization_subscriptions
      WHERE organization_id = $1
      LIMIT 1`,
    [orgId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const defaultPlanRes = await tx.query<{ id: string; trial_days: number }>(
    `SELECT id, trial_days FROM subscription_plans WHERE code = 'local' LIMIT 1`,
  );
  const defaultPlan = defaultPlanRes.rows[0];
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
       organization_id, plan_id, status, billing_period, trial_ends_at,
       current_period_start, auto_renew
     ) VALUES ($1, $2, 'trialing', 'monthly', $3, now(), false)
     ON CONFLICT (organization_id) DO UPDATE SET organization_id = EXCLUDED.organization_id
     RETURNING id, plan_id, status, billing_period, trial_ends_at, current_period_start,
               current_period_end, grace_ends_at, auto_renew, override_quotas_json,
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
    overrideQuotas.maxBranches !== undefined ? overrideQuotas.maxBranches : plan.maxBranches;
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
  }

  return {
    id: sub.id,
    organizationId: orgId,
    plan,
    status: sub.status,
    billingPeriod: sub.billing_period,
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
      `Active branch limit reached (${sub.usage.branches.used}/${limit}) for your current subscription plan.`,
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
      `Feature "${featureKey}" is not enabled on your organization's subscription plan.`,
    );
  }
}
