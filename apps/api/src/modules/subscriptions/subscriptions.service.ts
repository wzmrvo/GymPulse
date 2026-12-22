import type {
  ActiveMemberCandidate,
  ExtraBranchTier,
  OrganizationSubscriptionDto,
  PerExtraBranchGrowth,
  QuotaUsageDto,
  SubscriptionBillingRecordDto,
  SubscriptionHistoryDto,
  SubscriptionPlanDto,
  SubscriptionStatus,
} from '@gympulse/shared';
import { BYTES_PER_GB, bytesToGb, summarizeActiveMembers } from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { getConfig } from '../administration/index.js';
import { ensureMonthlySmsGrant } from './sms-credits.service.js';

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
  extra_branch_tiers_json: ExtraBranchTier[] | null;
  per_extra_branch_json: PerExtraBranchGrowth | null;
  included_storage_bytes: string | null;
  report_history_months: number | null;
  profile_limit: number | null;
  annual_months_free: number | null;
  price_version: number | null;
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
  audit_log_retention_days, extra_branch_tiers_json, per_extra_branch_json,
  included_storage_bytes, report_history_months, profile_limit,
  annual_months_free, price_version, badge_label, badge_color, badge_public_visible,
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
    extraBranchTiers: Array.isArray(r.extra_branch_tiers_json) ? r.extra_branch_tiers_json : [],
    perExtraBranch: r.per_extra_branch_json ?? { seats: 0, storageBytes: 0, smsCredits: 0 },
    includedStorageBytes: r.included_storage_bytes !== null ? Number(r.included_storage_bytes) : null,
    reportHistoryMonths: r.report_history_months ?? null,
    profileLimit: r.profile_limit ?? null,
    annualMonthsFree: r.annual_months_free ?? 2,
    priceVersion: r.price_version ?? 1,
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

/**
 * Shared v4.1 Active Member evaluation across an organization using the pure
 * `@gympulse/shared` `summarizeActiveMembers()` function + configurable window.
 */
