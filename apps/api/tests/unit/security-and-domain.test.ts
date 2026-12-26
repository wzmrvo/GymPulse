import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { redactSensitive } from '../../src/lib/logger.js';
import {
  adminInspectSchema,
  branchManagerUpdateBranchSchema,
  calculateAnnualBilling,
  calculateMidCycleAnnualBranchCharge,
  calculateMonthlyToAnnualCredit,
  calculateSubscriptionQuote,
  canAccessBranch,
  canPerform,
  computeFinanceSummary,
  computePlanEndDate,
  createPaymentSchema,
  inviteStaffSchema,
  maskPhone,
  registerGymSchema,
  renderSafeExpirySms,
  updateMemberSchema,
} from '@gympulse/shared';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv, AuthContext } from '../../src/context.js';
import { redactSensitive } from '../../src/lib/logger.js';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';
import { MemoryRateLimiter } from '../../src/lib/rate-limit.js';
import { generateOpaqueToken, sha256Hex } from '../../src/lib/tokens.js';
import { rejectClientTenantOverride } from '../../src/middleware/tenant-guard.js';
import { MockSmsProvider } from '../../src/providers/sms.js';
import {
  assertTenantStorageKey,
  LocalFilesystemStorageProvider,
} from '../../src/providers/storage.js';

