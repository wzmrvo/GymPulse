import type { FinanceSummaryDto, PlanDurationType } from './m2-m3-types.js';

export const RECEIPT_DISCLAIMER = 'Payment Record / Acknowledgement (Not an Official Receipt)';

export function addCalendarDays(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m! - 1), d!));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffCalendarDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startMs = Date.UTC(sy!, sm! - 1, sd!);
  const endMs = Date.UTC(ey!, em! - 1, ed!);
  return Math.max(0, Math.round((endMs - startMs) / 86_400_000));
}

export function computePlanEndDate(
  startDateIso: string,
  durationType: PlanDurationType,
  durationDays?: number | null,
): string {
  const [y, m, d] = startDateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));

  switch (durationType) {
    case 'daily':
      return startDateIso;
    case 'weekly':
      dt.setUTCDate(dt.getUTCDate() + 6);
      return dt.toISOString().slice(0, 10);
    case 'monthly':
      dt.setUTCMonth(dt.getUTCMonth() + 1);
      return dt.toISOString().slice(0, 10);
    case 'quarterly':
      dt.setUTCMonth(dt.getUTCMonth() + 3);
      return dt.toISOString().slice(0, 10);
    case 'annual':
      dt.setUTCFullYear(dt.getUTCFullYear() + 1);
      return dt.toISOString().slice(0, 10);
    case 'custom': {
      const days = Math.max(1, durationDays ?? 1);
      dt.setUTCDate(dt.getUTCDate() + days - 1);
      return dt.toISOString().slice(0, 10);
    }
  }
}

export function getLocalDateInTimezone(date: Date, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(date);
}

/**
 * Authoritative server financial summary formula (R25):
 * Net Revenue = Gross Revenue - Refunds
 * Operating Profit = Net Revenue - Operating Expenses (+ Adjustments)
 */
export function computeFinanceSummary(input: {
  currencyCode: string;
  grossRevenueCentavos: number;
  refundsCentavos: number;
  operatingExpensesCentavos: number;
  adjustmentsCentavos: number;
  paymentCount: number;
  refundCount: number;
  expenseCount: number;
}): FinanceSummaryDto {
  const netRevenueCentavos = input.grossRevenueCentavos - input.refundsCentavos;
  const operatingProfitCentavos =
    netRevenueCentavos - input.operatingExpensesCentavos + input.adjustmentsCentavos;
  return {
    currencyCode: input.currencyCode,
    grossRevenueCentavos: input.grossRevenueCentavos,
    refundsCentavos: input.refundsCentavos,
    netRevenueCentavos,
    operatingExpensesCentavos: input.operatingExpensesCentavos,
    adjustmentsCentavos: input.adjustmentsCentavos,
    operatingProfitCentavos,
    paymentCount: input.paymentCount,
    refundCount: input.refundCount,
    expenseCount: input.expenseCount,
  };
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (phone.length <= 6) return '****';
  return `${phone.slice(0, 4)}******${phone.slice(-4)}`;
}

/**
 * Safe SMS reminder body generator (R27):
 * Contains ONLY first name, gym name, and expiry date.
 * NEVER includes Gym ID, payment amounts, balances, or health data.
 */
export function renderSafeExpirySms(
  memberFullName: string,
  gymName: string,
  expiryDateIso: string,
  daysRemaining: number,
): string {
  const firstName = memberFullName.trim().split(/\s+/)[0] || 'Member';
  const safeGym = gymName.trim().slice(0, 40);
  if (daysRemaining <= 0) {
    return `Hi ${firstName}, your membership at ${safeGym} expires today (${expiryDateIso}). Please visit the front desk to renew.`;
  }
  return `Hi ${firstName}, reminder: your membership at ${safeGym} expires on ${expiryDateIso} (${daysRemaining} day(s) left).`;
}

