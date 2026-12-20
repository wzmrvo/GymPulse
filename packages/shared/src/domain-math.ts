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
