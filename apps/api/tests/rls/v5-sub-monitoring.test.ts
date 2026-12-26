import 'dotenv/config';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { assertSafeDatabaseTarget } from '../../src/db/prod-guard.js';
import { MockSmsProvider } from '../../src/providers/sms.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);
assertSafeDatabaseTarget(process.env.DATABASE_URL, { label: 'v5-sub-monitoring.test.ts' });

describe.skipIf(!hasDbEnv)('Phase 4 Extension — Member Subscription Monitoring & Automated SMS (dev-v5)', () => {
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
  let orgAId = '';
  let branchAId = '';
  let ownerACookie = '';
  let ownerACsrf = '';
  let ownerAUserId = '';
  let memberAId = '';
  let memberAGymId = '';
  let planId = '';
  let initialMmId = '';

  let orgBId = '';
  let ownerBCookie = '';
  let ownerBUserId = '';

  beforeAll(async () => {
    const reg = async (label: string) => {
      const r = await app.request('/api/v1/auth/register-gym', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgName: `V5 Mon ${label} ${suffix}`,
          mainBranchName: `Main ${label}`,
          mainBranchCode: `M${label}`,
          fullName: `Owner ${label}`,
          email: `v5-mon-${label.toLowerCase()}-${suffix}@test.local`,
          password: 'Password1234',
          timezone: 'Asia/Manila',
          currencyCode: 'PHP',
        }),
      });
      expect(r.status).toBe(201);
      const j = (await r.json()) as any;
      return {
        cookie: (r.headers.get('set-cookie') || '').split(';')[0]!,
        csrf: j.data.csrfToken as string,
        orgId: j.data.organization.id as string,
        branchId: j.data.allowedBranchIds[0] as string,
        userId: j.data.user.id as string,
      };
    };

    const a = await reg('A');
    orgAId = a.orgId;
    branchAId = a.branchId;
    ownerACookie = a.cookie;
    ownerACsrf = a.csrf;
    ownerAUserId = a.userId;

    const b = await reg('B');
    orgBId = b.orgId;
    ownerBCookie = b.cookie;
    ownerBUserId = b.userId;

    const mRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ fullName: 'Carlo Monitor', homeBranchId: branchAId, phoneE164: '+639175551111', smsConsent: true }),
    });
    expect(mRes.status).toBe(201);
    const mj = (await mRes.json()) as any;
    memberAId = mj.data?.member?.id ?? mj.data?.id;
    memberAGymId = mj.data?.member?.gymId ?? mj.data?.gymId;

    const pRes = await adminPool.query<{ id: string }>(
      `INSERT INTO membership_plans (organization_id, name, duration_type, price_centavos, currency_code, status)
       VALUES ($1, 'Monthly Pro', 'monthly', 180000, 'PHP', 'active') RETURNING id`,
      [orgAId],
    );
    planId = pRes.rows[0]!.id;

    const mmRes = await adminPool.query<{ id: string }>(
      `INSERT INTO member_memberships (
         organization_id, branch_id, member_id, plan_id, branch_access_scope,
         start_date, original_end_date, current_end_date, grace_end_date,
         status, lifecycle_state, payment_arrangement, price_snapshot_centavos
       ) VALUES ($1, $2, $3, $4, 'single', current_date, current_date + 3, current_date + 3, current_date + 3, 'active', 'active', 'prepaid', 180000)
       RETURNING id`,
      [orgAId, branchAId, memberAId, planId],
    );
    initialMmId = mmRes.rows[0]!.id;

    // Seed pending reminder for initial period (must be cancelled upon renewal!)
    await adminPool.query(
      `INSERT INTO scheduled_membership_reminders (
         organization_id, branch_id, member_id, member_membership_id,
         event_type, category, offset_days, scheduled_for_date, idempotency_key, status
       ) VALUES ($1, $2, $3, $4, 'expiration_reminder', 'transactional', 3, current_date, $5, 'pending')`,
      [orgAId, branchAId, memberAId, initialMmId, `init-exp-${suffix}`],
    );
  });

  afterAll(async () => {
    const ids = [orgAId, orgBId].filter(Boolean);
    for (const id of ids) {
      await adminPool.query('DELETE FROM scheduled_membership_reminders WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sms_message_templates WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sms_automation_settings WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM membership_lifecycle_events WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sms_credit_ledger WHERE organization_id = $1', [id]).catch(() => undefined);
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
    const uids = [ownerAUserId, ownerBUserId].filter(Boolean);
    if (uids.length > 0) {
      await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [uids]).catch(() => undefined);
    }
    await appPool.end();
    await adminPool.end();
  });

  it('renews creating a new period, preserves history, cancels old reminders, prevents duplicates & excludes unpaid from collected revenue', async () => {
    const ren1 = await app.request('/api/v1/subscription-monitoring/renew', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ previousMembershipId: initialMmId, paymentArrangement: 'prepaid', discountCentavos: 10000 }),
    });
    expect(ren1.status).toBe(201);
    const j1 = (await ren1.json()) as any;
    expect(j1.data.replayed).toBe(false);
    expect(j1.data.cancelledOldReminders).toBe(1);
    const newMmId = j1.data.id as string;
    expect(newMmId).not.toBe(initialMmId);

    // Duplicate renewal replay returns 200 replayed: true
    const ren2 = await app.request('/api/v1/subscription-monitoring/renew', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ previousMembershipId: initialMmId }),
    });
    expect(ren2.status).toBe(200);
    expect(((await ren2.json()) as any).data.replayed).toBe(true);

    // Renewal MUST automatically create a PENDING payment in Finance (pending != collected!)
    expect(j1.data.paymentId).toBeTruthy();
    expect(j1.data.paymentStatus).toBe('pending');

    // Verify unpaid renewal is NOT counted as collected revenue!
    const dash = await app.request('/api/v1/subscription-monitoring/dashboard?expiryWindowDays=7', {
      headers: { Cookie: ownerACookie },
    });
    expect(dash.status).toBe(200);
    const dj = (await dash.json()) as any;
    expect(dj.data.finance.revenueCollectedCentavos).toBe(0);
    expect(dj.data.items.some((x: any) => x.membershipId === initialMmId)).toBe(true);
    expect(dj.data.items.some((x: any) => x.membershipId === newMmId)).toBe(true);

    // Confirming the linked payment in Finance collects revenue AND activates renewal_pending -> active!
    const conf = await app.request(`/api/v1/finance/payments/${j1.data.paymentId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
    });
    expect(conf.status).toBe(200);
    const mmState = await adminPool.query<{ lifecycle_state: string }>(
      `SELECT lifecycle_state FROM member_memberships WHERE organization_id = $1 AND id = $2`,
      [orgAId, newMmId],
    );
    expect(mmState.rows[0]?.lifecycle_state).toBe('active');
    const dashAfter = ((await (
      await app.request('/api/v1/subscription-monitoring/dashboard?expiryWindowDays=7', { headers: { Cookie: ownerACookie } })
    ).json()) as any).data;
    expect(dashAfter.finance.revenueCollectedCentavos).toBe(170000); // 180000 - 10000 discount

    // Extend triggers rescheduling of reminders
    const ext = await app.request(`/api/v1/subscription-monitoring/memberships/${newMmId}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ action: 'extend', extendDays: 5, reason: 'Loyalty bonus extension' }),
    });
    expect(ext.status).toBe(200);
    expect(((await ext.json()) as any).data.rescheduledReminders).toBeGreaterThanOrEqual(1);

    // Cancel -> cannot transition back to active (409)
    const can = await app.request(`/api/v1/subscription-monitoring/memberships/${newMmId}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ action: 'cancel', reason: 'Member requested cancellation' }),
    });
    expect(can.status).toBe(200);
    const reopen = await app.request(`/api/v1/subscription-monitoring/memberships/${newMmId}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ action: 'reactivate', reason: 'Invalid reopen attempt' }),
    });
    expect(reopen.status).toBe(409);

    // Duplicate overlapping active subscription MUST be blocked with 409 ACTIVE_MEMBERSHIP_EXISTS!
    const dupBlocked = await app.request(`/api/v1/memberships/member/${memberAId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ branchId: branchAId, planId, paymentMethod: 'gcash', confirmPaymentNow: false }),
    });
    expect(dupBlocked.status).toBe(409);
    expect(((await dupBlocked.json()) as any).error?.code).toBe('ACTIVE_MEMBERSHIP_EXISTS');

    // Fresh member assigning via Plans/Memberships with GCash queues a pending payment in Finance!
    const freshRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ fullName: 'Dina Fresh', homeBranchId: branchAId }),
    });
    expect(freshRes.status).toBe(201);
    const freshJson = (await freshRes.json()) as any;
    const freshMemberId = (freshJson.data?.member?.id ?? freshJson.data?.id) as string;

    const gcashAssign = await app.request(`/api/v1/memberships/member/${freshMemberId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        branchId: branchAId,
        planId,
        paymentMethod: 'gcash',
        externalReference: `GCASH-${suffix}`,
        confirmPaymentNow: false,
      }),
    });
    expect(gcashAssign.status).toBe(201);
    const gaJson = (await gcashAssign.json()) as any;
    expect(gaJson.data.paymentStatus).toBe('pending');
    expect(gaJson.data.paymentId).toBeTruthy();

    const finPayCheck = await app.request('/api/v1/finance/payments', { headers: { Cookie: ownerACookie } });
    expect(finPayCheck.status).toBe(200);
    const finList = ((await finPayCheck.json()) as any).data as any[];
    const gcashPay = finList.find((p) => p.id === gaJson.data.paymentId);
    expect(gcashPay).toBeDefined();
    expect(gcashPay.status).toBe('pending');
    expect(gcashPay.paymentMethod).toBe('gcash');
    expect(gcashPay.externalReference).toBe(`GCASH-${suffix}`);

    // Delete guard: membership linked to CONFIRMED payment (newMmId) MUST be blocked (409)!
    const blockDel = await app.request(`/api/v1/subscription-monitoring/memberships/${newMmId}`, {
      method: 'DELETE',
      headers: { Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
    });
    expect(blockDel.status).toBe(409);
    expect(((await blockDel.json()) as any).error?.code).toBe('CONFIRMED_PAYMENT_LINKED');

    // Deleting an unconfirmed/duplicate membership removes it from DB while keeping payment row intact!
    const gcashMmId = gaJson.data.id as string;
    const okDel = await app.request(`/api/v1/subscription-monitoring/memberships/${gcashMmId}`, {
      method: 'DELETE',
      headers: { Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
    });
    expect(okDel.status).toBe(200);
    const gone = await adminPool.query(`SELECT 1 FROM member_memberships WHERE organization_id = $1 AND id = $2`, [orgAId, gcashMmId]);
    expect(gone.rowCount).toBe(0);
    const payPreserved = await adminPool.query(`SELECT 1 FROM member_payments WHERE organization_id = $1 AND id = $2`, [orgAId, gaJson.data.paymentId]);
    expect(payPreserved.rowCount).toBe(1);
  });

  it('versions SMS templates, rejects unknown variables, updates phone/consent WITHOUT changing gymId, and blocks dispatch without credits', async () => {
    const badTpl = await app.request('/api/v1/subscription-monitoring/templates/expiration_reminder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ bodyTemplate: 'Hello {bad_var_xyz}, renew now.', category: 'transactional', enabled: true }),
    });
    expect(badTpl.status).toBe(400);

    const v1 = await app.request('/api/v1/subscription-monitoring/templates/expiration_reminder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ bodyTemplate: 'Hi {member_name}, {membership_name} expires {expiration_date}.', category: 'transactional', enabled: true }),
    });
    expect(v1.status).toBe(200);
    expect(((await v1.json()) as any).data.version).toBe(1);

    const pref = await app.request(`/api/v1/subscription-monitoring/members/${memberAId}/sms-preferences`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ phoneRaw: '0917 888 9999', marketingSmsConsent: false, transactionalSmsEnabled: true }),
    });
    expect(pref.status).toBe(200);
    expect(((await pref.json()) as any).data.gymIdUnchanged).toBe(memberAGymId);

    // Disable quiet hours for deterministic test; verify insufficient credits preserves blocked_credits reminder
    await app.request('/api/v1/subscription-monitoring/automation/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        automationEnabled: true,
        expiryReminderDays: [7, 3, 1, 0],
        paymentReminderEnabled: true,
        installmentReminderEnabled: true,
        renewalConfirmationEnabled: true,
        expirationNoticeEnabled: true,
        welcomeEnabled: true,
        freezeNoticeEnabled: true,
        reactivationNoticeEnabled: true,
        cancelNoticeEnabled: true,
        quietHoursStart: 23,
        quietHoursEnd: 23,
        creditsPerSegment: 1,
        defaultChannels: ['sms', 'in_app'],
      }),
    });

    // First dispatch with trial credits -> sends (simulated) and debits atomically
    await adminPool.query(
      `INSERT INTO scheduled_membership_reminders (
         organization_id, branch_id, member_id, member_membership_id,
         event_type, category, offset_days, scheduled_for_date, idempotency_key, status
       ) VALUES ($1, $2, $3, $4, 'expiration_reminder', 'transactional', 1, current_date, $5, 'pending')`,
      [orgAId, branchAId, memberAId, initialMmId, `due-withcred-${suffix}`],
    );

    const dispOk = await app.request('/api/v1/subscription-monitoring/reminders/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({}),
    });
    expect(dispOk.status).toBe(200);
    expect(((await dispOk.json()) as any).data.sent).toBe(1);

    // Exhaust remaining credits cleanly via ledger adjustment, then verify insufficient credits blocks & preserves!
    const balRes = await adminPool.query<{ bal: string }>(
      `SELECT COALESCE(sum(credits_delta), 0)::text AS bal FROM sms_credit_ledger WHERE organization_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
      [orgAId],
    );
    const bal = Number(balRes.rows[0]?.bal ?? '0');
    if (bal > 0) {
      await adminPool.query(
        `INSERT INTO sms_credit_ledger (organization_id, entry_type, credits_delta, source_ref, period_key, notes, idempotency_key)
         VALUES ($1, 'adjustment', $2, 'test_drain', to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYY-MM'), 'Drain for test', $3)`,
        [orgAId, -bal, `drain-${suffix}`],
      );
    }

    await adminPool.query(
      `INSERT INTO scheduled_membership_reminders (
         organization_id, branch_id, member_id, member_membership_id,
         event_type, category, offset_days, scheduled_for_date, idempotency_key, status
       ) VALUES ($1, $2, $3, $4, 'expiration_reminder', 'transactional', 0, current_date, $5, 'pending')`,
      [orgAId, branchAId, memberAId, initialMmId, `due-nocred-${suffix}`],
    );

    const disp = await app.request('/api/v1/subscription-monitoring/reminders/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({}),
    });
    expect(disp.status).toBe(200);
    expect(((await disp.json()) as any).data.blockedCredits).toBe(1);
  });

  it('isolates all 4 new 0025 tables under FORCE RLS across tenants and fails closed on empty context', async () => {
    const leak = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, async (tx) => {
      const mle = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM membership_lifecycle_events WHERE organization_id = $1`, [orgAId]);
      const tpl = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sms_message_templates WHERE organization_id = $1`, [orgAId]);
      const set = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM sms_automation_settings WHERE organization_id = $1`, [orgAId]);
      const smr = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM scheduled_membership_reminders WHERE organization_id = $1`, [orgAId]);
      return { mle: Number(mle.rows[0]?.cnt), tpl: Number(tpl.rows[0]?.cnt), set: Number(set.rows[0]?.cnt), smr: Number(smr.rows[0]?.cnt) };
    });
    expect(leak).toEqual({ mle: 0, tpl: 0, set: 0, smr: 0 });

    const raw = await appPool.connect();
    try {
      await raw.query('BEGIN');
      await raw.query(`SELECT set_config('app.current_organization_id', '', true), set_config('app.is_super_admin', 'false', true)`);
      const cnt = await raw.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM scheduled_membership_reminders`);
      await raw.query('ROLLBACK');
      expect(Number(cnt.rows[0]?.cnt)).toBe(0);
    } finally {
      raw.release();
    }
  });
});