export async function evaluateOrgActiveMembers(tx: DbQueryClient, orgId: string) {
  const policy = await getConfig<{ activeMemberWindowDays?: number }>(tx, 'subscriptions.policy', {
    activeMemberWindowDays: 30,
  });
  const windowDays = Math.max(1, Number(policy.activeMemberWindowDays ?? 30));

  const res = await tx.query<{
    id: string;
    gym_id: string;
    full_name: string;
    status: string;
    deleted_at: Date | null;
    has_valid_membership: boolean;
    has_active_freeze: boolean;
    is_day_pass_only: boolean;
    last_valid_checkin_at: Date | null;
  }>(
    `SELECT m.id, m.gym_id, m.full_name, m.status::text, m.deleted_at,
            EXISTS (
              SELECT 1 FROM member_memberships mm
              JOIN membership_plans mp ON mp.organization_id = mm.organization_id AND mp.id = mm.plan_id
              WHERE mm.organization_id = m.organization_id
                AND mm.member_id = m.id
                AND mm.status = 'active'
                AND mm.current_end_date >= CURRENT_DATE
                AND mp.duration_type <> 'daily'
            ) AS has_valid_membership,
            EXISTS (
              SELECT 1 FROM membership_freezes mf
              JOIN member_memberships mmf ON mmf.organization_id = mf.organization_id AND mmf.id = mf.member_membership_id
              WHERE mf.organization_id = m.organization_id
                AND mmf.member_id = m.id
                AND mf.status = 'active'
                AND CURRENT_DATE BETWEEN mf.start_date AND mf.planned_end_date
            ) AS has_active_freeze,
            (
              NOT EXISTS (
                SELECT 1 FROM member_memberships mm2
                JOIN membership_plans mp2 ON mp2.organization_id = mm2.organization_id AND mp2.id = mm2.plan_id
                WHERE mm2.organization_id = m.organization_id
                  AND mm2.member_id = m.id
                  AND mp2.duration_type <> 'daily'
              )
              AND EXISTS (
                SELECT 1 FROM member_memberships mm3
                JOIN membership_plans mp3 ON mp3.organization_id = mm3.organization_id AND mp3.id = mm3.plan_id
                WHERE mm3.organization_id = m.organization_id
                  AND mm3.member_id = m.id
                  AND mp3.duration_type = 'daily'
              )
            ) AS is_day_pass_only,
            (
              SELECT max(a.check_in_at) FROM attendance_sessions a
              WHERE a.organization_id = m.organization_id
                AND a.member_id = m.id
                AND a.deleted_at IS NULL
                AND a.is_test_record = false
                AND a.status IN ('checked_in', 'checked_out')
            ) AS last_valid_checkin_at
       FROM members m
      WHERE m.organization_id = $1`,
    [orgId],
  );

  const candidates: ActiveMemberCandidate[] = res.rows.map((r) => ({
    id: r.id,
    gymId: r.gym_id,
    fullName: r.full_name,
    status: r.status,
    deletedAt: r.deleted_at,
    hasValidMembership: Boolean(r.has_valid_membership),
    hasActiveFreeze: Boolean(r.has_active_freeze),
    isDayPassOnly: Boolean(r.is_day_pass_only),
    lastValidCheckInAt: r.last_valid_checkin_at,
  }));

  return {
    windowDays,
    ...summarizeActiveMembers(candidates, new Date(), { checkInWindowDays: windowDays }),
  };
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
  // CRITICAL v4 rule: the owner account NEVER consumes a staff seat!
  const staffUsedRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt
       FROM organization_memberships
      WHERE organization_id = $1
        AND status = 'active'
        AND role <> 'owner'`,
    [orgId],
  );
  const memberUsedRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt
       FROM members
      WHERE organization_id = $1
        AND status = 'active'
        AND deleted_at IS NULL`,
    [orgId],
  );
  const storageUsedRes = await tx.query<{ bytes: string }>(
    `SELECT COALESCE(sum(size_bytes), 0)::text AS bytes
       FROM stored_files
      WHERE organization_id = $1
        AND deleted_at IS NULL`,
    [orgId],
  );

  const selectedBranches = Math.max(1, sub.selected_branch_count ?? 1);
  const extraBranches = Math.max(0, selectedBranches - plan.includedBranches);
  const growth = plan.perExtraBranch ?? { seats: 0, storageBytes: 0, smsCredits: 0 };

  const baseBranches =
    overrideQuotas.maxBranches !== undefined
      ? overrideQuotas.maxBranches
      : plan.maxBranches !== null
        ? Math.min(Math.max(selectedBranches, plan.includedBranches), plan.maxBranches)
        : Math.max(selectedBranches, plan.includedBranches);
  const baseStaff =
    overrideQuotas.maxStaff !== undefined
      ? overrideQuotas.maxStaff
      : plan.maxStaff !== null
        ? plan.maxStaff + extraBranches * growth.seats
        : null;
  const baseStorageBytes =
    overrideQuotas.maxStorageMb !== undefined
      ? overrideQuotas.maxStorageMb !== null
        ? overrideQuotas.maxStorageMb * 1024 * 1024
        : null
      : plan.includedStorageBytes !== null && plan.includedStorageBytes !== undefined
        ? plan.includedStorageBytes + extraBranches * growth.storageBytes
        : plan.maxStorageMb !== null
          ? plan.maxStorageMb * 1024 * 1024
          : null;
  const baseMembers =
    overrideQuotas.maxMembers !== undefined ? overrideQuotas.maxMembers : plan.maxMembers;

  const bonusStorageBytes =
    (bonusMap.get('extra_storage_bytes') ?? 0) + (bonusMap.get('extra_storage_mb') ?? 0) * 1024 * 1024;
  const maxBranches = baseBranches !== null ? baseBranches + (bonusMap.get('extra_branch') ?? 0) : null;
  const maxStaff = baseStaff !== null ? baseStaff + (bonusMap.get('extra_staff') ?? 0) : null;
  const maxStorageBytes = baseStorageBytes !== null ? baseStorageBytes + bonusStorageBytes : null;
  const maxStorageMb = maxStorageBytes !== null ? Math.round(maxStorageBytes / (1024 * 1024)) : null;

  const storageUsedBytes = Number(storageUsedRes.rows[0]?.bytes ?? '0');
  const storageUsedMb = Math.round((storageUsedBytes / (1024 * 1024)) * 100) / 100;

  const thresholds = await getConfig<{
    warningPct: number;
    criticalPct: number;
    graceBufferPct?: number;
    blockUploadsOnCritical: boolean;
  }>(tx, 'storage.thresholds', {
    warningPct: 80,
    criticalPct: 100,
    graceBufferPct: 5,
    blockUploadsOnCritical: true,
  });
  const gracePct = thresholds.graceBufferPct ?? 5;
  const graceLimitBytes =
    maxStorageBytes !== null ? Math.round(maxStorageBytes * (1 + gracePct / 100)) : null;

  let storageAlertLevel: 'ok' | 'warning' | 'critical' = 'ok';
  if (maxStorageBytes !== null && maxStorageBytes > 0) {
    const pct = (storageUsedBytes / maxStorageBytes) * 100;
    if (pct >= thresholds.criticalPct) storageAlertLevel = 'critical';
    else if (pct >= thresholds.warningPct) storageAlertLevel = 'warning';
  }

  const membersUsed = Number(memberUsedRes.rows[0]?.cnt ?? '0');
  let memberAlertLevel: 'ok' | 'warning' | 'grace' | 'over' = 'ok';
  if (baseMembers !== null && baseMembers > 0) {
    const mPct = (membersUsed / baseMembers) * 100;
    if (mPct > 110) memberAlertLevel = 'over';
    else if (mPct > 100) memberAlertLevel = 'grace';
    else if (mPct >= 80) memberAlertLevel = 'warning';
  }

  const subPolicy = await getConfig<{ trialSmsCap?: number }> (tx, 'subscriptions.policy', {
    trialSmsCap: 20,
  });
  const monthlySmsAllowance =
    (plan.smsMonthlyAllowance ?? 0) + extraBranches * (growth.smsCredits ?? 0);
  const isTrial =
    sub.status === 'trialing' || sub.status === 'preview' || sub.status === 'pending_payment';
  const smsBalance = await ensureMonthlySmsGrant(tx, {
    orgId,
    monthlyAllowance: monthlySmsAllowance,
    isTrial,
    trialCap: subPolicy.trialSmsCap ?? 20,
  });

  const usage: QuotaUsageDto = {
    branches: { used: Number(branchUsedRes.rows[0]?.cnt ?? '0'), limit: maxBranches },
    staff: { used: Number(staffUsedRes.rows[0]?.cnt ?? '0'), limit: maxStaff },
    members: { used: membersUsed, limit: baseMembers, softCapPct: baseMembers ? Math.round((membersUsed / baseMembers) * 100) : 0 },
    storageMb: { used: storageUsedMb, limit: maxStorageMb },
    storageBytes: {
      used: storageUsedBytes,
      limit: maxStorageBytes,
      graceLimitBytes,
      usedGb: bytesToGb(storageUsedBytes),
      limitGb: maxStorageBytes !== null ? bytesToGb(maxStorageBytes) : null,
    },
    smsCredits: {
      balance: smsBalance,
      monthlyAllowance: monthlySmsAllowance,
      trialCap: isTrial ? (subPolicy.trialSmsCap ?? 20) : null,
    },
    storageAlertLevel,
    memberAlertLevel,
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
  // Org-scoped advisory lock prevents parallel staff invites from bypassing seat cap.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`staff_quota:${orgId}`]);
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const limit = sub.usage.staff.limit;
  if (limit !== null && sub.usage.staff.used >= limit) {
    throw new AppError(
      403,
      'QUOTA_EXCEEDED',
      `Active staff seat limit reached (${sub.usage.staff.used}/${limit}, owner excluded). Add a +5 Staff Seats pack or upgrade your plan.`,
    );
  }
}

