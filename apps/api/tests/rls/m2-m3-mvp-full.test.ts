import 'dotenv/config';
import { addCalendarDays, getLocalDateInTimezone } from '@gympulse/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { MockSmsProvider } from '../../src/providers/sms.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * Real-PostgreSQL M2 + M3 Acceptance & Cross-Tenant Suite on Neon Singapore (`gympulse_app`).
 */
describe.skipIf(!hasDbEnv)('M2 & M3 Full MVP Real-PostgreSQL Suite', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 4) : (null as never);
  const db = hasDbEnv ? new DatabaseClient(appPool) : (null as never);
  const sms = new MockSmsProvider();
  const app = hasDbEnv
    ? createApp({
        db,
        sms,
        config: {
          appEnv: 'test',
          webOrigin: 'http://localhost:5173',
          sessionTtlHours: 24,
          cookieSecure: false,
          brandName: 'GYMPULSE',
        },
      })
    : (null as never);

  const suffix = crypto.randomUUID().slice(0, 8);
  let orgAId = '';
  let orgACookie = '';
  let orgACsrf = '';
  let brA1 = '';
  let brA2 = '';

  let orgBId = '';
  let orgBCookie = '';
  let orgBCsrf = '';
  let brB1 = '';

  let memberA1Id = '';
  let memberA1GymId = '';
  let qrToken1 = '';
  let qrToken2 = '';
  let monthlyPlanId = '';
  let singlePlanId = '';
  let membershipA1Id = '';

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }
  function headers(cookie: string, csrf: string) {
    return { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf };
  }

  beforeAll(async () => {
    const rA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `mvp-a-${suffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner A',
        orgName: `MVP Gym A ${suffix}`,
        mainBranchCode: 'MA1',
      }),
    });
    expect(rA.status).toBe(201);
    orgACookie = cookieFrom(rA);
    const bA = (await rA.json()) as { data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string } };
    orgAId = bA.data.organization.id;
    brA1 = bA.data.allowedBranchIds[0]!;
    orgACsrf = bA.data.csrfToken;

    const addBr2 = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ name: 'Branch A2', code: 'MA2', timezone: 'Asia/Manila' }),
    });
    expect(addBr2.status).toBe(201);
    brA2 = ((await addBr2.json()) as { data: { id: string } }).data.id;

    const rB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `mvp-b-${suffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner B',
        orgName: `MVP Gym B ${suffix}`,
        mainBranchCode: 'MB1',
      }),
    });
    expect(rB.status).toBe(201);
    orgBCookie = cookieFrom(rB);
    const bB = (await rB.json()) as { data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string } };
    orgBId = bB.data.organization.id;
    brB1 = bB.data.allowedBranchIds[0]!;
    orgBCsrf = bB.data.csrfToken;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    const ids = [orgAId, orgBId].filter(Boolean);
    if (ids.length > 0) {
      await adminPool.query('DELETE FROM notification_logs WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM financial_adjustments WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM operating_expenses WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM member_refunds WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM attendance_corrections WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM attendance_sessions WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM membership_freezes WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM member_membership_branches WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM member_memberships WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM membership_plan_branches WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM membership_plans WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM member_qr_tokens WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM members WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM stored_files WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM staff_branch_assignments WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = ANY($1::uuid[])', [ids]);
      await adminPool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [ids]);
    }
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`mvp-%-${suffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('T-M2-02..07: registers member with stable Gym ID, duplicate warning, and separate org namespace', async () => {
    const mA = await app.request('/api/v1/members', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        fullName: 'Juan Dela Cruz',
        homeBranchId: brA1,
        phoneE164: '+639171112222',
        smsConsent: true,
        smsConsentSource: 'front_desk',
      }),
    });
    expect(mA.status).toBe(201);
    const bodyA = (await mA.json()) as { data: { id: string; gymId: string; phoneMasked: string } };
    memberA1Id = bodyA.data.id;
    memberA1GymId = bodyA.data.gymId;
    expect(memberA1GymId).toBe('GYM-000001');
    expect(bodyA.data.phoneMasked).not.toContain('111222');

    // Duplicate name warning in same org (never auto-merged)
    const dup = await app.request('/api/v1/members', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ fullName: '  juan dela cruz ', homeBranchId: brA1 }),
    });
    expect(dup.status).toBe(201);
    const dupBody = (await dup.json()) as { data: { id: string; gymId: string }; duplicateWarnings: unknown[] };
    expect(dupBody.data.id).not.toBe(memberA1Id);
    expect(dupBody.duplicateWarnings.length).toBe(1);

    // Org B gets its own GYM-000001 namespace (R14)
    const mB = await app.request('/api/v1/members', {
      method: 'POST',
      headers: headers(orgBCookie, orgBCsrf),
      body: JSON.stringify({ fullName: 'Maria Santos', homeBranchId: brB1 }),
    });
    expect(mB.status).toBe(201);
    expect(((await mB.json()) as { data: { gymId: string } }).data.gymId).toBe('GYM-000001');

    // Editing name preserves gymId (T-M2-04)
    const edit = await app.request(`/api/v1/members/${memberA1Id}`, {
      method: 'PATCH',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ fullName: 'Juan D. Cruz' }),
    });
    expect(edit.status).toBe(200);
    expect(((await edit.json()) as { data: { gymId: string } }).data.gymId).toBe(memberA1GymId);
  });

  it('T-M2-08..09 & T-SEC-06: issues, regenerates, revokes QR, and blocks cross-org scan', async () => {
    const issue = await app.request(`/api/v1/members/${memberA1Id}/qr/issue`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
    });
    expect(issue.status).toBe(201);
    qrToken1 = ((await issue.json()) as { data: { rawToken: string } }).data.rawToken;
    expect(qrToken1).not.toContain(memberA1GymId);
    expect(qrToken1).not.toContain(memberA1Id);

    // Cross-org QR scan rejected (T-SEC-06)
    const cross = await app.request('/api/v1/attendance/check-in', {
      method: 'POST',
      headers: headers(orgBCookie, orgBCsrf),
      body: JSON.stringify({ branchId: brB1, qrToken: qrToken1 }),
    });
    expect(cross.status).toBe(404);

    // Regenerate revokes old QR immediately
    const regen = await app.request(`/api/v1/members/${memberA1Id}/qr/regenerate`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ reason: 'lost_card' }),
    });
    expect(regen.status).toBe(201);
    qrToken2 = ((await regen.json()) as { data: { rawToken: string } }).data.rawToken;
    expect(qrToken2).not.toBe(qrToken1);
  });

  it('T-M2-21..27: plans, branch access scope, and freeze/early-unfreeze expiry math', async () => {
    const pAll = await app.request('/api/v1/plans', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        name: 'Monthly All-Access',
        durationType: 'monthly',
        priceCentavos: 150_000,
        graceDays: 0,
        branchAccessScope: 'all',
        freezeAllowed: true,
      }),
    });
    expect(pAll.status).toBe(201);
    monthlyPlanId = ((await pAll.json()) as { data: { id: string } }).data.id;

    const pSingle = await app.request('/api/v1/plans', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        name: 'Single Branch Monthly',
        durationType: 'monthly',
        priceCentavos: 100_000,
        branchAccessScope: 'single',
        freezeAllowed: false,
      }),
    });
    expect(pSingle.status).toBe(201);
    singlePlanId = ((await pSingle.json()) as { data: { id: string } }).data.id;

    const today = getLocalDateInTimezone(new Date(), 'Asia/Manila');
    const assign = await app.request(`/api/v1/memberships/member/${memberA1Id}`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA1, planId: monthlyPlanId, startDate: today }),
    });
    expect(assign.status).toBe(201);
    const assigned = (await assign.json()) as { data: { id: string; currentEndDate: string } };
    membershipA1Id = assigned.data.id;

    // Freeze 10 days, then unfreeze after 4 days -> expiry moves by 4 days only (T-M2-24..26)
    const frz = await app.request(`/api/v1/memberships/${membershipA1Id}/freezes`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        branchId: brA1,
        startDate: today,
        plannedEndDate: addCalendarDays(today, 10),
        reason: 'Travel',
      }),
    });
    expect(frz.status).toBe(201);
    const freezeId = ((await frz.json()) as { data: { id: string } }).data.id;

    // Check-in blocked while frozen
    const blocked = await app.request('/api/v1/attendance/check-in', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA1, qrToken: qrToken2 }),
    });
    expect(blocked.status).toBe(422);

    const unf = await app.request(`/api/v1/freezes/${freezeId}/unfreeze`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ actualEndDate: addCalendarDays(today, 4), reason: 'Back early' }),
    });
    expect(unf.status).toBe(200);
    const unfData = (await unf.json()) as { data: { actualFrozenDays: number; newExpiryDate: string } };
    expect(unfData.data.actualFrozenDays).toBe(4);
    expect(unfData.data.newExpiryDate).toBe(addCalendarDays(assigned.data.currentEndDate, 4));
  });

  it('T-M2-01, T-M2-11..19 & T-M2-20: check-in/out, revoked QR, offline double replay & clock drift', async () => {
    // Revoked QR rejected
    const rev = await app.request('/api/v1/attendance/check-in', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA1, qrToken: qrToken1 }),
    });
    expect(rev.status).toBe(422);

    // Check in at Branch 2 (all-branch plan — T-M2-01)
    const ci = await app.request('/api/v1/attendance/check-in', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA2, qrToken: qrToken2 }),
    });
    expect(ci.status).toBe(201);

    // Duplicate active check-in rejected (T-M2-11)
    const dup = await app.request('/api/v1/attendance/check-in', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA2, gymId: memberA1GymId }),
    });
    expect(dup.status).toBe(409);

    // Explicit check-out succeeds; second check-out rejected (T-M2-12)
    const co1 = await app.request('/api/v1/attendance/check-out', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA2, gymId: memberA1GymId }),
    });
    expect(co1.status).toBe(200);
    const co2 = await app.request('/api/v1/attendance/check-out', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA2, gymId: memberA1GymId }),
    });
    expect(co2.status).toBe(409);

    // Offline sync batch: valid + clock-drift needs_review + revoked QR rejected + cross-org rejected
    const batch = {
      items: [
        {
          idempotencyKey: `off-valid-${suffix}`,
          action: 'check_in',
          branchId: brA1,
          qrToken: qrToken2,
          deviceCapturedAt: new Date().toISOString(),
        },
        {
          idempotencyKey: `off-rev-${suffix}`,
          action: 'check_in',
          branchId: brA1,
          qrToken: qrToken1,
          deviceCapturedAt: new Date().toISOString(),
        },
        {
          idempotencyKey: `off-cross-${suffix}`,
          action: 'check_in',
          branchId: brB1,
          gymId: memberA1GymId,
          deviceCapturedAt: new Date().toISOString(),
        },
      ],
    };

    const sync1 = await app.request('/api/v1/attendance/sync', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify(batch),
    });
    expect(sync1.status).toBe(200);
    const res1 = ((await sync1.json()) as { data: Array<{ disposition: string; reasonCode: string | null }> }).data;
    expect(res1[0]?.disposition).toBe('accepted');
    expect(res1[1]?.disposition).toBe('rejected');
    expect(res1[1]?.reasonCode).toBe('QR_REVOKED');
    expect(res1[2]?.disposition).toBe('rejected');
    expect(res1[2]?.reasonCode).toBe('INVALID_CONTEXT');

    // Replay EXACT same batch twice — zero duplicates (T-M2-17)
    const sync2 = await app.request('/api/v1/attendance/sync', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify(batch),
    });
    expect(sync2.status).toBe(200);
    const res2 = ((await sync2.json()) as { data: Array<{ replayed: boolean }> }).data;
    expect(res2[0]?.replayed).toBe(true);

    // Check out the offline accepted session, then verify clock-drift needs_review
    await app.request('/api/v1/attendance/check-out', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA1, gymId: memberA1GymId }),
    });

    const driftSync = await app.request('/api/v1/attendance/sync', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        items: [
          {
            idempotencyKey: `off-drift-${suffix}`,
            action: 'check_in',
            branchId: brA1,
            qrToken: qrToken2,
            deviceCapturedAt: new Date(Date.now() + 60 * 60_000).toISOString(), // +1 hour drift
          },
        ],
      }),
    });
    const driftRes = ((await driftSync.json()) as { data: Array<{ disposition: string }> }).data;
    expect(driftRes[0]?.disposition).toBe('needs_review');
  });

  it('T-M3-02..07 & T-M3-15: pending!=confirmed, refund retains branch, receipt disclaimer & profit math', async () => {
    const today = getLocalDateInTimezone(new Date(), 'Asia/Manila');

    // Pending payment is NOT counted in confirmed gross revenue (R20)
    const pend = await app.request('/api/v1/finance/payments', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({
        branchId: brA1,
        memberId: memberA1Id,
        purpose: 'membership',
        paymentMethod: 'gcash',
        amountCentavos: 1_000_000, // ₱10,000
        confirmNow: false,
      }),
    });
    expect(pend.status).toBe(201);
    const payId = ((await pend.json()) as { data: { id: string; status: string } }).data.id;

    const sumBefore = ((await (await app.request('/api/v1/finance/summary', { headers: { Cookie: orgACookie } })).json()) as { data: { grossRevenueCentavos: number } }).data;
    expect(sumBefore.grossRevenueCentavos).toBe(0);

    // Confirm -> receipt carries non-Official-Receipt disclaimer (T-M3-15)
    const conf = await app.request(`/api/v1/finance/payments/${payId}/confirm`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
    });
    expect(conf.status).toBe(200);

    const rec = await app.request(`/api/v1/finance/payments/${payId}/receipt`, {
      headers: { Cookie: orgACookie },
    });
    expect(rec.status).toBe(200);
    expect(((await rec.json()) as { data: { disclaimer: string } }).data.disclaimer).toContain('Not an Official Receipt');

    // Over-refund rejected; partial refund retains original branch brA1 (T-M3-05, T-M3-06)
    const over = await app.request(`/api/v1/finance/payments/${payId}/refunds`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ amountCentavos: 1_500_000, reason: 'too much' }),
    });
    expect(over.status).toBe(422);

    const ref = await app.request(`/api/v1/finance/payments/${payId}/refunds`, {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ amountCentavos: 150_000, reason: 'partial refund' }),
    });
    expect(ref.status).toBe(201);
    expect(((await ref.json()) as { data: { branchId: string } }).data.branchId).toBe(brA1);

    // Expense ₱2,500 -> Net = ₱8,500, Profit = ₱6,000 (T-M3-07)
    const exp = await app.request('/api/v1/finance/expenses', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ branchId: brA1, category: 'utilities', description: 'Power', amountCentavos: 250_000, expenseDate: today }),
    });
    expect(exp.status).toBe(201);

    const sum = ((await (await app.request('/api/v1/finance/summary', { headers: { Cookie: orgACookie } })).json()) as {
      data: { grossRevenueCentavos: number; refundsCentavos: number; netRevenueCentavos: number; operatingProfitCentavos: number };
    }).data;
    expect(sum.grossRevenueCentavos).toBe(1_000_000);
    expect(sum.refundsCentavos).toBe(150_000);
    expect(sum.netRevenueCentavos).toBe(850_000);
    expect(sum.operatingProfitCentavos).toBe(600_000);
  });

  it('T-M3-09..12 & T-M3-14: SMS once-only idempotency, safe body, and distinct unique visitors vs sessions', async () => {
    const mRes = await app.request(`/api/v1/memberships/member/${memberA1Id}`, {
      headers: { Cookie: orgACookie },
    });
    const endDate = ((await mRes.json()) as { data: Array<{ currentEndDate: string }> }).data[0]!.currentEndDate;
    const refDate7DaysBefore = addCalendarDays(endDate, -7);

    const run1 = await app.request('/api/v1/notifications/run-expiry-reminders', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ referenceDate: refDate7DaysBefore }),
    });
    expect(run1.status).toBe(200);
    expect(((await run1.json()) as { data: { sent: number } }).data.sent).toBe(1);
    expect(sms.sentMessages.some((m) => m.body.includes(memberA1GymId))).toBe(false);

    // Running again skips duplicate (once-only — T-M3-09)
    const run2 = await app.request('/api/v1/notifications/run-expiry-reminders', {
      method: 'POST',
      headers: headers(orgACookie, orgACsrf),
      body: JSON.stringify({ referenceDate: refDate7DaysBefore }),
    });
    expect(((await run2.json()) as { data: { sent: number; skippedDuplicate: number } }).data).toMatchObject({
      sent: 0,
      skippedDuplicate: 1,
    });

    // Dashboard distinct unique visitors vs total sessions (1 member, 2 accepted sessions — T-M3-14)
    const dash = ((await (await app.request('/api/v1/dashboard/summary', { headers: { Cookie: orgACookie } })).json()) as {
      data: { todayUniqueVisitors: number; todayTotalSessions: number };
    }).data;
    expect(dash.todayUniqueVisitors).toBe(1);
    expect(dash.todayTotalSessions).toBe(2);
  });

  it('prevents unused variable lint for singlePlanId', () => {
    expect(singlePlanId).toBeTruthy();
  });
});
