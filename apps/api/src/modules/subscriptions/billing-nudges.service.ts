import {
  formatCentavos,
  quoteForPlan,
  type BillingNudgeDto,
  type OrganizationSubscriptionDto,
} from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';
import { getConfig } from '../administration/index.js';

interface NudgePolicy extends Record<string, unknown> {
  enabled: boolean;
  cooldownDays: number;
  maxPerMonth: number;
  triggers: Record<string, boolean>;
}

const DEFAULT_POLICY: NudgePolicy = {
  enabled: true,
  cooldownDays: 14,
  maxPerMonth: 3,
  triggers: {
    trial_day_20: true,
    third_monthly_payment: true,
    renewal_recovered: true,
    monthly_receipt: true,
    annual_renewal_30d: true,
    annual_renewal_7d: true,
  },
};

export async function evaluateBillingNudges(
  tx: DbQueryClient,
  sub: OrganizationSubscriptionDto,
): Promise<BillingNudgeDto[]> {
  const policy = await getConfig<NudgePolicy>(tx, 'billing.nudges', DEFAULT_POLICY);
  if (!policy.enabled) return [];

  const q = quoteForPlan({
    plan: {
      code: sub.plan.code,
      name: sub.plan.name,
      monthlyPriceCentavos: sub.plan.monthlyPriceCentavos ?? 0,
      annualPriceCentavos: sub.plan.annualPriceCentavos,
      includedBranches: sub.plan.includedBranches,
      maxBranches: sub.plan.maxBranches,
      extraBranchTiers: sub.plan.extraBranchTiers ?? [],
      perExtraBranch: sub.plan.perExtraBranch ?? { seats: 0, storageBytes: 0, smsCredits: 0 },
      maxStaff: sub.plan.maxStaff ?? 3,
      includedStorageBytes: sub.plan.includedStorageBytes ?? 5 * 1_073_741_824,
      maxMembers: sub.plan.maxMembers ?? 150,
      smsMonthlyAllowance: sub.plan.smsMonthlyAllowance ?? 100,
      annualMonthsFree: sub.plan.annualMonthsFree ?? 2,
    },
    branchCount: sub.selectedBranchCount,
    billingPeriod: 'annual',
    currencyCode: sub.plan.currencyCode,
  });

  const paidRes = await tx.query<{ total: string; cnt: string }>(
    `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
       FROM subscription_billing_records
      WHERE organization_id = $1 AND record_type = 'payment' AND status = 'paid'`,
    [sub.organizationId],
  );
  const paidSoFarCentavos = Number(paidRes.rows[0]?.total ?? '0');
  const paidMonthlyCount = Number(paidRes.rows[0]?.cnt ?? '0');

  // Check frequency cap this month
  const shownRes = await tx.query<{ cnt: string; dismissed_keys: string[] | null }>(
    `SELECT count(*)::text AS cnt,
            array_agg(nudge_key) FILTER (
              WHERE dismissed_at IS NOT NULL
                 OR shown_at >= now() - ($2::int || ' days')::interval
            ) AS dismissed_keys
       FROM billing_nudges
      WHERE organization_id = $1
        AND shown_at >= now() - interval '30 days'`,
    [sub.organizationId, policy.cooldownDays],
  );
  const recentCount = Number(shownRes.rows[0]?.cnt ?? '0');
  const suppressedKeys = new Set(shownRes.rows[0]?.dismissed_keys ?? []);

  const candidates: BillingNudgeDto[] = [];
  const savingsText = formatCentavos(q.annualSavingsCentavos, sub.plan.currencyCode);
  const paidText = formatCentavos(paidSoFarCentavos, sub.plan.currencyCode);

  if (sub.billingPeriod === 'annual' && sub.currentPeriodEnd) {
    const daysLeft = Math.ceil((new Date(sub.currentPeriodEnd).getTime() - Date.now()) / 86_400_000);
    if (daysLeft <= 7 && daysLeft >= 0 && policy.triggers.annual_renewal_7d) {
      candidates.push({
        nudgeKey: 'annual_renewal_7d',
        triggerType: 'annual_renewal_7d',
        savingsCentavos: q.annualSavingsCentavos,
        paidSoFarCentavos,
        message: `Your annual ${sub.plan.name} term renews in ${daysLeft} day(s) — saving ${savingsText} vs monthly.`,
      });
    } else if (daysLeft <= 30 && daysLeft > 7 && policy.triggers.annual_renewal_30d) {
      candidates.push({
        nudgeKey: 'annual_renewal_30d',
        triggerType: 'annual_renewal_30d',
        savingsCentavos: q.annualSavingsCentavos,
        paidSoFarCentavos,
        message: `Your annual ${sub.plan.name} term renews in ${daysLeft} day(s). Annual billing saves ${savingsText}/year.`,
      });
    }
  } else if (sub.billingPeriod === 'monthly' && q.annualSavingsCentavos > 0) {
    if (sub.status === 'trialing' && sub.trialEndsAt) {
      const daysLeft = Math.ceil((new Date(sub.trialEndsAt).getTime() - Date.now()) / 86_400_000);
      if (daysLeft <= 10 && daysLeft >= 0 && policy.triggers.trial_day_20) {
        candidates.push({
          nudgeKey: 'trial_day_20',
          triggerType: 'trial_day_20',
          savingsCentavos: q.annualSavingsCentavos,
          paidSoFarCentavos,
          message: `Trial ends in ${daysLeft} day(s). Switch to annual and save ${savingsText} a year (${q.monthsFree} months free).`,
        });
      }
    }
    if (paidMonthlyCount >= 3 && policy.triggers.third_monthly_payment) {
      candidates.push({
        nudgeKey: 'third_monthly_payment',
        triggerType: 'third_monthly_payment',
        savingsCentavos: q.annualSavingsCentavos,
        paidSoFarCentavos,
        message: `You've paid ${paidText} so far. Switch to annual and save ${savingsText} a year.`,
      });
    } else if (policy.triggers.monthly_receipt) {
      candidates.push({
        nudgeKey: 'annual_savings_banner',
        triggerType: 'monthly_receipt',
        savingsCentavos: q.annualSavingsCentavos,
        paidSoFarCentavos,
        message:
          paidSoFarCentavos > 0
            ? `You've paid ${paidText} so far. Switch to annual and save ${savingsText} a year.`
            : `Switch to annual billing and save ${savingsText} a year (${q.monthsFree} months free).`,
      });
    }
  }

  // Filter suppressed & apply monthly cap
  const active: BillingNudgeDto[] = [];
  for (const n of candidates) {
    if (suppressedKeys.has(n.nudgeKey)) continue;
    if (recentCount + active.length >= policy.maxPerMonth && active.length > 0) break;

    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM billing_nudges
        WHERE organization_id = $1 AND nudge_key = $2 AND dismissed_at IS NULL
        ORDER BY shown_at DESC LIMIT 1`,
      [sub.organizationId, n.nudgeKey],
    );
    if (existing.rows[0]) {
      active.push({ ...n, id: existing.rows[0].id });
    } else {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO billing_nudges (
           organization_id, nudge_key, trigger_type, savings_centavos, paid_so_far_centavos, message
         ) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [sub.organizationId, n.nudgeKey, n.triggerType, n.savingsCentavos, n.paidSoFarCentavos, n.message],
      );
      active.push({ ...n, id: ins.rows[0]!.id });
    }
  }

  return active;
}

export async function dismissBillingNudge(
  tx: DbQueryClient,
  orgId: string,
  nudgeId: string,
): Promise<boolean> {
  const upd = await tx.query(
    `UPDATE billing_nudges SET dismissed_at = now()
      WHERE organization_id = $1 AND id = $2 AND dismissed_at IS NULL`,
    [orgId, nudgeId],
  );
  return (upd.rowCount ?? 0) > 0;
}
