import { getLocalDateInTimezone } from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';

/**
 * Returns the YYYY-MM billing/credit period in Asia/Manila time (ASSUMED business TZ).
 */
export function getSmsPeriodKeyManila(date = new Date()): string {
  return getLocalDateInTimezone(date, 'Asia/Manila').slice(0, 7); // YYYY-MM
}

/**
 * Returns the exact UTC instant corresponding to 00:00:00 Asia/Manila on the 1st of the next month.
 * Asia/Manila is UTC+8 year-round (no DST), so YYYY-MM-01T00:00:00+08:00 = previous day 16:00:00Z.
 */
export function getManilaMonthEndExpiry(date = new Date()): Date {
  const periodKey = getSmsPeriodKeyManila(date);
  const [yStr, mStr] = periodKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return new Date(`${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+08:00`);
}

function currentPeriodKey(date = new Date()): string {
  return getSmsPeriodKeyManila(date);
}

export async function getSmsCreditBalance(tx: DbQueryClient, orgId: string): Promise<number> {
  const res = await tx.query<{ bal: string }>(
    `SELECT COALESCE(sum(credits_delta), 0)::text AS bal
       FROM sms_credit_ledger
      WHERE organization_id = $1
        AND (expires_at IS NULL OR expires_at > now())`,
    [orgId],
  );
  return Math.max(0, Number(res.rows[0]?.bal ?? '0'));
}

/**
 * Grants the current month's included SMS credits (no rollover: expires at end of month)
 * once per organization per YYYY-MM period. Trial accounts receive `trialCap` (default 20).
 */
export async function ensureMonthlySmsGrant(
  tx: DbQueryClient,
  args: {
    orgId: string;
    monthlyAllowance: number;
    isTrial: boolean;
    trialCap: number;
  },
): Promise<number> {
  const now = new Date();
  const periodKey = getSmsPeriodKeyManila(now);
  const grantAmount = args.isTrial
    ? Math.min(args.trialCap, args.monthlyAllowance)
    : Math.max(0, args.monthlyAllowance);

  if (grantAmount <= 0) return getSmsCreditBalance(tx, args.orgId);

  const endOfMonth = getManilaMonthEndExpiry(now);

  await tx.query(
    `INSERT INTO sms_credit_ledger (
       organization_id, entry_type, credits_delta, source_ref, period_key,
       expires_at, notes, idempotency_key
     ) VALUES ($1, 'monthly_grant', $2, $3, $4, $5, $6, $7)
     ON CONFLICT (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [
      args.orgId,
      grantAmount,
      args.isTrial ? 'trial_monthly_cap' : 'plan_monthly_allowance',
      periodKey,
      endOfMonth,
      args.isTrial ? `Trial SMS cap (${grantAmount}) for ${periodKey}` : `Monthly included SMS credits (${grantAmount}) for ${periodKey}`,
      `monthly-grant:${periodKey}`,
    ],
  );

  return getSmsCreditBalance(tx, args.orgId);
}

/**
 * Atomically debits SMS credits inside a transaction protected by an org-scoped
 * advisory lock so concurrent sends can never overdraft the ledger.
 */
export async function debitSmsCreditsAtomic(
  tx: DbQueryClient,
  args: {
    orgId: string;
    credits: number;
    sourceRef: string;
    idempotencyKey: string;
    actorUserId?: string | null;
    notes?: string | null;
  },
): Promise<{ ok: boolean; balanceAfter: number; alreadyDebited: boolean }> {
  const amount = Math.max(1, Math.floor(args.credits));
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`sms_ledger:${args.orgId}`]);

  const dup = await tx.query<{ id: string }>(
    `SELECT id FROM sms_credit_ledger WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [args.orgId, args.idempotencyKey],
  );
  if (dup.rows[0]) {
    return {
      ok: true,
      balanceAfter: await getSmsCreditBalance(tx, args.orgId),
      alreadyDebited: true,
    };
  }

  const balance = await getSmsCreditBalance(tx, args.orgId);
  if (balance < amount) {
    return { ok: false, balanceAfter: balance, alreadyDebited: false };
  }

  await tx.query(
    `INSERT INTO sms_credit_ledger (
       organization_id, entry_type, credits_delta, source_ref, period_key,
       notes, actor_user_id, idempotency_key
     ) VALUES ($1, 'debit', $2, $3, $4, $5, $6, $7)`,
    [
      args.orgId,
      -amount,
      args.sourceRef,
      currentPeriodKey(),
      args.notes ?? `SMS debit (${amount} credit)`,
      args.actorUserId ?? null,
      args.idempotencyKey,
    ],
  );

  return { ok: true, balanceAfter: balance - amount, alreadyDebited: false };
}

/**
 * Refunds previously debited SMS credits when provider delivery fails or throws.
 * Idempotent via `idempotencyKey` so duplicate retries can never over-credit.
 */
export async function refundSmsCreditsAtomic(
  tx: DbQueryClient,
  args: {
    orgId: string;
    credits: number;
    sourceRef: string;
    idempotencyKey: string;
    actorUserId?: string | null;
    notes?: string | null;
  },
): Promise<number> {
  const amount = Math.max(1, Math.floor(args.credits));
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`sms_ledger:${args.orgId}`]);

  await tx.query(
    `INSERT INTO sms_credit_ledger (
       organization_id, entry_type, credits_delta, source_ref, period_key,
       notes, actor_user_id, idempotency_key
     ) VALUES ($1, 'adjustment', $2, $3, $4, $5, $6, $7)
     ON CONFLICT (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [
      args.orgId,
      amount,
      args.sourceRef,
      currentPeriodKey(),
      args.notes ?? `Automatic refund for failed SMS delivery (+${amount} credit)`,
      args.actorUserId ?? null,
      args.idempotencyKey,
    ],
  );

  return getSmsCreditBalance(tx, args.orgId);
}

export async function grantSmsPackCredits(
  tx: DbQueryClient,
  args: {
    orgId: string;
    credits: number;
    validityMonths: number;
    sourceRef: string;
    actorUserId?: string | null;
    idempotencyKey?: string;
    notes?: string | null;
  },
): Promise<number> {
  const expiresAt = new Date(Date.now() + Math.max(1, args.validityMonths) * 30 * 86_400_000);
  await tx.query(
    `INSERT INTO sms_credit_ledger (
       organization_id, entry_type, credits_delta, source_ref, period_key,
       expires_at, notes, actor_user_id, idempotency_key
     ) VALUES ($1, 'pack_purchase', $2, $3, $4, $5, $6, $7, $8)`,
    [
      args.orgId,
      Math.max(1, Math.floor(args.credits)),
      args.sourceRef,
      currentPeriodKey(),
      expiresAt,
      args.notes ?? `Purchased SMS pack (+${args.credits} credits, valid ${args.validityMonths} months)`,
      args.actorUserId ?? null,
      args.idempotencyKey ?? null,
    ],
  );
  return getSmsCreditBalance(tx, args.orgId);
}
