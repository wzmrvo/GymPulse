import {
  allocatePaymentOldestFirst,
  computeInstallmentStatus,
  generateInstallmentSchedule,
  reconcilePaymentLists,
  reverseAllocationsForRefund,
} from '@gympulse/shared';
import { describe, expect, it } from 'vitest';
import { FixtureQrPhProvider, signWebhookPayload } from '../../src/providers/payment-gateway.js';

describe('v5 Phase 2 — Installment & Money Invariants (Unit)', () => {
  it('puts rounding remainder on the LAST installment and preserves exact integer centavo sum', () => {
    const rows = generateInstallmentSchedule({
      totalCentavos: 100_000, // PHP 1,000.00
      downPaymentCentavos: 0,
      scheduleType: 'monthly',
      installmentCount: 3,
      firstDueDate: '2026-01-31',
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ seqNumber: 1, dueDate: '2026-01-31', amountDueCentavos: 33_333 });
    expect(rows[1]).toEqual({ seqNumber: 2, dueDate: '2026-02-28', amountDueCentavos: 33_333 });
    expect(rows[2]).toEqual({ seqNumber: 3, dueDate: '2026-03-31', amountDueCentavos: 33_334 });
    expect(rows.reduce((s, r) => s + r.amountDueCentavos, 0)).toBe(100_000);
  });

  it('handles down payment + weekly/biweekly/custom schedules with exact sum', () => {
    const rows = generateInstallmentSchedule({
      totalCentavos: 250_000,
      downPaymentCentavos: 50_000,
      scheduleType: 'weekly',
      installmentCount: 4,
      firstDueDate: '2026-03-01',
    });
    expect(rows).toHaveLength(5);
    expect(rows[0]!.seqNumber).toBe(0);
    expect(rows[0]!.amountDueCentavos).toBe(50_000);
    expect(rows[2]!.dueDate).toBe('2026-03-08');
    expect(rows.reduce((s, r) => s + r.amountDueCentavos, 0)).toBe(250_000);
  });

  it('allocates partial payments oldest-due-first and computes early settlement unapplied remainder', () => {
    const items = [
      { id: 'i-2', seqNumber: 2, dueDate: '2026-02-01', amountDueCentavos: 50_000, amountPaidCentavos: 0 },
      { id: 'i-1', seqNumber: 1, dueDate: '2026-01-01', amountDueCentavos: 50_000, amountPaidCentavos: 10_000 },
    ];
    const partial = allocatePaymentOldestFirst(items, 65_000);
    expect(partial.allocations).toEqual([
      { installmentItemId: 'i-1', amountCentavos: 40_000 },
      { installmentItemId: 'i-2', amountCentavos: 25_000 },
    ]);
    expect(partial.unappliedCentavos).toBe(0);

    const overpay = allocatePaymentOldestFirst(items, 120_000);
    expect(overpay.unappliedCentavos).toBe(30_000);
  });

  it('reverses newest allocations first on partial refund', () => {
    const reversals = reverseAllocationsForRefund(
      [
        { installmentItemId: 'i-1', amountCentavos: 40_000 },
        { installmentItemId: 'i-2', amountCentavos: 25_000 },
      ],
      30_000,
    );
    expect(reversals).toEqual([
      { installmentItemId: 'i-2', amountCentavos: -25_000 },
      { installmentItemId: 'i-1', amountCentavos: -5_000 },
    ]);
  });

  it('marks overdue based on Asia/Manila business date comparison', () => {
    expect(computeInstallmentStatus({ amountDueCentavos: 100, amountPaidCentavos: 0, dueDate: '2026-12-25', todayManilaIso: '2026-12-26' })).toBe('overdue');
    expect(computeInstallmentStatus({ amountDueCentavos: 100, amountPaidCentavos: 100, dueDate: '2026-12-25', todayManilaIso: '2026-12-26' })).toBe('paid');
    expect(computeInstallmentStatus({ amountDueCentavos: 100, amountPaidCentavos: 50, dueDate: '2026-12-26', todayManilaIso: '2026-12-26' })).toBe('partial');
    expect(computeInstallmentStatus({ amountDueCentavos: 100, amountPaidCentavos: 0, dueDate: '2026-12-26', todayManilaIso: '2026-12-26' })).toBe('pending');
  });

  it('detects reconciliation exceptions (missing local, missing provider, amount & status mismatch)', () => {
    const exc = reconcilePaymentLists(
      [
        { id: 'p1', externalReference: 'REF-1', amountCentavos: 10_000, status: 'confirmed' },
        { id: 'p2', externalReference: 'REF-2', amountCentavos: 10_000, status: 'confirmed' },
        { id: 'p3', externalReference: 'REF-3', amountCentavos: 10_000, status: 'pending' },
      ],
      [
        { externalReference: 'REF-1', amountCentavos: 12_000, status: 'confirmed' },
        { externalReference: 'REF-3', amountCentavos: 10_000, status: 'confirmed' },
        { externalReference: 'REF-4', amountCentavos: 5_000, status: 'confirmed' },
      ],
    );
    expect(exc.map((e) => e.reasonCode).sort()).toEqual([
      'amount_mismatch',
      'missing_local',
      'missing_provider',
      'status_mismatch',
    ]);
  });

  it('verifies FixtureQrPhProvider HMAC-SHA256 webhook signatures and rejects stale/bad signatures', async () => {
    const secret = 'test-webhook-secret-v5';
    const provider = new FixtureQrPhProvider(secret);
    const nowSec = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify({
      eventId: 'evt-1',
      eventType: 'payment.confirmed',
      externalReference: 'REF-1',
      amountCentavos: 129_000,
      providerFeeCentavos: 2_580,
      status: 'confirmed',
    });
    const validSig = await signWebhookPayload(secret, nowSec, rawBody);
    const ok = await provider.verifyWebhook({
      rawBody,
      signatureHeader: `sha256=${validSig}`,
      timestampHeader: String(nowSec),
      nowMs: nowSec * 1000,
    });
    expect(ok.eventId).toBe('evt-1');
    expect(ok.providerFeeCentavos).toBe(2_580);

    await expect(
      provider.verifyWebhook({
        rawBody,
        signatureHeader: 'sha256=' + '0'.repeat(64),
        timestampHeader: String(nowSec),
        nowMs: nowSec * 1000,
      }),
    ).rejects.toThrow(/Invalid webhook signature/i);

    await expect(
      provider.verifyWebhook({
        rawBody,
        signatureHeader: validSig,
        timestampHeader: String(nowSec - 600),
        nowMs: nowSec * 1000,
      }),
    ).rejects.toThrow(/tolerance/i);
  });
});
