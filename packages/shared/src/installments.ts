/**
 * Pure integer-centavo installment scheduling, allocation & refund-reversal engine (v5 Phase 2).
 * ASSUMED defaults:
 *  - Rounding remainder goes on the LAST installment.
 *  - Partial payments apply to the OLDEST due installment first.
 *  - Overdue once Asia/Manila due date < todayManilaIso.
 *  - No late fees (late_fee_centavos = 0; REQUIRES_OWNER_DECISION).
 */

export type InstallmentScheduleType = 'weekly' | 'biweekly' | 'monthly' | 'custom';

export interface GeneratedInstallment {
  seqNumber: number;
  dueDate: string; // YYYY-MM-DD
  amountDueCentavos: number;
}

export interface InstallmentBalanceItem {
  id: string;
  seqNumber: number;
  dueDate: string;
  amountDueCentavos: number;
  amountPaidCentavos: number;
}

export interface AllocationResult {
  allocations: Array<{ installmentItemId: string; amountCentavos: number }>;
  unappliedCentavos: number;
}

function assertNonNegInt(n: number, label: string): void {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`${label} must be a non-negative integer centavo amount`);
  }
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function addMonthsIso(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d!, lastDay));
  return dt.toISOString().slice(0, 10);
}

export function generateInstallmentSchedule(args: {
  totalCentavos: number;
  downPaymentCentavos?: number;
  scheduleType: InstallmentScheduleType;
  installmentCount: number;
  firstDueDate: string; // YYYY-MM-DD
  customDates?: string[];
}): GeneratedInstallment[] {
  assertNonNegInt(args.totalCentavos, 'totalCentavos');
  const down = args.downPaymentCentavos ?? 0;
  assertNonNegInt(down, 'downPaymentCentavos');
  if (args.totalCentavos <= 0) throw new Error('totalCentavos must be > 0');
  if (down > args.totalCentavos) throw new Error('downPaymentCentavos cannot exceed totalCentavos');
  if (!Number.isInteger(args.installmentCount) || args.installmentCount < 1 || args.installmentCount > 60) {
    throw new Error('installmentCount must be between 1 and 60');
  }

  const remaining = args.totalCentavos - down;
  const rows: GeneratedInstallment[] = [];

  if (down > 0) {
    rows.push({
      seqNumber: 0,
      dueDate: args.firstDueDate,
      amountDueCentavos: down,
    });
  }

  if (remaining === 0) return rows;

  const base = Math.floor(remaining / args.installmentCount);
  const remainder = remaining - base * args.installmentCount;

  if (args.scheduleType === 'custom') {
    if (!args.customDates || args.customDates.length !== args.installmentCount) {
      throw new Error('customDates length must match installmentCount for custom schedule');
    }
  }

  for (let i = 0; i < args.installmentCount; i += 1) {
    const isLast = i === args.installmentCount - 1;
    const dueDate =
      args.scheduleType === 'weekly'
        ? addDaysIso(args.firstDueDate, i * 7)
        : args.scheduleType === 'biweekly'
          ? addDaysIso(args.firstDueDate, i * 14)
          : args.scheduleType === 'monthly'
            ? addMonthsIso(args.firstDueDate, i)
            : args.customDates![i]!;
    rows.push({
      seqNumber: i + 1,
      dueDate,
      amountDueCentavos: isLast ? base + remainder : base,
    });
  }

  return rows;
}

export function allocatePaymentOldestFirst(
  items: InstallmentBalanceItem[],
  paymentCentavos: number,
): AllocationResult {
  assertNonNegInt(paymentCentavos, 'paymentCentavos');
  if (paymentCentavos === 0) return { allocations: [], unappliedCentavos: 0 };

  const sorted = [...items].sort((a, b) => {
    if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    return a.seqNumber - b.seqNumber;
  });

  let remaining = paymentCentavos;
  const allocations: Array<{ installmentItemId: string; amountCentavos: number }> = [];

  for (const item of sorted) {
    if (remaining <= 0) break;
    const owed = item.amountDueCentavos - item.amountPaidCentavos;
    if (owed <= 0) continue;
    const take = Math.min(owed, remaining);
    allocations.push({ installmentItemId: item.id, amountCentavos: take });
    remaining -= take;
  }

  return { allocations, unappliedCentavos: remaining };
}