export async function assertMemberQuota(tx: DbQueryClient, orgId: string): Promise<void> {
  // Soft cap only (v4 rule): warn at 80%, allow 10% grace, never block check-in/receipts/finance.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`member_quota:${orgId}`]);
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const limit = sub.usage.members.limit;
  if (limit !== null && sub.usage.members.used >= Math.ceil(limit * 1.1)) {
    throw new AppError(
      403,
      'QUOTA_EXCEEDED',
      `Active member soft cap + 10% grace exceeded (${sub.usage.members.used}/${limit}) for your ${sub.plan.name} plan. Upgrade to add more members (existing check-ins remain enabled).`,
    );
  }
}

export async function assertStorageQuota(
  tx: DbQueryClient,
  orgId: string,
  incomingBytes: number,
): Promise<void> {
  // Org-scoped advisory lock prevents parallel uploads from bypassing storage cap.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`storage_quota:${orgId}`]);
  const sub = await getOrgSubscriptionAndEntitlements(tx, orgId, false);
  const st = sub.usage.storageBytes;
  if (!st || st.limit === null) return;
  const maxAllowed = st.graceLimitBytes ?? st.limit;
  if (st.used + Math.max(0, incomingBytes) > maxAllowed) {
    const limitGb = (st.limit / BYTES_PER_GB).toFixed(2);
    throw new AppError(
      403,
      'STORAGE_QUOTA_EXCEEDED',
      `Storage limit (${limitGb} GB + 5% grace buffer) would be exceeded. Clean up files, add +10 GB Storage, or upgrade your plan.`,
    );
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
