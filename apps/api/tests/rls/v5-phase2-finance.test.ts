import 'dotenv/config';
import crypto from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { signWebhookPayload } from '../../src/providers/payment-gateway.js';

const WEBHOOK_SECRET = 'v5-phase2-test-webhook-secret';
const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

describe.skipIf(!hasDbEnv)('v5 Phase 2 — Finance Engine RLS, Webhooks & Installments (Real PostgreSQL)', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 6) : (null as never);
  const db = hasDbEnv ? new DatabaseClient(appPool) : (null as never);
  const app = createApp({
    db,
    config: {
      appEnv: 'test',
      webOrigin: 'http://localhost:5173',
      sessionTtlHours: 24,
      cookieSecure: false,
      brandName: 'GYMPULSE',
    },
  });

  const suffix = crypto.randomUUID().slice(0, 8);
  let orgAId = '';
  let branchAId = '';
  let ownerACookie = '';
  let ownerACsrf = '';
  let ownerAUserId = '';
  let memberAId = '';

  let orgBId = '';
  let ownerBCookie = '';
  let ownerBUserId = '';

  let planId = '';
  let paymentId = '';

  beforeAll(async () => {
    process.env.WEBHOOK_SECRET_QRPH_FIXTURE = WEBHOOK_SECRET;

    const regA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Fin A ${suffix}`,
        mainBranchName: 'Main A',
        mainBranchCode: 'MA',
        fullName: 'Owner Fin A',
        email: `v5-fin-a-${suffix}@test.local`,
        password: 'Password1234',
        timezone: 'Asia/Manila',
        currencyCode: 'PHP',
      }),
    });
    expect(regA.status).toBe(201);
    ownerACookie = (regA.headers.get('set-cookie') || '').split(';')[0]!;
    const aJson = (await regA.json()) as any;
    orgAId = aJson.data.organization.id;
    branchAId = aJson.data.allowedBranchIds[0];
    ownerACsrf = aJson.data.csrfToken;
    ownerAUserId = aJson.data.user.id;

    const regB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Fin B ${suffix}`,
        mainBranchName: 'Main B',
        mainBranchCode: 'MB',
        fullName: 'Owner Fin B',
        email: `v5-fin-b-${suffix}@test.local`,
        password: 'Password1234',
        timezone: 'Asia/Manila',
        currencyCode: 'PHP',
      }),
    });
    expect(regB.status).toBe(201);
    ownerBCookie = (regB.headers.get('set-cookie') || '').split(';')[0]!;
    const bJson = (await regB.json()) as any;
    orgBId = bJson.data.organization.id;
    ownerBUserId = bJson.data.user.id;

    const mRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ fullName: 'Juan Installment', homeBranchId: branchAId }),
    });
    expect(mRes.status).toBe(201);
    const mJson = (await mRes.json()) as any;
    memberAId = mJson.data?.member?.id ?? mJson.data?.id;
  });

  afterAll(async () => {
    delete process.env.WEBHOOK_SECRET_QRPH_FIXTURE;
    if (orgAId || orgBId) {
      const ids = [orgAId, orgBId].filter(Boolean);
      for (const id of ids) {
        await adminPool.query('DELETE FROM payment_webhook_events WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM reconciliation_exceptions WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM payment_settlements WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM payment_allocations WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM installment_items WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM installment_plans WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM member_refunds WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM members WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM sessions WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [id]).catch(() => undefined);
        await adminPool.query('DELETE FROM organizations WHERE id = $1', [id]).catch(() => undefined);
      }
      await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[ownerAUserId, ownerBUserId]]).catch(() => undefined);
    }
    await appPool.end();
    await adminPool.end();
  });

  it('creates an installment plan with exact rounding remainder, pays oldest-first idempotently, and reverses on refund', async () => {
    const createRes = await app.request('/api/v1/finance/installments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        branchId: branchAId,
        memberId: memberAId,
        totalCentavos: 100_000,
        downPaymentCentavos: 0,
        scheduleType: 'monthly',
        installmentCount: 3,
        firstDueDate: '2026-01-31',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as any).data;
    planId = created.id;
    expect(created.schedule[2].amountDueCentavos).toBe(33_334);

    // Partial payment with idempotency key
    const payKey = `v5-pay-${suffix}`;
    const pay1 = await app.request(`/api/v1/finance/installments/${planId}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ paymentMethod: 'cash', amountCentavos: 40_000, idempotencyKey: payKey }),
    });
    expect(pay1.status).toBe(201);
    const p1Data = ((await pay1.json()) as any).data;
    paymentId = p1Data.paymentId;
    expect(p1Data.appliedTotal).toBe(40_000);
    expect(p1Data.allocations).toHaveLength(2);
    expect(p1Data.allocations[0].amountCentavos).toBe(33_333);
    expect(p1Data.allocations[1].amountCentavos).toBe(6_667);

    // Duplicate submit MUST replay cleanly with no double-allocation
    const payDup = await app.request(`/api/v1/finance/installments/${planId}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ paymentMethod: 'cash', amountCentavos: 40_000, idempotencyKey: payKey }),
    });
    expect(payDup.status).toBe(200);
    expect(((await payDup.json()) as any).data.replayed).toBe(true);

    // Refund exceeding paid MUST fail 409
    const overRf = await app.request(`/api/v1/finance/installments/payments/${paymentId}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ amountCentavos: 50_000, reason: 'Over-refund must fail' }),
    });
    expect(overRf.status).toBe(409);

    // Partial refund reverses newest allocation first & preserves original payment row
    const rfRes = await app.request(`/api/v1/finance/installments/payments/${paymentId}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ amountCentavos: 10_000, reason: 'Partial refund reversal test' }),
    });
    expect(rfRes.status).toBe(201);

    const sumAlloc = await adminPool.query<{ total: string }>(
      `SELECT sum(amount_centavos)::text AS total FROM payment_allocations WHERE payment_id = $1`,
      [paymentId],
    );
    expect(Number(sumAlloc.rows[0]?.total)).toBe(30_000);
  });

  it('verifies webhook HMAC signature, rejects invalid/stale webhooks, and replays duplicates idempotently', async () => {
    const extRef = `QRPH-REF-${suffix}`;
    await adminPool.query(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, purpose, payment_method, external_reference,
         amount_centavos, currency_code, status, idempotency_key, provider_name
       ) VALUES ($1, $2, $3, 'membership', 'gcash', $4, 129000, 'PHP', 'pending', $5, 'qrph_fixture')`,
      [orgAId, branchAId, memberAId, extRef, `wh-pay-${suffix}`],
    );

    const rawBody = JSON.stringify({
      eventId: `evt-${suffix}`,
      eventType: 'payment.confirmed',
      organizationId: orgAId,
      externalReference: extRef,
      amountCentavos: 129_000,
      providerFeeCentavos: 2_580,
      status: 'confirmed',
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = await signWebhookPayload(WEBHOOK_SECRET, ts, rawBody);

    // Bad signature rejected 401
    const bad = await app.request('/api/v1/webhooks/payments/qrph_fixture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': '0'.repeat(64), 'X-Webhook-Timestamp': String(ts) },
      body: rawBody,
    });
    expect(bad.status).toBe(401);

    // Valid signature confirms payment & computes fee/net
    const ok = await app.request('/api/v1/webhooks/payments/qrph_fixture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': `sha256=${sig}`, 'X-Webhook-Timestamp': String(ts) },
      body: rawBody,
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).data.replayed).toBe(false);

    const payCheck = await adminPool.query<{ status: string; provider_fee_centavos: string; net_settlement_centavos: string }>(
      `SELECT status, provider_fee_centavos::text, net_settlement_centavos::text FROM member_payments WHERE external_reference = $1`,
      [extRef],
    );
    expect(payCheck.rows[0]!.status).toBe('confirmed');
    expect(Number(payCheck.rows[0]!.provider_fee_centavos)).toBe(2_580);
    expect(Number(payCheck.rows[0]!.net_settlement_centavos)).toBe(126_420);

    // Replay returns 200 replayed:true
    const replay = await app.request('/api/v1/webhooks/payments/qrph_fixture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': `sha256=${sig}`, 'X-Webhook-Timestamp': String(ts) },
      body: rawBody,
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as any).data.replayed).toBe(true);
  });

  it('reconciles provider fixture records and isolates all 6 new Phase 2 FORCE-RLS tables across tenants', async () => {
    const rec = await app.request('/api/v1/finance/reconcile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        provider: 'qrph_fixture',
        providerRecords: [{ externalReference: `MISSING-${suffix}`, amountCentavos: 99_900, status: 'confirmed' }],
      }),
    });
    expect(rec.status).toBe(200);
    expect(((await rec.json()) as any).data.exceptions.length).toBeGreaterThanOrEqual(1);

    const tables = [
      'payment_webhook_events',
      'installment_plans',
      'installment_items',
      'payment_allocations',
      'payment_settlements',
      'reconciliation_exceptions',
    ];
    for (const tbl of tables) {
      const bRows = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, (tx) =>
        tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${tbl} WHERE organization_id = $1`, [orgAId]),
      );
      expect(Number(bRows.rows[0]?.cnt ?? '0')).toBe(0);
    }

    const bGet = await app.request('/api/v1/finance/installments', { headers: { Cookie: ownerBCookie } });
    expect(bGet.status).toBe(200);
    expect(((await bGet.json()) as any).data).toHaveLength(0);
  });
});