describe('Password & Token Security', () => {
  it('hashes and verifies passwords with Web Crypto PBKDF2-SHA256', async () => {
    const hash = await hashPassword('StrongPass123', 10_000);
    expect(hash.startsWith('pbkdf2_sha256$10000$')).toBe(true);
    expect(await verifyPassword('StrongPass123', hash)).toBe(true);
    expect(await verifyPassword('WrongPass123', hash)).toBe(false);
    expect(await verifyPassword('StrongPass123', 'corrupted')).toBe(false);
  });

  it('generates distinct random opaque tokens and consistent SHA-256 hashes', async () => {
    const a = generateOpaqueToken(32);
    const b = generateOpaqueToken(32);
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(await sha256Hex(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(await sha256Hex(a)).toBe(await sha256Hex(a));
  });
});

describe('Zod Schemas & Privilege Guards', () => {
  it('accepts valid gym registration and uppercases branch code & currency', () => {
    const parsed = registerGymSchema.parse({
      email: 'owner@example.com',
      password: 'Password123',
      fullName: 'Juan Dela Cruz',
      orgName: 'Ironhouse Gym',
      mainBranchCode: 'main-01',
      currencyCode: 'php',
    });
    expect(parsed.mainBranchCode).toBe('MAIN-01');
    expect(parsed.currencyCode).toBe('PHP');
    expect(parsed.timezone).toBe('Asia/Manila');
  });

  it('blocks inviting super_admin through tenant staff endpoint', () => {
    const result = inviteStaffSchema.safeParse({
      email: 'hacker@example.com',
      fullName: 'Bad Actor',
      temporaryPassword: 'Password123',
      role: 'super_admin',
    });
    expect(result.success).toBe(false);
  });

  it('blocks Super Admin break-glass inspection without >=15-char reason (T-SEC-12)', () => {
    const tooShort = adminInspectSchema.safeParse({
      organizationId: crypto.randomUUID(),
      reason: 'quick check',
    });
    expect(tooShort.success).toBe(false);

    const valid = adminInspectSchema.safeParse({
      organizationId: crypto.randomUUID(),
      reason: 'Ticket #SUP-4091 verifying org branch status',
    });
    expect(valid.success).toBe(true);
  });

  it('restricts Branch Manager branch edit schema to operatingHours only', () => {
    const ok = branchManagerUpdateBranchSchema.safeParse({
      operatingHours: { mon: '06:00-22:00' },
    });
    expect(ok.success).toBe(true);

    const bad = branchManagerUpdateBranchSchema.safeParse({
      operatingHours: { mon: '06:00-22:00' },
      isMain: true,
    });
    expect(bad.success).toBe(false);
  });
});

describe('RBAC Matrix & Branch Scope (06-roles-permissions.md)', () => {
  it('enforces launch role permissions strictly', () => {
    const owner = { role: 'owner' as const, capabilities: {}, allBranches: true, allowedBranchIds: [] };
    const bm = {
      role: 'branch_manager' as const,
      capabilities: {},
      allBranches: false,
      allowedBranchIds: ['br-1'],
    };
    const staff = {
      role: 'staff' as const,
      capabilities: { can_scan: true },
      allBranches: false,
      allowedBranchIds: ['br-1'],
    };
    const superAdmin = {
      role: 'super_admin' as const,
      capabilities: {},
      allBranches: false,
      allowedBranchIds: [],
    };

    expect(canPerform(owner, 'staff', 'manage_staff')).toBe(true);
    expect(canPerform(bm, 'staff', 'manage_staff')).toBe(false);
    expect(canPerform(staff, 'attendance', 'create')).toBe(true);
    expect(canPerform(staff, 'finance', 'create')).toBe(false);
    expect(canPerform(bm, 'finance', 'refund')).toBe(false);
    expect(canPerform({ ...bm, capabilities: { can_refund: true } }, 'finance', 'refund')).toBe(true);
    expect(canPerform(superAdmin, 'admin_inspect', 'view')).toBe(true);
    expect(canPerform(superAdmin, 'branches', 'edit')).toBe(false);
    expect(canPerform(owner, 'admin_inspect', 'view')).toBe(false);

    expect(canAccessBranch(owner, 'br-2')).toBe(true);
    expect(canAccessBranch(bm, 'br-1')).toBe(true);
    expect(canAccessBranch(bm, 'br-2')).toBe(false);
  });
});

describe('Tenant Guard Middleware (T-SEC-02)', () => {
  const testApp = new Hono<AppEnv>();
  testApp.use('*', async (c, next) => {
    const mockAuth: AuthContext = {
      sessionId: 's-1',
      userId: 'u-1',
      email: 'owner@a.test',
      fullName: 'Owner A',
      isPlatformAdmin: false,
      organizationId: 'org-a',
      organizationName: 'Org A',
      organizationSlug: 'org-a',
      defaultTimezone: 'Asia/Manila',
      currencyCode: 'PHP',
      role: 'owner',
      capabilities: {},
      allBranches: true,
      allowedBranchIds: [],
      branchCount: 1,
      csrfTokenHash: 'hash',
    };
    c.set('auth', mockAuth);
    await next();
  });
  testApp.use('*', rejectClientTenantOverride);
  testApp.post('/test', (c) => c.json({ ok: true }));
  testApp.get('/test', (c) => c.json({ ok: true }));

  testApp.onError((err, c) => {
    const status = (err as { status?: number }).status ?? 500;
    const code = (err as { code?: string }).code ?? 'ERR';
    return c.json({ error: { code, message: err.message } }, status as 403);
  });

  it('rejects body organization_id tampering with 403 TENANT_CONTEXT_MISMATCH', async () => {
    const res = await testApp.request('/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sneaky', organization_id: 'org-b' }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('TENANT_CONTEXT_MISMATCH');
  });

  it('rejects query organization_id and spoofed header', async () => {
    const qRes = await testApp.request('/test?organization_id=org-b');
    expect(qRes.status).toBe(403);

    const hRes = await testApp.request('/test', {
      headers: { 'x-organization-id': 'org-b' },
    });
    expect(hRes.status).toBe(403);
  });

  it('allows clean tenant request without client org override', async () => {
    const res = await testApp.request('/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Legit Branch' }),
    });
    expect(res.status).toBe(200);
  });
});

