import {
  BYTES_PER_GB,
  quoteForPlan,
  type QuotePlanInput,
  type QuoteResult,
  type SubscriptionPlanDto,
} from '@gympulse/shared';

export function toQuotePlanInput(p: SubscriptionPlanDto): QuotePlanInput {
  const includedStorageBytes =
    p.includedStorageBytes !== null && p.includedStorageBytes !== undefined
      ? p.includedStorageBytes
      : (p.maxStorageMb ?? 0) * 1024 * 1024;

  const extraBranchTiers =
    Array.isArray(p.extraBranchTiers) && p.extraBranchTiers.length > 0
      ? p.extraBranchTiers
      : p.additionalBranchPriceCentavos !== null && p.additionalBranchPriceCentavos !== undefined
        ? [
            {
              fromBranch: (p.includedBranches || 1) + 1,
              toBranch: p.maxBranches ?? null,
              monthlyCentavos: p.additionalBranchPriceCentavos,
            },
          ]
        : [];

  return {
    id: p.id,
    code: p.code,
    name: p.name,
    monthlyPriceCentavos: p.monthlyPriceCentavos ?? 0,
    annualPriceCentavos: p.annualPriceCentavos ?? null,
    includedBranches: p.includedBranches || 1,
    maxBranches: p.maxBranches ?? null,
    extraBranchTiers,
    perExtraBranch: p.perExtraBranch ?? { seats: 0, storageBytes: 0, smsCredits: 0 },
    maxStaff: p.maxStaff ?? 0,
    includedStorageBytes: includedStorageBytes || 0,
    maxMembers: p.maxMembers ?? 0,
    smsMonthlyAllowance: p.smsMonthlyAllowance ?? 0,
    annualMonthsFree: p.annualMonthsFree ?? 2,
    status: p.status === 'archived' ? 'archived' : 'active',
  };
}

export function getPlanQuote(
  plan: SubscriptionPlanDto,
  billingPeriod: 'monthly' | 'annual',
  branchCount: number,
): QuoteResult {
  return quoteForPlan({
    plan: toQuotePlanInput(plan),
    billingPeriod,
    branchCount: Math.max(1, branchCount),
    currencyCode: plan.currencyCode,
  });
}

export function storageLimitBytesOf(plan: SubscriptionPlanDto): number {
  if (plan.includedStorageBytes !== null && plan.includedStorageBytes !== undefined) {
    return plan.includedStorageBytes;
  }
  return (plan.maxStorageMb ?? 0) * 1024 * 1024;
}

export function gbLabel(bytes: number): string {
  const gb = Math.max(0, bytes) / BYTES_PER_GB;
  if (gb === 0) return '0 GB';
  if (gb < 0.01) return '<0.01 GB';
  return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`;
}
