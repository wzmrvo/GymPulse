import {
  BYTES_PER_GB,
  calculateProratedUpgrade,
  computePlanAllowances,
  DEFAULT_V4_PLANS,
  normalizePlanCode,
  quote,
  quoteForPlan,
  validatePricingGuards,
  type QuotePlanInput,
} from '@gympulse/shared';
import { describe, expect, it } from 'vitest';

describe('Subscription v4 Pure Quote Engine & Guard Rules (G1–G7)', () => {
  const solo = DEFAULT_V4_PLANS.find((p) => p.code === 'solo_gym')!;
  const multi = DEFAULT_V4_PLANS.find((p) => p.code === 'multi_branch')!;
  const ent = DEFAULT_V4_PLANS.find((p) => p.code === 'enterprise')!;

  it('normalizes legacy v4 plan aliases to canonical DB keys', () => {
    expect(normalizePlanCode('local')).toBe('solo_gym');
    expect(normalizePlanCode('growth')).toBe('multi_branch');
    expect(normalizePlanCode('network')).toBe('enterprise');
    expect(normalizePlanCode('global')).toBe('enterprise');
    expect(normalizePlanCode('solo_gym')).toBe('solo_gym');
    expect(normalizePlanCode('Multi_Branch')).toBe('multi_branch');
  });

  it('matches all 8 golden monthly quote values in centavos', () => {
    const golden: Array<[number, string, number]> = [
      [1, 'solo_gym', 129_000],
      [2, 'multi_branch', 249_000],
      [3, 'multi_branch', 348_000],
      [5, 'multi_branch', 546_000],
      [6, 'enterprise', 599_000],
      [10, 'enterprise', 915_000],
      [25, 'enterprise', 2_100_000],
      [26, 'enterprise', 2_159_000],
    ];

    for (const [branches, expectedPlan, expectedMonthlyCentavos] of golden) {
      const result = quote({ plans: DEFAULT_V4_PLANS, branchCount: branches, billingPeriod: 'monthly' });
      expect(result.planCode).toBe(expectedPlan);
      expect(result.monthlyTotalCentavos).toBe(expectedMonthlyCentavos);
      expect(result.totalDueCentavos).toBe(expectedMonthlyCentavos);
    }
  });

  it('computes 10-for-12 annual billing and excludes add-ons from annual discounts', () => {
    const withoutAddons = quoteForPlan({
      plan: multi,
      branchCount: 3,
      billingPeriod: 'annual',
    });
    expect(withoutAddons.monthlyTotalCentavos).toBe(348_000);
    expect(withoutAddons.annualTotalCentavos).toBe(3_480_000);
    expect(withoutAddons.annualSavingsCentavos).toBe(696_000);

    const withAddons = quoteForPlan({
      plan: multi,
      branchCount: 3,
      billingPeriod: 'annual',
      addOns: [
        { code: 'storage_10gb', name: '+10 GB Storage', unitPriceCentavos: 9_900, quantity: 1, billingFrequency: 'monthly' },
        { code: 'sms_500', name: '500 SMS Pack', unitPriceCentavos: 45_000, quantity: 1, billingFrequency: 'one_time' },
      ],
    });
    // Base + extra branch discounted (348,000 * 10 = 3,480,000)
    // Monthly add-on NOT discounted (9,900 * 12 = 118,800)
    // One-time add-on NOT discounted (45,000)
    expect(withAddons.annualTotalCentavos).toBe(3_480_000 + 118_800 + 45_000);
    expect(withAddons.annualSavingsCentavos).toBe(696_000);
  });

  it('computes per-extra-branch growth for seats, storage bytes, and SMS credits', () => {
    const soloAllow = computePlanAllowances(solo, 1);
    expect(soloAllow.staffSeats).toBe(3);
    expect(soloAllow.storageBytes).toBe(5 * BYTES_PER_GB);
    expect(soloAllow.smsMonthlyCredits).toBe(100);

    const multi4 = computePlanAllowances(multi, 4); // +2 extra branches
    expect(multi4.staffSeats).toBe(10 + 2 * 3);
    expect(multi4.storageBytes).toBe(25 * BYTES_PER_GB + 2 * 5 * BYTES_PER_GB);
    expect(multi4.smsMonthlyCredits).toBe(300);

    const ent10 = computePlanAllowances(ent, 10); // +4 extra branches
    expect(ent10.staffSeats).toBe(30 + 4 * 4);
    expect(ent10.storageBytes).toBe(100 * BYTES_PER_GB + 4 * 5 * BYTES_PER_GB);
    expect(ent10.smsMonthlyCredits).toBe(1_000 + 4 * 100);
  });

  it('passes all guard rules G1–G7 across 1–60 branches on default v4 catalog', () => {
    const guard = validatePricingGuards(DEFAULT_V4_PLANS);
    expect(guard.ok).toBe(true);
    expect(guard.violations).toEqual([]);
  });

  it('rejects bad Super Admin plan edits violating guard rules G1–G7', () => {
    const badPlans: QuotePlanInput[] = DEFAULT_V4_PLANS.map((p) =>
      p.code === 'multi_branch'
        ? {
            ...p,
            // Make extra branches so expensive that 5 branches on Multi-Branch exceeds Enterprise (6 incl.)
            extraBranchTiers: [{ fromBranch: 3, toBranch: 5, monthlyCentavos: 250_000 }],
          }
        : p,
    );
    const guard = validatePricingGuards(badPlans);
    expect(guard.ok).toBe(false);
    expect(guard.violations.length).toBeGreaterThan(0);
  });

  it('calculates prorated monthly-to-annual upgrade credits safely', () => {
    const res = calculateProratedUpgrade({
      oldPeriodTotalCentavos: 249_000,
      newPeriodTotalCentavos: 2_490_000,
      daysRemaining: 15,
      totalDaysInPeriod: 30,
    });
    expect(res.creditCentavos).toBe(124_500);
    expect(res.netDueCentavos).toBe(2_365_500);
  });
});
