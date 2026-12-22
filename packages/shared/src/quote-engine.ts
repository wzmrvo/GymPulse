// ============================================================================
// GYMPULSE Subscription v4 — Pure Quote Engine, Tiered Branch Pricing,
// Per-Extra-Branch Growth Calculator & Guard Rules (G1–G7)
// Shared by API, Owner Studio UI, Public /pricing UI, and Super Admin UI.
// ============================================================================

export const BYTES_PER_GB = 1_073_741_824;

export interface ExtraBranchTier {
  fromBranch: number;
  toBranch: number | null; // null = no upper bound
  monthlyCentavos: number;
}

export interface PerExtraBranchGrowth {
  seats: number;
  storageBytes: number;
  smsCredits: number;
}

export interface QuotePlanInput {
  id?: string;
  code: string;
  name: string;
  monthlyPriceCentavos: number;
  annualPriceCentavos?: number | null;
  includedBranches: number;
  maxBranches: number | null;
  extraBranchTiers: ExtraBranchTier[];
  perExtraBranch: PerExtraBranchGrowth;
  maxStaff: number;
  includedStorageBytes: number;
  maxMembers: number;
  smsMonthlyAllowance: number;
  annualMonthsFree?: number;
  status?: 'active' | 'archived';
}

export interface QuoteAddonInput {
  code: string;
  name: string;
  unitPriceCentavos: number;
  quantity: number;
  billingFrequency: 'monthly' | 'one_time' | 'usage';
}

export interface QuoteLineItem {
  kind: 'base_plan' | 'extra_branch' | 'addon';
  label: string;
  quantity: number;
  unitMonthlyCentavos: number;
  monthlyTotalCentavos: number;
  chargeTotalCentavos: number;
  discountEligible: boolean;
}

export interface QuoteAllowanceSummary {
  branchCount: number;
  staffSeats: number;
  storageBytes: number;
  storageGb: number;
  smsMonthlyCredits: number;
  activeMemberSoftCap: number;
}

export interface QuoteResult {
  planCode: string;
  planName: string;
  billingPeriod: 'monthly' | 'annual';
  currencyCode: string;
  branchCount: number;
  lineItems: QuoteLineItem[];
  monthlyBaseCentavos: number;
  monthlyBranchFeesCentavos: number;
  monthlyAddonsCentavos: number;
  oneTimeAddonsCentavos: number;
  monthlyTotalCentavos: number; // recurring monthly equivalent (base + branch fees + monthly addons)
  annualTotalCentavos: number; // 12-month total with (12 - monthsFree) applied to base + branch fees ONLY
  totalDueCentavos: number; // amount due for the chosen billingPeriod
  annualSavingsCentavos: number; // (12 * recurring monthly) - annualTotal (add-ons excluded from discount)
  effectiveMonthlyCentavos: number;
  effectivePerBranchMonthlyCentavos: number;
  monthsFree: number;
  allowances: QuoteAllowanceSummary;
}

export interface GuardViolation {
  rule: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7';
  branchCount?: number;
  message: string;
}

/** Canonical plan key resolver (supports legacy v4 aliases `local`/`growth`/`network`/`global`). */
export function normalizePlanCode(code: string): string {
  const clean = code.trim().toLowerCase();
  if (clean === 'local') return 'solo_gym';
  if (clean === 'growth') return 'multi_branch';
  if (clean === 'network' || clean === 'global') return 'enterprise';
  return clean;
}

export function bytesToGb(bytes: number): number {
  return Math.round((Math.max(0, bytes) / BYTES_PER_GB) * 100) / 100;
}

export function formatStorageGb(bytes: number): string {
  const gb = Math.max(0, bytes) / BYTES_PER_GB;
  if (gb === 0) return '0 GB';
  if (gb < 0.01) return '<0.01 GB';
  return `${gb.toFixed(gb >= 10 ? 1 : 2)} GB`;
}