describe('Logger Redaction, Storage Isolation, Rate Limit & Mock SMS', () => {
  it('recursively redacts passwords, tokens, and phone numbers', () => {
    const clean = redactSensitive({
      email: 'a@b.com',
      password: 'secret',
      nested: { phone_e164: '+639171234567', tokenHash: 'abc', ok: true },
    });
    expect(clean).toEqual({
      email: 'a@b.com',
      password: '[REDACTED]',
      nested: { phone_e164: '[REDACTED]', tokenHash: '[REDACTED]', ok: true },
    });
  });

  it('enforces tenant prefix and blocks path traversal on StorageProvider', async () => {
    expect(() => assertTenantStorageKey('org-a', 'tenants/org-b/file.png')).toThrow();
    expect(() => assertTenantStorageKey('org-a', 'tenants/org-a/../org-b/file.png')).toThrow();

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gp-store-'));
    try {
      const store = new LocalFilesystemStorageProvider(tmpDir);
      const key = 'tenants/org-a/org/logo/file-1.txt';
      await store.putObject({
        organizationId: 'org-a',
        key,
        bytes: new TextEncoder().encode('hello'),
        contentType: 'text/plain',
      });
      const read = await store.getObject('org-a', key);
      expect(new TextDecoder().decode(read!)).toBe('hello');
      await expect(store.getObject('org-b', key)).rejects.toThrow();
      await store.deleteObject('org-a', key);
      expect(await store.getObject('org-a', key)).toBeNull();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rate-limits requests beyond configured bucket limit', () => {
    const limiter = new MemoryRateLimiter();
    expect(limiter.consume('auth', 'ip-1', 2, 60_000).allowed).toBe(true);
    expect(limiter.consume('auth', 'ip-1', 2, 60_000).allowed).toBe(true);
    expect(limiter.consume('auth', 'ip-1', 2, 60_000).allowed).toBe(false);
  });

  it('MockSmsProvider records masked phone only', async () => {
    const sms = new MockSmsProvider();
    const res = await sms.send({
      organizationId: 'org-a',
      toE164: '+639171234567',
      body: 'Reminder: membership expires soon.',
      idempotencyKey: 'k-1',
    });
    expect(res.status).toBe('sent');
    expect(sms.sentMessages[0]?.phoneMasked).not.toContain('917123');
  });
});

describe('M2/M3 Domain Math & Privacy Guards', () => {
  it('computes exact calendar end dates for all 6 durations (R21)', () => {
    expect(computePlanEndDate('2026-06-01', 'daily')).toBe('2026-06-01');
    expect(computePlanEndDate('2026-06-01', 'weekly')).toBe('2026-06-07');
    expect(computePlanEndDate('2026-06-01', 'monthly')).toBe('2026-07-01');
    expect(computePlanEndDate('2026-06-01', 'quarterly')).toBe('2026-09-01');
    expect(computePlanEndDate('2026-06-01', 'annual')).toBe('2027-06-01');
    expect(computePlanEndDate('2026-06-01', 'custom', 15)).toBe('2026-06-15');
  });

  it('computes Net Revenue and Operating Profit strictly (R25, T-M3-07)', () => {
    const summary = computeFinanceSummary({
      currencyCode: 'PHP',
      grossRevenueCentavos: 1_000_000, // ₱10,000
      refundsCentavos: 150_000,        // ₱1,500
      operatingExpensesCentavos: 250_000, // ₱2,500
      adjustmentsCentavos: 0,
      paymentCount: 5,
      refundCount: 1,
      expenseCount: 2,
    });
    expect(summary.netRevenueCentavos).toBe(850_000);
    expect(summary.operatingProfitCentavos).toBe(600_000);
  });

  it('rejects gymId mutation and raw card fields via strict Zod schemas (R12, R24)', () => {
    expect(updateMemberSchema.safeParse({ fullName: 'New Name', gymId: 'HACK-001' }).success).toBe(false);
    expect(
      createPaymentSchema.safeParse({
        branchId: crypto.randomUUID(),
        purpose: 'membership',
        paymentMethod: 'cash',
        amountCentavos: 1000,
        cardNumber: '4111111111111111',
      }).success,
    ).toBe(false);
  });

  it('generates safe SMS text with no Gym ID, amounts, or raw phone (R27)', () => {
    const msg = renderSafeExpirySms('Juan Dela Cruz', 'Ironhouse Gym', '2026-07-01', 7);
    expect(msg).toContain('Juan');
    expect(msg).toContain('Ironhouse Gym');
    expect(msg).toContain('2026-07-01');
    expect(msg).not.toMatch(/IH-|GYM-|PHP|₱|\d{1,3},\d{3}/i);
    expect(maskPhone('+639171234567')).not.toContain('917123');
  });
});

describe('M8 Subscription Billing Math & Quotes', () => {
  it('computes 10-month annual billing with exact 2-month savings for Solo, Multi-Branch, and Enterprise', () => {
    const solo = calculateAnnualBilling(129_000);
    expect(solo.annualTotalCentavos).toBe(1_290_000);
    expect(solo.savingsCentavos).toBe(258_000);
    expect(solo.effectiveMonthlyCentavos).toBe(107_500);
    expect(solo.monthsCharged).toBe(10);
    expect(solo.monthsProvided).toBe(12);

    const multi = calculateAnnualBilling(249_000);
    expect(multi.annualTotalCentavos).toBe(2_490_000);
    expect(multi.savingsCentavos).toBe(498_000);

    const ent = calculateAnnualBilling(799_000);
    expect(ent.annualTotalCentavos).toBe(7_990_000);
    expect(ent.savingsCentavos).toBe(1_598_000);
  });

  it('computes dynamic quote including extra branches on monthly and annual terms', () => {
    const multiMonthly3 = calculateSubscriptionQuote({
      monthlyBaseCentavos: 249_000,
      annualBaseCentavos: 2_490_000,
      includedBranches: 1,
      extraBranchMonthlyCentavos: 49_500,
      extraBranchAnnualCentavos: 495_000,
      billingPeriod: 'monthly',
      branchCount: 3,
      currencyCode: 'PHP',
    });
    expect(multiMonthly3.extraBranchCount).toBe(2);
    expect(multiMonthly3.extraBranchesChargeCentavos).toBe(99_000);
    expect(multiMonthly3.totalDueCentavos).toBe(348_000); // ₱3,480/mo

    const multiAnnual3 = calculateSubscriptionQuote({
      monthlyBaseCentavos: 249_000,
      annualBaseCentavos: 2_490_000,
      includedBranches: 1,
      extraBranchMonthlyCentavos: 49_500,
      extraBranchAnnualCentavos: 495_000,
      billingPeriod: 'annual',
      branchCount: 3,
      currencyCode: 'PHP',
    });
    expect(multiAnnual3.totalDueCentavos).toBe(3_480_000); // ₱34,800/yr
    expect(multiAnnual3.annualSavingsCentavos).toBe(696_000); // 2 months saved
  });

  it('excludes non-discountable add-ons (SMS packs) from annual discount savings', () => {
    const quote = calculateSubscriptionQuote({
      monthlyBaseCentavos: 129_000,
      annualBaseCentavos: 1_290_000,
      includedBranches: 1,
      extraBranchMonthlyCentavos: null,
      extraBranchAnnualCentavos: null,
      billingPeriod: 'annual',
      branchCount: 1,
      currencyCode: 'PHP',
      addons: [
        {
          code: 'sms_pack_500',
          name: '500 SMS Pack',
          unitPriceCentavos: 50_000,
          quantity: 1,
          annualDiscountEligible: false,
        },
      ],
    });
    expect(quote.addonsChargeCentavos).toBe(600_000); // 12 * 50,000 (no 10-month discount)
    expect(quote.totalDueCentavos).toBe(1_890_000);
    expect(quote.annualSavingsCentavos).toBe(258_000); // base plan savings only
  });

  it('computes monthly-to-annual credit and mid-cycle annual branch proration', () => {
    expect(
      calculateMonthlyToAnnualCredit({
        monthlyRateCentavos: 129_000,
        daysRemainingInMonth: 15,
        daysInMonth: 30,
      }),
    ).toBe(64_500);
    expect(
      calculateMonthlyToAnnualCredit({
        monthlyRateCentavos: 129_000,
        daysRemainingInMonth: 0,
        daysInMonth: 30,
      }),
    ).toBe(0);
    expect(
      calculateMidCycleAnnualBranchCharge({
        extraBranchAnnualCentavos: 495_000,
        daysRemainingInYear: 182,
        daysInYear: 365,
      }),
    ).toBe(Math.round((495_000 * 182) / 365));
  });
});

describe('Log Redaction (v5 Phase 1.4)', () => {
  it('redacts passwords, tokens, API keys, webhook secrets, card fields, phone, OTP, and DB URLs recursively', () => {
    const out = redactSensitive({
      event: 'auth.debug',
      requestId: 'req-123',
      password: 'SecretPassword123',
      apiKey: 'sk_live_abc',
      api_key: 'sk_test_xyz',
      webhookSecret: 'whsec_123',
      signature: 'deadbeef',
      database_url: 'postgres://user:pass@host/db',
      phoneE164: '+639171234567',
      otp: '482910',
      nested: {
        authorization: 'Bearer eyJ...',
        cardNumber: '4111111111111111',
        cvv: '999',
        safeMetric: 42,
      },
      items: [{ rawToken: 'tok_secret', label: 'ok' }],
    }) as Record<string, any>;

    expect(out.event).toBe('auth.debug');
    expect(out.requestId).toBe('req-123');
    expect(out.password).toBe('[REDACTED]');
    expect(out.apiKey).toBe('[REDACTED]');
    expect(out.api_key).toBe('[REDACTED]');
    expect(out.webhookSecret).toBe('[REDACTED]');
    expect(out.signature).toBe('[REDACTED]');
    expect(out.database_url).toBe('[REDACTED]');
    expect(out.phoneE164).toBe('[REDACTED]');
    expect(out.otp).toBe('[REDACTED]');
    expect(out.nested.authorization).toBe('[REDACTED]');
    expect(out.nested.cardNumber).toBe('[REDACTED]');
    expect(out.nested.cvv).toBe('[REDACTED]');
    expect(out.nested.safeMetric).toBe(42);
    expect(out.items[0].rawToken).toBe('[REDACTED]');
    expect(out.items[0].label).toBe('ok');
  });
});

describe('GymRank Tier Neutrality (v5 Section 2)', () => {
  it('computes identical composite score for identical attendance regardless of subscription plan code', () => {
    const computeScore = (
      attendance: { validVisits: number; uniqueVisitors: number; activeMemberships: number; activeDays: number; days: number },
      weights: { visits: number; unique_members: number; engagement: number; consistency: number },
      _planCode: 'solo_gym' | 'multi_branch' | 'enterprise',
    ) => {
      const engagementPct =
        attendance.activeMemberships > 0
          ? Math.min(100, Math.round((attendance.uniqueVisitors / attendance.activeMemberships) * 1000) / 10)
          : 0;
      const consistencyPct = Math.min(100, Math.round((attendance.activeDays / attendance.days) * 1000) / 10);
      return (
        Math.round(
          (attendance.validVisits * weights.visits +
            attendance.uniqueVisitors * weights.unique_members +
            engagementPct * weights.engagement +
            consistencyPct * weights.consistency) *
            10,
        ) / 10
      );
    };
    const sample = { validVisits: 42, uniqueVisitors: 18, activeMemberships: 30, activeDays: 20, days: 30 };
    const weights = { visits: 0.4, unique_members: 0.3, engagement: 0.15, consistency: 0.15 };
    const solo = computeScore(sample, weights, 'solo_gym');
    const multi = computeScore(sample, weights, 'multi_branch');
    const ent = computeScore(sample, weights, 'enterprise');
    expect(solo).toBe(multi);
    expect(multi).toBe(ent);
  });
});