export function formatCentavos(centavos: number, currencyCode = 'PHP'): string {
  const amount = centavos / 100;
  try {
    return new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency: currencyCode,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`;
  }
}

export function normalizeMemberName(fullName: string): string {
  return fullName.trim().toLowerCase().replace(/\s+/g, ' ');
}

// ============================================================================
// M8 — Subscription Annual Billing (10-Month Model) & Proration Math
// All calculations use integer centavos. Never counts past payments as savings.
// ============================================================================

export function calculateAnnualBilling(monthlyCentavos: number): {
  annualTotalCentavos: number;
  effectiveMonthlyCentavos: number;
  savingsCentavos: number;
  monthsCharged: number;
  monthsProvided: number;
} {
  const safeMonthly = Math.max(0, Math.round(monthlyCentavos));
  const annualTotalCentavos = safeMonthly * 10;
  return {
    annualTotalCentavos,
    effectiveMonthlyCentavos: Math.round(annualTotalCentavos / 12),
    savingsCentavos: safeMonthly * 2,
    monthsCharged: 10,
    monthsProvided: 12,
  };
}

export function calculateSubscriptionQuote(input: {
  monthlyBaseCentavos: number | null;
  annualBaseCentavos: number | null;
  includedBranches: number;
  extraBranchMonthlyCentavos: number | null;
  extraBranchAnnualCentavos: number | null;
  billingPeriod: 'monthly' | 'annual';
  branchCount: number;
  currencyCode?: string;
  addons?: Array<{
    code: string;
    name: string;
    unitPriceCentavos: number | null;
    quantity: number;
    annualDiscountEligible: boolean;
  }>;
}): {
  billingPeriod: 'monthly' | 'annual';
  currencyCode: string;
  branchCount: number;
  includedBranches: number;
  extraBranchCount: number;
  baseChargeCentavos: number;
  extraBranchesChargeCentavos: number;
  addonsChargeCentavos: number;
  totalDueCentavos: number;
  effectiveMonthlyCentavos: number;
  annualSavingsCentavos: number;
  priceLockedMonths: number;
} {
  const currencyCode = input.currencyCode ?? 'PHP';
  const branchCount = Math.max(1, Math.floor(input.branchCount));
  const includedBranches = Math.max(1, Math.floor(input.includedBranches));
  const extraBranchCount = Math.max(0, branchCount - includedBranches);

  const monthlyBase = input.monthlyBaseCentavos ?? 0;
  const annualBase = input.annualBaseCentavos ?? monthlyBase * 10;
  const extraMonthly = input.extraBranchMonthlyCentavos ?? 0;
  const extraAnnual = input.extraBranchAnnualCentavos ?? extraMonthly * 10;

  const isAnnual = input.billingPeriod === 'annual';
  const baseChargeCentavos = isAnnual ? annualBase : monthlyBase;
  const extraBranchesChargeCentavos =
    extraBranchCount * (isAnnual ? extraAnnual : extraMonthly);

  let addonsChargeCentavos = 0;
  let addonsMonthlyTotal = 0;
  let addonsAnnualTotal = 0;
  for (const a of input.addons ?? []) {
    const qty = Math.max(0, Math.floor(a.quantity));
    const unit = a.unitPriceCentavos ?? 0;
    const m = unit * qty;
    // Direct operational-cost add-ons (e.g., SMS packs) are NOT automatically discounted.
    const y = a.annualDiscountEligible ? m * 10 : m * 12;
    addonsMonthlyTotal += m;
    addonsAnnualTotal += y;
    addonsChargeCentavos += isAnnual ? y : m;
  }

  const totalDueCentavos = baseChargeCentavos + extraBranchesChargeCentavos + addonsChargeCentavos;
  const effectiveMonthlyCentavos = isAnnual ? Math.round(totalDueCentavos / 12) : totalDueCentavos;
  const next12MonthsMonthly = monthlyBase * 12 + extraBranchCount * extraMonthly * 12 + addonsMonthlyTotal * 12;
  const next12MonthsAnnual = annualBase + extraBranchCount * extraAnnual + addonsAnnualTotal;
  const annualSavingsCentavos = Math.max(0, next12MonthsMonthly - next12MonthsAnnual);

  return {
    billingPeriod: input.billingPeriod,
    currencyCode,
    branchCount,
    includedBranches,
    extraBranchCount,
    baseChargeCentavos,
    extraBranchesChargeCentavos,
    addonsChargeCentavos,
    totalDueCentavos,
    effectiveMonthlyCentavos,
    annualSavingsCentavos,
    priceLockedMonths: isAnnual ? 12 : 1,
  };
}

export function calculateMonthlyToAnnualCredit(input: {
  monthlyRateCentavos: number;
  daysRemainingInMonth: number;
  daysInMonth?: number;
}): number {
  const daysInMonth = Math.max(1, input.daysInMonth ?? 30);
  const remaining = Math.max(0, Math.min(daysInMonth, input.daysRemainingInMonth));
  return Math.round((Math.max(0, input.monthlyRateCentavos) * remaining) / daysInMonth);
}

export function calculateMidCycleAnnualBranchCharge(input: {
  extraBranchAnnualCentavos: number;
  daysRemainingInYear: number;
  daysInYear?: number;
}): number {
  const daysInYear = Math.max(1, input.daysInYear ?? 365);
  const remaining = Math.max(0, Math.min(daysInYear, input.daysRemainingInYear));
  return Math.round((Math.max(0, input.extraBranchAnnualCentavos) * remaining) / daysInYear);
}