export function reverseAllocationsForRefund(
  allocations: Array<{ installmentItemId: string; amountCentavos: number }>,
  refundCentavos: number,
): Array<{ installmentItemId: string; amountCentavos: number }> {
  assertNonNegInt(refundCentavos, 'refundCentavos');
  if (refundCentavos === 0) return [];

  // Reverse newest allocations first so earlier settled installments stay intact when partial.
  let remaining = refundCentavos;
  const reversals: Array<{ installmentItemId: string; amountCentavos: number }> = [];

  for (let i = allocations.length - 1; i >= 0; i -= 1) {
    if (remaining <= 0) break;
    const alloc = allocations[i]!;
    if (alloc.amountCentavos <= 0) continue;
    const take = Math.min(alloc.amountCentavos, remaining);
    reversals.push({ installmentItemId: alloc.installmentItemId, amountCentavos: -take });
    remaining -= take;
  }

  return reversals;
}

export function computeInstallmentStatus(args: {
  amountDueCentavos: number;
  amountPaidCentavos: number;
  dueDate: string;
  todayManilaIso: string;
  isVoid?: boolean;
}): 'pending' | 'partial' | 'paid' | 'overdue' | 'void' {
  if (args.isVoid) return 'void';
  if (args.amountPaidCentavos >= args.amountDueCentavos) return 'paid';
  if (args.dueDate < args.todayManilaIso) return 'overdue';
  if (args.amountPaidCentavos > 0) return 'partial';
  return 'pending';
}

export function reconcilePaymentLists(
  local: Array<{ id: string; externalReference: string | null; amountCentavos: number; status: string }>,
  provider: Array<{ externalReference: string; amountCentavos: number; status: string }>,
): Array<{
  externalReference: string;
  localPaymentId: string | null;
  reasonCode: 'missing_local' | 'missing_provider' | 'amount_mismatch' | 'status_mismatch';
  expectedCentavos: number | null;
  actualCentavos: number | null;
}> {
  const localByRef = new Map(
    local.filter((l) => Boolean(l.externalReference)).map((l) => [l.externalReference!, l]),
  );
  const provByRef = new Map(provider.map((p) => [p.externalReference, p]));
  const exceptions: Array<{
    externalReference: string;
    localPaymentId: string | null;
    reasonCode: 'missing_local' | 'missing_provider' | 'amount_mismatch' | 'status_mismatch';
    expectedCentavos: number | null;
    actualCentavos: number | null;
  }> = [];

  for (const p of provider) {
    const l = localByRef.get(p.externalReference);
    if (!l) {
      exceptions.push({
        externalReference: p.externalReference,
        localPaymentId: null,
        reasonCode: 'missing_local',
        expectedCentavos: p.amountCentavos,
        actualCentavos: null,
      });
      continue;
    }
    if (l.amountCentavos !== p.amountCentavos) {
      exceptions.push({
        externalReference: p.externalReference,
        localPaymentId: l.id,
        reasonCode: 'amount_mismatch',
        expectedCentavos: p.amountCentavos,
        actualCentavos: l.amountCentavos,
      });
    } else if (l.status !== p.status) {
      exceptions.push({
        externalReference: p.externalReference,
        localPaymentId: l.id,
        reasonCode: 'status_mismatch',
        expectedCentavos: p.amountCentavos,
        actualCentavos: l.amountCentavos,
      });
    }
  }

  for (const l of local) {
    if (l.externalReference && !provByRef.has(l.externalReference)) {
      exceptions.push({
        externalReference: l.externalReference,
        localPaymentId: l.id,
        reasonCode: 'missing_provider',
        expectedCentavos: l.amountCentavos,
        actualCentavos: null,
      });
    }
  }

  return exceptions;
}