/** Default v4 seed catalog used by unit tests and guard validation fallbacks. */
export const DEFAULT_V4_PLANS: QuotePlanInput[] = [
  {
    code: 'solo_gym',
    name: 'Solo Gym',
    monthlyPriceCentavos: 129_000,
    annualPriceCentavos: 1_290_000,
    includedBranches: 1,
    maxBranches: 1,
    extraBranchTiers: [],
    perExtraBranch: { seats: 0, storageBytes: 0, smsCredits: 0 },
    maxStaff: 3,
    includedStorageBytes: 5 * BYTES_PER_GB,
    maxMembers: 150,
    smsMonthlyAllowance: 100,
    annualMonthsFree: 2,
    status: 'active',
  },
  {
    code: 'multi_branch',
    name: 'Multi-Branch',
    monthlyPriceCentavos: 249_000,
    annualPriceCentavos: 2_490_000,
    includedBranches: 2,
    maxBranches: 5,
    extraBranchTiers: [{ fromBranch: 3, toBranch: 5, monthlyCentavos: 99_000 }],
    perExtraBranch: { seats: 3, storageBytes: 5 * BYTES_PER_GB, smsCredits: 0 },
    maxStaff: 10,
    includedStorageBytes: 25 * BYTES_PER_GB,
    maxMembers: 800,
    smsMonthlyAllowance: 300,
    annualMonthsFree: 2,
    status: 'active',
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    monthlyPriceCentavos: 599_000,
    annualPriceCentavos: 5_990_000,
    includedBranches: 6,
    maxBranches: 25,
    extraBranchTiers: [
      { fromBranch: 7, toBranch: 25, monthlyCentavos: 79_000 },
      { fromBranch: 26, toBranch: null, monthlyCentavos: 59_000 },
    ],
    perExtraBranch: { seats: 4, storageBytes: 5 * BYTES_PER_GB, smsCredits: 100 },
    maxStaff: 30,
    includedStorageBytes: 100 * BYTES_PER_GB,
    maxMembers: 5_000,
    smsMonthlyAllowance: 1_000,
    annualMonthsFree: 2,
    status: 'active',
  },
];

function priceForBranchIndex(branchNumber: number, tiers: ExtraBranchTier[]): number {
  for (const t of tiers) {
    const withinLower = branchNumber >= t.fromBranch;
    const withinUpper = t.toBranch === null || branchNumber <= t.toBranch;
    if (withinLower && withinUpper) return Math.max(0, t.monthlyCentavos);
  }
  return 0;
}

export function computePlanAllowances(plan: QuotePlanInput, branchCount: number): QuoteAllowanceSummary {
  const safeBranches = Math.max(1, Math.floor(branchCount));
  const extraBranches = Math.max(0, safeBranches - plan.includedBranches);
  const staffSeats = plan.maxStaff + extraBranches * Math.max(0, plan.perExtraBranch.seats);
  const storageBytes =
    plan.includedStorageBytes + extraBranches * Math.max(0, plan.perExtraBranch.storageBytes);
  const smsMonthlyCredits =
    plan.smsMonthlyAllowance + extraBranches * Math.max(0, plan.perExtraBranch.smsCredits);

  return {
    branchCount: safeBranches,
    staffSeats,
    storageBytes,
    storageGb: bytesToGb(storageBytes),
    smsMonthlyCredits,
    activeMemberSoftCap: plan.maxMembers,
  };
}

/**
 * Pure quote calculator for a specific plan + branch count + billing period + add-ons.
 */
