import 'dotenv/config';
import crypto from 'node:crypto';
import { getLocalDateInTimezone } from '@gympulse/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { assertSafeDatabaseTarget } from '../../src/db/prod-guard.js';
import { enqueueMemberNotificationInTx } from '../../src/modules/notifications/index.js';
import { hashPassword } from '../../src/lib/password.js';
import { signWebhookPayload } from '../../src/providers/payment-gateway.js';
import { MockSmsProvider } from '../../src/providers/sms.js';

const PAY_WEBHOOK_SECRET = 'v5-fix-a-pay-secret';
const SMS_WEBHOOK_SECRET = 'v5-p3-sms-secret';
const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

// Safety guard: never allow real-Postgres write tests against production host.
assertSafeDatabaseTarget(process.env.DATABASE_URL, { label: 'v5-fixes-p3-p4.test.ts' });

describe.skipIf(!hasDbEnv)('v5 Continuation — Fixes A–C, Phase 3.3/3.4, Phase 4.1–4.3 (Real PostgreSQL dev-v5)', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 6) : (null as never);
  const db = hasDbEnv ? new DatabaseClient(appPool) : (null as never);
  const smsProvider = new MockSmsProvider();
  const app = createApp({
    db,
    sms: smsProvider,
    config: {
      appEnv: 'test',
      webOrigin: 'http://localhost:5173',
      sessionTtlHours: 24,
      cookieSecure: false,
      brandName: 'GYMPULSE',
    },
  });

  const suffix = crypto.randomUUID().slice(0, 8);
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  let orgAId = '';
  let branchAId = '';
  let ownerACookie = '';
  let ownerACsrf = '';
  let ownerAUserId = '';
  let memberConsentId = '';
  let memberNoConsentId = '';
  let memberOptOutId = '';
  let memberExpiringId = '';
  let memberLapsedId = '';

  let orgBId = '';
  let branchBId = '';
  let ownerBCookie = '';
  let ownerBCsrf = '';
  let ownerBUserId = '';
  let memberBId = '';
  let paymentBExtRef = '';

  let superAdminUserId = '';
  let superAdminCookie = '';
  let superAdminCsrf = '';

  beforeAll(async () => {
    process.env.WEBHOOK_SECRET_QRPH_FIXTURE = PAY_WEBHOOK_SECRET;
    process.env.SEMAPHORE_WEBHOOK_SECRET = SMS_WEBHOOK_SECRET;
    delete process.env.SMS_DRIVER;

    // 1. Register Org A (Solo Gym default)
    const regA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Cont A ${suffix}`,
        mainBranchName: 'Main A',
        mainBranchCode: 'MA',
        fullName: 'Owner Cont A',
        email: `v5-cont-a-${suffix}@test.local`,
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

    // Ensure Org A is explicitly on solo_gym so cross_branch BI is locked (403)
    const soloPlan = await adminPool.query<{ id: string }>(`SELECT id FROM subscription_plans WHERE code = 'solo_gym' LIMIT 1`);
    await adminPool.query(
      `UPDATE organization_subscriptions SET plan_id = $2, status = 'active' WHERE organization_id = $1`,
      [orgAId, soloPlan.rows[0]!.id],
    );

    // 2. Register Org B (Multi-Branch so cross_branch BI succeeds)
    const regB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Cont B ${suffix}`,
        mainBranchName: 'Main B',
        mainBranchCode: 'MB',
        fullName: 'Owner Cont B',
        email: `v5-cont-b-${suffix}@test.local`,
        password: 'Password1234',
        timezone: 'Asia/Manila',
        currencyCode: 'PHP',
      }),
    });
    expect(regB.status).toBe(201);
    ownerBCookie = (regB.headers.get('set-cookie') || '').split(';')[0]!;
    const bJson = (await regB.json()) as any;
    orgBId = bJson.data.organization.id;
    branchBId = bJson.data.allowedBranchIds[0];
    ownerBCsrf = bJson.data.csrfToken;
    ownerBUserId = bJson.data.user.id;

    const multiPlan = await adminPool.query<{ id: string }>(`SELECT id FROM subscription_plans WHERE code = 'multi_branch' LIMIT 1`);
    await adminPool.query(
      `UPDATE organization_subscriptions SET plan_id = $2, status = 'active' WHERE organization_id = $1`,
      [orgBId, multiPlan.rows[0]!.id],
    );

    // 3. Seed Super Admin user & login
    const saEmail = `v5-sa-${suffix}@test.local`;
    const saHash = await hashPassword('SuperAdmin1234');
    const saIns = await adminPool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, is_platform_admin, status)
       VALUES ($1, $2, 'V5 Test Super Admin', true, 'active') RETURNING id`,
      [saEmail, saHash],
    );
    superAdminUserId = saIns.rows[0]!.id;
    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: 'SuperAdmin1234' }),
    });
    expect(saLogin.status).toBe(200);
    superAdminCookie = (saLogin.headers.get('set-cookie') || '').split(';')[0]!;
    const saJson = (await saLogin.json()) as any;
    superAdminCsrf = saJson.data.csrfToken;

    // 4. Create members in Org A & Org B
    const mkMember = async (
      cookie: string,
      csrf: string,
      branchId: string,
      name: string,
      extra: Record<string, unknown> = {},
    ) => {
      const r = await app.request('/api/v1/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf },
        body: JSON.stringify({ fullName: name, homeBranchId: branchId, ...extra }),
      });
      expect(r.status).toBe(201);
      const j = (await r.json()) as any;
      return (j.data?.member?.id ?? j.data?.id) as string;
    };

    memberConsentId = await mkMember(ownerACookie, ownerACsrf, branchAId, 'Ana Consent', {
      phoneE164: '+639171110001',
      smsConsent: true,
    });
    memberNoConsentId = await mkMember(ownerACookie, ownerACsrf, branchAId, 'Ben NoConsent', {
      phoneE164: '+639171110002',
      smsConsent: false,
    });
    memberOptOutId = await mkMember(ownerACookie, ownerACsrf, branchAId, 'Cal OptOut', {
      phoneE164: '+639171110003',
      smsConsent: true,
    });
    await adminPool.query(`UPDATE members SET sms_opted_out_at = now() WHERE organization_id = $1 AND id = $2`, [
      orgAId,
      memberOptOutId,
    ]);
    memberExpiringId = await mkMember(ownerACookie, ownerACsrf, branchAId, 'Dana Expiring', {
      phoneE164: '+639171110004',
      smsConsent: true,
    });
    memberLapsedId = await mkMember(ownerACookie, ownerACsrf, branchAId, 'Eli Lapsed');
    memberBId = await mkMember(ownerBCookie, ownerBCsrf, branchBId, 'Bea OrgB');

    // Create membership plan & memberships for expiring + lapsed checks
    const planRes = await adminPool.query<{ id: string }>(
      `INSERT INTO membership_plans (organization_id, name, duration_type, duration_days, price_centavos, currency_code, status)
       VALUES ($1, 'Monthly Regular', 'monthly', 30, 150000, 'PHP', 'active') RETURNING id`,
      [orgAId],
    );
    const mpId = planRes.rows[0]!.id;

    // Expiring in 3 days
    await adminPool.query(
      `INSERT INTO member_memberships (
         organization_id, branch_id, member_id, plan_id, branch_access_scope,
         start_date, original_end_date, current_end_date, grace_end_date, status
       ) VALUES ($1, $2, $3, $4, 'single', ($5::date - 27), ($5::date + 3), ($5::date + 3), ($5::date + 3), 'active')`,
      [orgAId, branchAId, memberExpiringId, mpId, todayManila],
    );
    // Lapsed 10 days ago
    await adminPool.query(
      `INSERT INTO member_memberships (
         organization_id, branch_id, member_id, plan_id, branch_access_scope,
         start_date, original_end_date, current_end_date, grace_end_date, status
       ) VALUES ($1, $2, $3, $4, 'single', ($5::date - 40), ($5::date - 10), ($5::date - 10), ($5::date - 10), 'expired')`,
      [orgAId, branchAId, memberLapsedId, mpId, todayManila],
    );

    // Seed pending payment in Org B for Fix A cross-tenant webhook attack test
    paymentBExtRef = `qrph_orgb_${suffix}`;
    await adminPool.query(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, purpose, payment_method,
         external_reference, amount_centavos, currency_code, status, idempotency_key, recorded_by_user_id, provider_name
       ) VALUES ($1, $2, $3, 'membership', 'gcash', $4, 200000, 'PHP', 'pending', $5, $6, 'qrph_fixture')`,
      [orgBId, branchBId, memberBId, paymentBExtRef, `idem-b-${suffix}`, ownerBUserId],
    );

    // Seed a confirmed payment in Org A for BI check
    await adminPool.query(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, purpose, payment_method,
         amount_centavos, currency_code, status, idempotency_key, recorded_by_user_id, confirmed_by_user_id, paid_at, provider_name
       ) VALUES ($1, $2, $3, 'membership', 'cash', 150000, 'PHP', 'confirmed', $4, $5, $5, now(), 'manual')`,
      [orgAId, branchAId, memberConsentId, `idem-a-bi-${suffix}`, ownerAUserId],
    );

    // Seed overdue installment in Org A for Phase 4.2 Recovery test
    const ipRes = await adminPool.query<{ id: string }>(
      `INSERT INTO installment_plans (
         organization_id, branch_id, member_id, total_centavos, down_payment_centavos,
         currency_code, schedule_type, installment_count, late_fee_centavos, status, created_by_user_id
       ) VALUES ($1, $2, $3, 300000, 0, 'PHP', 'monthly', 2, 0, 'active', $4) RETURNING id`,
      [orgAId, branchAId, memberConsentId, ownerAUserId],
    );
    await adminPool.query(
      `INSERT INTO installment_items (
         organization_id, branch_id, plan_id, seq_number, due_date, amount_due_centavos, amount_paid_centavos, status
       ) VALUES ($1, $2, $3, 1, ($4::date - 5), 150000, 50000, 'partial')`,
      [orgAId, branchAId, ipRes.rows[0]!.id, todayManila],
    );
  });

  afterAll(async () => {
    delete process.env.WEBHOOK_SECRET_QRPH_FIXTURE;
    delete process.env.SEMAPHORE_WEBHOOK_SECRET;
    const ids = [orgAId, orgBId].filter(Boolean);
    for (const id of ids) {
      await adminPool.query('DELETE FROM sms_delivery_events WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM notification_queue WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organization_retention_settings WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sms_credit_ledger WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM payment_webhook_events WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM payment_allocations WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM installment_items WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM installment_plans WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM member_memberships WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM membership_plans WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [id]).catch(() => undefined);
    }
    if (superAdminUserId) {
      await adminPool.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [superAdminUserId]).catch(() => undefined);
      await adminPool.query('DELETE FROM sessions WHERE user_id = $1', [superAdminUserId]).catch(() => undefined);
    }
    const uids = [ownerAUserId, ownerBUserId, superAdminUserId].filter(Boolean);
    if (uids.length > 0) {
      await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [uids]).catch(() => undefined);
    }
    await appPool.end();
    await adminPool.end();
  });

  // ── FIX A: Payment webhook signature verified BEFORE trusting orgId ──
  it('Fix A: rejects forged organizationId after signing and prevents valid Org A webhook from writing to Org B', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const legitimateOrgABody = JSON.stringify({
      eventId: `evt_fixa_tamper_${suffix}`,
      eventType: 'payment.confirmed',
      organizationId: orgAId,
      externalReference: paymentBExtRef,
      amountCentavos: 200000,
      providerFeeCentavos: 0,
      status: 'confirmed',
    });
    const sigForOrgA = await signWebhookPayload(PAY_WEBHOOK_SECRET, ts, legitimateOrgABody);

    // 1. Tamper organizationId from orgA to orgB while keeping orgA's valid signature -> 401
    const tamperedBody = JSON.stringify({
      ...JSON.parse(legitimateOrgABody),
      organizationId: orgBId,
    });
    const tamperRes = await app.request('/api/v1/webhooks/payments/qrph_fixture', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-signature': sigForOrgA,
        'x-webhook-timestamp': String(ts),
      },
      body: tamperedBody,
    });
    expect(tamperRes.status).toBe(401);

    // 2. Validly signed webhook for orgA targeting orgB's externalReference -> RLS blocks cross-org write
    const crossOrgRes = await app.request('/api/v1/webhooks/payments/qrph_fixture', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-signature': sigForOrgA,
        'x-webhook-timestamp': String(ts),
      },
      body: legitimateOrgABody,
    });
    expect(crossOrgRes.status).toBe(200);

    const orgBPayCheck = await adminPool.query<{ status: string }>(
      `SELECT status FROM member_payments WHERE organization_id = $1 AND external_reference = $2`,
      [orgBId, paymentBExtRef],
    );
    expect(orgBPayCheck.rows[0]?.status).toBe('pending');

    const orgBEvents = await adminPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM payment_webhook_events WHERE organization_id = $1`,
      [orgBId],
    );
    expect(Number(orgBEvents.rows[0]?.cnt)).toBe(0);
  });

  // ── FIX B: governance.deletion_policy restricted to Super Admin + audited ──
  it('Fix B: blocks gym owner (403) and allows Super Admin (200 + audit log) on governance.deletion_policy', async () => {
    const ownerRes = await app.request('/api/v1/admin/configs/governance.deletion_policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        value: { allowPermanentOrgDeletion: true, allowFinancialRecordDeletion: false },
        reason: 'Unauthorized owner attempt',
      }),
    });
    expect(ownerRes.status).toBe(403);

    try {
      const saRes = await app.request('/api/v1/admin/configs/governance.deletion_policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: superAdminCookie, 'X-CSRF-Token': superAdminCsrf },
        body: JSON.stringify({
          value: { allowPermanentOrgDeletion: false, allowFinancialRecordDeletion: false },
          reason: 'v5 Fix B audit verification',
        }),
      });
      expect(saRes.status).toBe(200);

      const auditCheck = await adminPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM audit_logs
          WHERE actor_user_id = $1 AND entity_id = 'governance.deletion_policy'`,
        [superAdminUserId],
      );
      expect(Number(auditCheck.rows[0]?.cnt)).toBeGreaterThanOrEqual(1);
    } finally {
      await adminPool.query(
        `UPDATE platform_configs
            SET value_json = '{"allowPermanentOrgDeletion": false, "allowFinancialRecordDeletion": false}'::jsonb
          WHERE config_key = 'governance.deletion_policy'`,
      );
    }
  });

  // ── FIX C: sessions table has no cross-org listing endpoint ──
  it('Fix C: exposes no cross-organization sessions listing endpoint', async () => {
    const r1 = await app.request('/api/v1/sessions', { headers: { Cookie: ownerACookie } });
    const r2 = await app.request('/api/v1/admin/sessions', { headers: { Cookie: superAdminCookie } });
    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
  });

  // ── PHASE 3.3 & 3.4: Notification Queue, Quiet Hours, Consent, SMS Spend, Semaphore Webhook ──
  it('Phase 3.3: notification queue enforces idempotency, opt-out, consent, quiet hours, atomic debit & isSimulated', async () => {
    // Day-time Manila timestamp (10:00 Asia/Manila = 02:00 UTC)
    const daytime = new Date('2026-12-26T02:00:00.000Z');
    // Quiet-hours Manila timestamp (22:30 Asia/Manila = 14:30 UTC)
    const nightManila = new Date('2026-12-26T14:30:00.000Z');

    const sent = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      enqueueMemberNotificationInTx(tx, {
        orgId: orgAId,
        memberId: memberConsentId,
        eventType: 'payment_due',
        channel: 'sms',
        eventDate: '2026-12-26',
        actorUserId: ownerAUserId,
        sms: smsProvider,
        now: daytime,
      }),
    );
    expect(sent.status).toBe('sent');
    expect(sent.replayed).toBe(false);
    expect(sent.isSimulated).toBe(true);

    // Replay same (member, event, day) -> idempotent
    const replay = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      enqueueMemberNotificationInTx(tx, {
        orgId: orgAId,
        memberId: memberConsentId,
        eventType: 'payment_due',
        channel: 'sms',
        eventDate: '2026-12-26',
        actorUserId: ownerAUserId,
        sms: smsProvider,
        now: daytime,
      }),
    );
    expect(replay.replayed).toBe(true);
    expect(replay.id).toBe(sent.id);

    // Opt-out suppressed
    const optOut = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      enqueueMemberNotificationInTx(tx, {
        orgId: orgAId,
        memberId: memberOptOutId,
        eventType: 'payment_due',
        channel: 'sms',
        eventDate: '2026-12-26',
        actorUserId: ownerAUserId,
        sms: smsProvider,
        now: daytime,
      }),
    );
    expect(optOut.status).toBe('suppressed');
    expect(optOut.suppressedReason).toBe('opted_out');

    // No-consent suppressed
    const noConsent = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      enqueueMemberNotificationInTx(tx, {
        orgId: orgAId,
        memberId: memberNoConsentId,
        eventType: 'payment_due',
        channel: 'sms',
        eventDate: '2026-12-26',
        actorUserId: ownerAUserId,
        sms: smsProvider,
        now: daytime,
      }),
    );
    expect(noConsent.status).toBe('suppressed');
    expect(noConsent.suppressedReason).toBe('no_consent');

    // Quiet hours queued (no SMS debit)
    const quiet = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      enqueueMemberNotificationInTx(tx, {
        orgId: orgAId,
        memberId: memberConsentId,
        eventType: 'payment_received',
        channel: 'sms',
        eventDate: '2026-12-26',
        actorUserId: ownerAUserId,
        sms: smsProvider,
        now: nightManila,
      }),
    );
    expect(quiet.status).toBe('queued_quiet_hours');
    expect(quiet.suppressedReason).toBe('quiet_hours_manila');

    // HTTP queue listing
    const listRes = await app.request('/api/v1/notifications/queue', { headers: { Cookie: ownerACookie } });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as any;
    expect(listJson.data.length).toBeGreaterThanOrEqual(4);
    expect(listJson.data.every((x: any) => x.isSimulated === true)).toBe(true);
  });

  it('Phase 3.3 Semaphore webhook: rejects invalid signature (401), records idempotently as simulated', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const msgId = `mock_sem_test_${suffix}`;
    const body = JSON.stringify({ organizationId: orgAId, providerMsgId: msgId, status: 'delivered' });

    const bad = await app.request('/api/v1/webhooks/sms/semaphore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-semaphore-signature': 'deadbeef',
        'x-semaphore-timestamp': String(ts),
      },
      body,
    });
    expect(bad.status).toBe(401);

    const sig = await signWebhookPayload(SMS_WEBHOOK_SECRET, ts, body);
    const ok1 = await app.request('/api/v1/webhooks/sms/semaphore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-semaphore-signature': sig, 'x-semaphore-timestamp': String(ts) },
      body,
    });
    expect(ok1.status).toBe(200);
    const j1 = (await ok1.json()) as any;
    expect(j1.data.replayed).toBe(false);
    expect(j1.data.isSimulated).toBe(true);

    const ok2 = await app.request('/api/v1/webhooks/sms/semaphore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-semaphore-signature': sig, 'x-semaphore-timestamp': String(ts) },
      body,
    });
    expect(ok2.status).toBe(200);
    const j2 = (await ok2.json()) as any;
    expect(j2.data.replayed).toBe(true);
  });

  it('Phase 3.4: SMS usage view returns credits, used, remaining, warningLevel, history & isSimulated', async () => {
    const res = await app.request('/api/v1/notifications/sms/usage', { headers: { Cookie: ownerACookie } });
    expect(res.status).toBe(200);
    const j = (await res.json()) as any;
    expect(j.data.isSimulated).toBe(true);
    expect(j.data.usedCredits).toBe(1);
    expect(j.data.remainingCredits).toBeGreaterThanOrEqual(0);
    expect(['none', '80', '90', '100']).toContain(j.data.warningLevel);
    expect(Array.isArray(j.data.history)).toBe(true);
  });

  // ── PHASE 4.1, 4.2, 4.3: Retention Center, Recovery & Gated BI ──
  it('Phase 4.1: Retention settings, at-risk members & one-click remind work end-to-end', async () => {
    const putRes = await app.request('/api/v1/retention/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ attendanceGapDays: 10, expiringWindowDays: 7, quietHoursStart: 21, quietHoursEnd: 7 }),
    });
    expect(putRes.status).toBe(200);

    const riskRes = await app.request('/api/v1/retention/at-risk', { headers: { Cookie: ownerACookie } });
    expect(riskRes.status).toBe(200);
    const riskJson = (await riskRes.json()) as any;
    expect(riskJson.data.ruleSource).toBe('rule_based');
    const expiringRow = riskJson.data.atRiskMembers.find((m: any) => m.memberId === memberExpiringId);
    expect(expiringRow).toBeDefined();

    // Dry-run first (confirm: false) -> returns recipientCount & creditsNeeded without enqueueing
    const dryRes = await app.request('/api/v1/retention/remind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ memberId: memberExpiringId, eventType: 'membership_expiring', channel: 'sms', confirm: false }),
    });
    expect(dryRes.status).toBe(200);
    const dryJson = (await dryRes.json()) as any;
    expect(dryJson.data.dryRun).toBe(true);
    expect(dryJson.data.recipientCount).toBe(1);
    expect(typeof dryJson.data.creditsNeeded).toBe('number');

    const remRes = await app.request('/api/v1/retention/remind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ memberId: memberExpiringId, eventType: 'membership_expiring', channel: 'in_app', confirm: true }),
    });
    expect([200, 201]).toContain(remRes.status);
  });

  it('Phase 4.2: Revenue recovery reports overdue installments + lapsed members in exact integer centavos', async () => {
    const res = await app.request(`/api/v1/retention/recovery?branchId=${branchAId}`, {
      headers: { Cookie: ownerACookie },
    });
    expect(res.status).toBe(200);
    const j = (await res.json()) as any;
    expect(j.data.overdueReceivablesCentavos).toBe(100000); // 150000 due - 50000 paid
    expect(j.data.lapsedPotentialCentavos).toBe(150000); // last plan price
    expect(j.data.totalRecoverableCentavos).toBe(250000);
    expect(j.data.overdueInstallments).toHaveLength(1);
    expect(j.data.lapsedMembers.some((m: any) => m.memberId === memberLapsedId)).toBe(true);
  });

  it('Phase 4.3: Basic BI returns metrics and gates cross_branch with assertFeatureEntitlement (403 Solo, 200 Multi-Branch)', async () => {
    const basicA = await app.request('/api/v1/analytics/v5-bi?days=30&scope=basic', {
      headers: { Cookie: ownerACookie },
    });
    expect(basicA.status).toBe(200);
    const basicAJson = (await basicA.json()) as any;
    expect(basicAJson.data.totalGrossCentavos).toBe(150000);
    expect(basicAJson.data.paymentMethodMix.some((x: any) => x.method === 'cash')).toBe(true);

    const crossA = await app.request('/api/v1/analytics/v5-bi?days=30&scope=cross_branch', {
      headers: { Cookie: ownerACookie },
    });
    expect(crossA.status).toBe(403);

    const crossB = await app.request('/api/v1/analytics/v5-bi?days=30&scope=cross_branch', {
      headers: { Cookie: ownerBCookie },
    });
    expect(crossB.status).toBe(200);
  });

  // ── CROSS-TENANT FORCE RLS ON ALL 3 NEW 0022 TABLES ──
  it('Migration 0022 RLS: isolates notification_queue, sms_delivery_events, and organization_retention_settings across tenants & fails closed', async () => {
    // Org B must see 0 rows of Org A
    const leak = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, async (tx) => {
      const nq = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM notification_queue WHERE organization_id = $1`, [orgAId]);
      const sd = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sms_delivery_events WHERE organization_id = $1`, [orgAId]);
      const rs = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM organization_retention_settings WHERE organization_id = $1`, [orgAId]);
      return { nq: Number(nq.rows[0]?.cnt), sd: Number(sd.rows[0]?.cnt), rs: Number(rs.rows[0]?.cnt) };
    });
    expect(leak).toEqual({ nq: 0, sd: 0, rs: 0 });

    // Missing tenant context fails closed (0 rows) at BOTH app guard and DB RLS level
    await expect(db.withTenantTx({ orgId: '', userId: '' }, async (tx) => tx.query('SELECT 1'))).rejects.toThrow(
      /organization_id/,
    );
    const rawClient = await appPool.connect();
    try {
      await rawClient.query('BEGIN');
      await rawClient.query(`SELECT set_config('app.current_organization_id', '', true), set_config('app.is_super_admin', 'false', true)`);
      const nq = await rawClient.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM notification_queue`);
      const sd = await rawClient.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sms_delivery_events`);
      const rs = await rawClient.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM organization_retention_settings`);
      await rawClient.query('ROLLBACK');
      expect({ nq: Number(nq.rows[0]?.cnt), sd: Number(sd.rows[0]?.cnt), rs: Number(rs.rows[0]?.cnt) }).toEqual({
        nq: 0,
        sd: 0,
        rs: 0,
      });
    } finally {
      rawClient.release();
    }
  });
});