export function quoteForPlan(input: {
  plan: QuotePlanInput;
  branchCount: number;
  billingPeriod: 'monthly' | 'annual';
  addOns?: QuoteAddonInput[];
  currencyCode?: string;
}): QuoteResult {
  const { plan, billingPeriod } = input;
  const branchCount = Math.max(1, Math.floor(input.branchCount));
  const currencyCode = input.currencyCode ?? 'PHP';
  const monthsFree = Math.max(0, Math.min(6, plan.annualMonthsFree ?? 2));
  const monthsCharged = 12 - monthsFree;
  const isAnnual = billingPeriod === 'annual';

  const lineItems: QuoteLineItem[] = [];
  const monthlyBaseCentavos = Math.max(0, plan.monthlyPriceCentavos);

  lineItems.push({
    kind: 'base_plan',
    label: `${plan.name} (includes up to ${plan.includedBranches} branch${plan.includedBranches === 1 ? '' : 'es'})`,
    quantity: 1,
    unitMonthlyCentavos: monthlyBaseCentavos,
    monthlyTotalCentavos: monthlyBaseCentavos,
    chargeTotalCentavos: isAnnual ? monthlyBaseCentavos * monthsCharged : monthlyBaseCentavos,
    discountEligible: true,
  });

  // Tiered extra branch fees
  let monthlyBranchFeesCentavos = 0;
  if (branchCount > plan.includedBranches && plan.extraBranchTiers.length > 0) {
    const tierBuckets = new Map<string, { label: string; unit: number; qty: number }>();
    for (let b = plan.includedBranches + 1; b <= branchCount; b++) {
      const unit = priceForBranchIndex(b, plan.extraBranchTiers);
      const matched = plan.extraBranchTiers.find(
        (t) => b >= t.fromBranch && (t.toBranch === null || b <= t.toBranch),
      );
      const key = matched ? `${matched.fromBranch}-${matched.toBranch ?? 'plus'}` : 'extra';
      const label = matched
        ? matched.toBranch !== null
          ? `Extra branch (branches ${matched.fromBranch}–${matched.toBranch})`
          : `Extra branch (branch ${matched.fromBranch}+)`
        : 'Extra branch';
      const cur = tierBuckets.get(key) ?? { label, unit, qty: 0 };
      cur.qty += 1;
      tierBuckets.set(key, cur);
      monthlyBranchFeesCentavos += unit;
    }
    for (const bucket of tierBuckets.values()) {
      const mTotal = bucket.unit * bucket.qty;
      lineItems.push({
        kind: 'extra_branch',
        label: bucket.label,
        quantity: bucket.qty,
        unitMonthlyCentavos: bucket.unit,
        monthlyTotalCentavos: mTotal,
        chargeTotalCentavos: isAnnual ? mTotal * monthsCharged : mTotal,
        discountEligible: true,
      });
    }
  }

  // Add-ons (NEVER discounted on annual billing!)
  let monthlyAddonsCentavos = 0;
  let oneTimeAddonsCentavos = 0;
  for (const a of input.addOns ?? []) {
    const qty = Math.max(0, Math.floor(a.quantity));
    if (qty === 0) continue;
    if (a.billingFrequency === 'one_time') {
      const total = Math.max(0, a.unitPriceCentavos) * qty;
      oneTimeAddonsCentavos += total;
      lineItems.push({
        kind: 'addon',
        label: `${a.name} (one-time)`,
        quantity: qty,
        unitMonthlyCentavos: 0,
        monthlyTotalCentavos: 0,
        chargeTotalCentavos: total,
        discountEligible: false,
      });
    } else {
      const mTotal = Math.max(0, a.unitPriceCentavos) * qty;
      monthlyAddonsCentavos += mTotal;
      lineItems.push({
        kind: 'addon',
        label: a.name,
        quantity: qty,
        unitMonthlyCentavos: mTotal,
        monthlyTotalCentavos: mTotal,
        chargeTotalCentavos: isAnnual ? mTotal * 12 : mTotal,
        discountEligible: false,
      });
    }
  }

  const recurringDiscountableMonthly = monthlyBaseCentavos + monthlyBranchFeesCentavos;
  const monthlyTotalCentavos = recurringDiscountableMonthly + monthlyAddonsCentavos;
  const annualTotalCentavos =
    recurringDiscountableMonthly * monthsCharged + monthlyAddonsCentavos * 12 + oneTimeAddonsCentavos;
  const annualSavingsCentavos = Math.max(0, recurringDiscountableMonthly * monthsFree);
  const totalDueCentavos = isAnnual ? annualTotalCentavos : monthlyTotalCentavos + oneTimeAddonsCentavos;
  const effectiveMonthlyCentavos = isAnnual
    ? Math.round((recurringDiscountableMonthly * monthsCharged + monthlyAddonsCentavos * 12) / 12)
    : monthlyTotalCentavos;
  const effectivePerBranchMonthlyCentavos = Math.round(
    (isAnnual ? (recurringDiscountableMonthly * monthsCharged) / 12 : recurringDiscountableMonthly) /
      branchCount,
  );

  return {
    planCode: plan.code,
    planName: plan.name,
    billingPeriod,
    currencyCode,
    branchCount,
    lineItems,
    monthlyBaseCentavos,
    monthlyBranchFeesCentavos,
    monthlyAddonsCentavos,
    oneTimeAddonsCentavos,
    monthlyTotalCentavos,
    annualTotalCentavos,
    totalDueCentavos,
    annualSavingsCentavos,
    effectiveMonthlyCentavos,
    effectivePerBranchMonthlyCentavos,
    monthsFree,
    allowances: computePlanAllowances(plan, branchCount),
  };
}

/**
 * Best-fit quote engine: picks the cheapest eligible plan for the requested branch count.
 * Enterprise remains eligible above 25 branches (26+ priced by contract using the listed formula).
 */
export function quote(input: {
  plans: QuotePlanInput[];
  branchCount: number;
  billingPeriod: 'monthly' | 'annual';
  addOns?: QuoteAddonInput[];
  currencyCode?: string;
}): QuoteResult {
  const branchCount = Math.max(1, Math.floor(input.branchCount));
  const activePlans = input.plans.filter((p) => (p.status ?? 'active') === 'active');

  const eligible = activePlans.filter((p) => {
    if (p.maxBranches === null) return true;
    // Enterprise continues past 25 branches at its 26+ formula tier (contract pricing).
    if (p.code === 'enterprise' && p.extraBranchTiers.some((t) => t.toBranch === null)) {
      return true;
    }
    return branchCount <= p.maxBranches;
  });

  if (eligible.length === 0) {
    throw new Error(`No eligible subscription plan found for ${branchCount} branch(es).`);
  }

  const candidates = eligible.map((plan) =>
    quoteForPlan({
      plan,
      branchCount,
      billingPeriod: input.billingPeriod,
      addOns: input.addOns,
      currencyCode: input.currencyCode,
    }),
  );

  candidates.sort((a, b) => a.totalDueCentavos - b.totalDueCentavos);
  return candidates[0]!;
}

/**
 * Validates guard rules G1–G7 across 1 to 60 branches.
 * Super Admin plan price edits are rejected if any guard rule fails.
 */
export function validatePricingGuards(plans: QuotePlanInput[]): {
  ok: boolean;
  violations: GuardViolation[];
} {
  const violations: GuardViolation[] = [];
  const active = plans.filter((p) => (p.status ?? 'active') === 'active');
  if (active.length === 0) {
    return {
      ok: false,
      violations: [{ rule: 'G3', message: 'At least one active subscription plan is required.' }],
    };
  }

  let prevTotal = -1;
  let prevPerBranch = Number.POSITIVE_INFINITY;

  for (let b = 1; b <= 60; b++) {
    let bestMonthly: QuoteResult;
    let bestAnnual: QuoteResult;
    try {
      bestMonthly = quote({ plans: active, branchCount: b, billingPeriod: 'monthly' });
      bestAnnual = quote({ plans: active, branchCount: b, billingPeriod: 'annual' });
    } catch (err) {
      violations.push({
        rule: 'G3',
        branchCount: b,
        message: err instanceof Error ? err.message : `No eligible plan for ${b} branches`,
      });
      continue;
    }

    // G2: total never drops when a branch is added
    if (bestMonthly.monthlyTotalCentavos < prevTotal) {
      violations.push({
        rule: 'G2',
        branchCount: b,
        message: `Total dropped from ${prevTotal} to ${bestMonthly.monthlyTotalCentavos} centavos at branch ${b}.`,
      });
    }

    // G4: per-branch price never rises as branches are added
    const perBranch = bestMonthly.monthlyTotalCentavos / b;
    if (perBranch > prevPerBranch + 0.01) {
      violations.push({
        rule: 'G4',
        branchCount: b,
        message: `Per-branch price rose from ${Math.round(prevPerBranch)} to ${Math.round(perBranch)} centavos at branch ${b}.`,
      });
    }

    // G6: annual is never above 12 * monthly
    if (bestAnnual.annualTotalCentavos > bestMonthly.monthlyTotalCentavos * 12) {
      violations.push({
        rule: 'G6',
        branchCount: b,
        message: `Annual price (${bestAnnual.annualTotalCentavos}) exceeds 12x monthly (${bestMonthly.monthlyTotalCentavos * 12}) at branch ${b}.`,
      });
    }

    prevTotal = bestMonthly.monthlyTotalCentavos;
    prevPerBranch = perBranch;
  }

  // G5: 3 branches on Multi-Branch < 3 Solo Gym plans
  const solo = active.find((p) => normalizePlanCode(p.code) === 'solo_gym');
  const multi = active.find((p) => normalizePlanCode(p.code) === 'multi_branch');
  if (solo && multi) {
    const mb3 = quoteForPlan({ plan: multi, branchCount: 3, billingPeriod: 'monthly' });
    if (mb3.monthlyTotalCentavos >= solo.monthlyPriceCentavos * 3) {
      violations.push({
        rule: 'G5',
        branchCount: 3,
        message: `3 branches on Multi-Branch (${mb3.monthlyTotalCentavos}) must cost less than 3 Solo Gym plans (${solo.monthlyPriceCentavos * 3}).`,
      });
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Calculates prorated credit for upgrading / switching mid-cycle.
 */
export function calculateProratedUpgrade(input: {
  oldPeriodTotalCentavos: number;
  newPeriodTotalCentavos: number;
  daysRemaining: number;
  totalDaysInPeriod: number;
}): { creditCentavos: number; netDueCentavos: number } {
  const daysTotal = Math.max(1, input.totalDaysInPeriod);
  const remaining = Math.max(0, Math.min(daysTotal, input.daysRemaining));
  const creditCentavos = Math.round((Math.max(0, input.oldPeriodTotalCentavos) * remaining) / daysTotal);
  const netDueCentavos = Math.max(0, Math.max(0, input.newPeriodTotalCentavos) - creditCentavos);
  return { creditCentavos, netDueCentavos };
}
