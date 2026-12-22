import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * M8 Real-PostgreSQL Subscriptions, Pricing, Entitlements & Provisioning Suite.
 * Runs under non-superuser `gympulse_app` (NOBYPASSRLS).
 */
describe.skipIf(!hasDbEnv)('M8 Three-Tier Subscriptions, Provisioning & Entitlements Suite', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 4) : (null as never);
  const db = hasDbEnv ? new DatabaseClient(appPool) : (null as never);
  const app = hasDbEnv
    ? createApp({
        db,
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
  const saEmail = `m8-sa-${suffix}@gympulse.test`;
  const saPass = 'SuperAdminPass123';
  let saUserId = '';
  let saCookie = '';
  let saCsrf = '';

  let orgId = '';
  let branch1Id = '';
  let branch2Id = '';
  let ownerCookie = '';
  let ownerCsrf = '';
  let customPlanId = '';
  let planIds: Record<string, string> = {};

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    saUserId = crypto.randomUUID();
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'M8 Super Admin', true)`,
      [saUserId, saEmail, await hashPassword(saPass)],
    );
    const login = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: saPass }),
    });
    expect(login.status).toBe(200);
    saCookie = cookieFrom(login);
    saCsrf = ((await login.json()) as { data: { csrfToken: string } }).data.csrfToken;

    const plansRes = await app.request('/api/v1/admin/subscriptions/plans', {
      headers: { Cookie: saCookie },
    });
    expect(plansRes.status).toBe(200);
    const plans = ((await plansRes.json()) as { data: Array<{ id: string; code: string }> }).data;
    expect(plans.map((p) => p.code)).toEqual(['solo_gym', 'multi_branch', 'enterprise']);
    planIds = Object.fromEntries(plans.map((p) => [p.code, p.id]));
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    if (orgId) {
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM subscription_history WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM staff_branch_assignments WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1 OR user_id = $2', [orgId, saUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [orgId]);
    }
    if (customPlanId) {
      await adminPool.query('DELETE FROM subscription_plans WHERE id = $1', [customPlanId]);
    }
    await adminPool.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [saUserId]);
    await adminPool.query('DELETE FROM sessions WHERE user_id = $1', [saUserId]);
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`%-${suffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('public catalog returns exactly 3 active primary tiers (solo_gym, multi_branch, enterprise)', async () => {
    const res = await app.request('/api/v1/public/plans');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        plans: Array<{ code: string; pricingStatus: string; monthlyPriceCentavos: number; annualPriceCentavos: number }>;
        addons: Array<{ code: string; annualDiscountEligible: boolean }>;
      };
    };
    const codes = body.data.plans.map((p) => p.code);
    expect(codes).toEqual(['solo_gym', 'multi_branch', 'enterprise']);
    expect(body.data.plans.every((p) => p.pricingStatus === 'provisional')).toBe(true);
    expect(body.data.plans[0]?.monthlyPriceCentavos).toBe(129_000);
    expect(body.data.plans[0]?.annualPriceCentavos).toBe(1_290_000);
    const smsAddon = body.data.addons.find((a) => a.code === 'sms_pack_500');
    expect(smsAddon?.annualDiscountEligible).toBe(false);
  });

  it('registers in preview mode idempotently and rejects duplicate registrationKey with 409', async () => {
    const regKey = `m8-reg-${suffix}`;
    const payload = {
      email: `m8-owner-${suffix}@gympulse.test`,
      password: 'Password123',
      fullName: 'M8 Owner',
      orgName: `M8 Studio ${suffix}`,
      mainBranchName: 'Main Branch',
      mainBranchCode: 'MAIN',
      planCode: 'solo_gym',
      billingPeriod: 'annual',
      selectedBranchCount: 1,
      startInPreview: true,
      registrationKey: regKey,
    };
    const first = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);
    ownerCookie = cookieFrom(first);
    const data = (await first.json()) as {
      data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgId = data.data.organization.id;
    branch1Id = data.data.allowedBranchIds[0]!;
    ownerCsrf = data.data.csrfToken;

    const dup = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, email: `m8-dup-${suffix}@gympulse.test` }),
    });
    expect(dup.status).toBe(409);

    const subRes = await app.request('/api/v1/subscription', { headers: { Cookie: ownerCookie } });
    expect(subRes.status).toBe(200);
    const subBody = (await subRes.json()) as {
      data: { subscription: { status: string; plan: { code: string } } };
    };
    expect(subBody.data.subscription.status).toBe('preview');
    expect(subBody.data.subscription.plan.code).toBe('solo_gym');
  });

  it('switches plan in-place in preview, submits pending payment without auto-activating, and activates with 12-mo price lock', async () => {
    const sel = await app.request('/api/v1/subscription/selection', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ planCode: 'solo_gym', billingPeriod: 'annual', selectedBranchCount: 1 }),
    });
    expect(sel.status).toBe(200);

    const pay = await app.request('/api/v1/subscription/submit-payment-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ paymentReference: `REF-${suffix}`, paymentMethod: 'gcash', notes: 'Paid via test flow' }),
    });
    expect(pay.status).toBe(200);
    expect(((await pay.json()) as { data: { status: string } }).data.status).toBe('pending_payment');

    // Super Admin confirms manual payment & activates.
    const act = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        paymentReference: `REF-${suffix}`,
        amountCentavos: 1_290_000,
        billingPeriod: 'annual',
        selectedBranchCount: 1,
        reason: 'Verified manual receipt for M8 integration test',
      }),
    });
    expect(act.status).toBe(200);
    const actData = (await act.json()) as {
      data: {
        status: string;
        priceLockedUntil: string | null;
        pricingSnapshot: { confirmedAmountCentavos: number } | null;
        history: Array<{ eventType: string }>;
        billingRecords: Array<{ status: string }>;
      };
    };
    expect(actData.data.status).toBe('active');
    expect(actData.data.priceLockedUntil).toBeTruthy();
    expect(actData.data.pricingSnapshot?.confirmedAmountCentavos).toBe(1_290_000);
    expect(actData.data.history.some((h) => h.eventType === 'activated')).toBe(true);
    expect(actData.data.billingRecords.some((b) => b.status === 'paid')).toBe(true);
  });

  it('enforces Solo Gym quotas & entitlements while keeping CSV export and valueReport open', async () => {
    // 2nd branch blocked (max 1 on Solo Gym)
    const br2 = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ name: 'Second Branch', code: 'BR2' }),
    });
    expect(br2.status).toBe(403);
    expect(((await br2.json()) as { error: { code: string } }).error.code).toBe('QUOTA_EXCEEDED');

    // Member transfer blocked on Solo Gym
    const tr = await app.request(`/api/v1/branches/${branch1Id}/transfer-members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ targetBranchId: crypto.randomUUID(), memberIds: [crypto.randomUUID()], reason: 'Attempt transfer' }),
    });
    expect(tr.status).toBe(403);
    expect(((await tr.json()) as { error: { code: string } }).error.code).toBe('FEATURE_NOT_ENTITLED');

    // Analytics returns solo_value + valueReport
    const an = await app.request('/api/v1/analytics/overview', { headers: { Cookie: ownerCookie } });
    expect(an.status).toBe(200);
    const anData = (await an.json()) as {
      data: { insightsLevel: string; valueReport: { renewalsRecoveredThisMonth: number } };
    };
    expect(anData.data.insightsLevel).toBe('solo_value');
    expect(typeof anData.data.valueReport.renewalsRecoveredThisMonth).toBe('number');

    // Relationships (Franchise) and Standard Audit Log blocked on Solo Gym
    const relSolo = await app.request('/api/v1/relationships', { headers: { Cookie: ownerCookie } });
    expect(relSolo.status).toBe(403);
    expect(((await relSolo.json()) as { error: { code: string } }).error.code).toBe('FEATURE_NOT_ENTITLED');

    const auditSolo = await app.request('/api/v1/audit-logs', { headers: { Cookie: ownerCookie } });
    expect(auditSolo.status).toBe(403);
    expect(((await auditSolo.json()) as { error: { code: string } }).error.code).toBe('FEATURE_NOT_ENTITLED');

    // CSV export stays open on all plans
    const csv = await app.request('/api/v1/analytics/export?type=summary', { headers: { Cookie: ownerCookie } });
    expect(csv.status).toBe(200);
  });

  it('allows Multi-Branch 2nd branch, transfers, and basic insights; Enterprise gives advanced insights without auto-verifying', async () => {
    // Upgrade to Multi-Branch with 2 branches selected
    const upMb = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        planId: planIds['multi_branch'],
        status: 'active',
        billingPeriod: 'monthly',
        selectedBranchCount: 2,
        reason: 'Upgrade org to Multi-Branch for test verification',
      }),
    });
    expect(upMb.status).toBe(200);

    const mbSubCheck = await app.request('/api/v1/subscription', { headers: { Cookie: ownerCookie } });
    expect(mbSubCheck.status).toBe(200);
    expect(((await mbSubCheck.json()) as { data: { subscription: { usage: { branches: { limit: number | null } } } } }).data.subscription.usage.branches.limit).toBe(2);

    const br2 = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ name: 'Second Branch', code: 'BR2' }),
    });
    expect(br2.status).toBe(201);
    branch2Id = ((await br2.json()) as { data: { id: string } }).data.id;

    // 3rd branch blocked while only 2 branches are selected
    const br3 = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ name: 'Third Branch', code: 'BR3' }),
    });
    expect(br3.status).toBe(403);
    expect(((await br3.json()) as { error: { code: string } }).error.code).toBe('QUOTA_EXCEEDED');

    // Basic insights on Multi-Branch
    const mbAn = await app.request('/api/v1/analytics/overview', { headers: { Cookie: ownerCookie } });
    expect(mbAn.status).toBe(200);
    expect(((await mbAn.json()) as { data: { insightsLevel: string } }).data.insightsLevel).toBe('basic');

    // Multi-Branch: Audit Log allowed (30-day window), Franchise still blocked (Enterprise only)
    const mbAudit = await app.request('/api/v1/audit-logs', { headers: { Cookie: ownerCookie } });
    expect(mbAudit.status).toBe(200);
    const mbRel = await app.request('/api/v1/relationships', { headers: { Cookie: ownerCookie } });
    expect(mbRel.status).toBe(403);
    expect(((await mbRel.json()) as { error: { code: string } }).error.code).toBe('FEATURE_NOT_ENTITLED');

    // Transfer members allowed on Multi-Branch (create member first)
    const mem = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ homeBranchId: branch1Id, fullName: 'Transfer Test Member' }),
    });
    expect(mem.status).toBe(201);
    const memberId = ((await mem.json()) as { data: { id: string } }).data.id;

    const tr = await app.request(`/api/v1/branches/${branch1Id}/transfer-members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ targetBranchId: branch2Id, memberIds: [memberId], reason: 'Member moved closer to BR2' }),
    });
    expect(tr.status).toBe(200);

    // Upgrade to Enterprise -> advanced insights, verification stays unverified
    const upEnt = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        planId: planIds['enterprise'],
        status: 'active',
        billingPeriod: 'annual',
        reason: 'Upgrade org to Enterprise for test verification',
      }),
    });
    expect(upEnt.status).toBe(200);

    const entAn = await app.request('/api/v1/analytics/overview', { headers: { Cookie: ownerCookie } });
    expect(entAn.status).toBe(200);
    expect(((await entAn.json()) as { data: { insightsLevel: string } }).data.insightsLevel).toBe('advanced');

    // Enterprise: both Relationships and Audit Log allowed
    const entRel = await app.request('/api/v1/relationships', { headers: { Cookie: ownerCookie } });
    expect(entRel.status).toBe(200);
    const entAudit = await app.request('/api/v1/audit-logs', { headers: { Cookie: ownerCookie } });
    expect(entAudit.status).toBe(200);

    const orgRes = await app.request('/api/v1/organization', { headers: { Cookie: ownerCookie } });
    expect(orgRes.status).toBe(200);
    expect(((await orgRes.json()) as { data: { verificationStatus: string } }).data.verificationStatus).not.toBe('verified');
  });

  it('Super Admin can add, edit, reassign on delete, and permanently delete a custom plan; expired preserves data', async () => {
    const createPlan = await app.request('/api/v1/admin/subscriptions/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        code: `custom_${suffix}`,
        name: 'Pilot Custom Plan',
        monthlyPriceCentavos: 199_000,
        annualPriceCentavos: 1_990_000,
        includedBranches: 2,
        maxBranches: 2,
        pricingStatus: 'provisional',
        isPrimaryTier: false,
        status: 'active',
        reason: 'Super Admin creating custom pilot plan',
      }),
    });
    expect(createPlan.status).toBe(200);
    customPlanId = ((await createPlan.json()) as { data: { id: string } }).data.id;

    // Edit custom plan
    const editPlan = await app.request('/api/v1/admin/subscriptions/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        code: `custom_${suffix}`,
        name: 'Pilot Custom Plan v2',
        monthlyPriceCentavos: 219_000,
        annualPriceCentavos: 2_190_000,
        includedBranches: 2,
        maxBranches: 3,
        pricingStatus: 'approved',
        isPrimaryTier: false,
        status: 'active',
        reason: 'Super Admin editing custom pilot plan pricing',
      }),
    });
    expect(editPlan.status).toBe(200);
    expect(((await editPlan.json()) as { data: { name: string } }).data.name).toBe('Pilot Custom Plan v2');

    // Assign custom plan to org
    const assignCustom = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        planId: customPlanId,
        status: 'active',
        billingPeriod: 'monthly',
        reason: 'Assigning custom plan prior to delete guard test',
      }),
    });
    expect(assignCustom.status).toBe(200);

    // Deleting in-use plan without reassignment -> 409 PLAN_IN_USE
    const delBlocked = await app.request(`/api/v1/admin/subscriptions/plans/${customPlanId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ reason: 'Attempt deleting custom plan still in use' }),
    });
    expect(delBlocked.status).toBe(409);
    expect(((await delBlocked.json()) as { error: { code: string } }).error.code).toBe('PLAN_IN_USE');

    // Deleting in-use plan WITH reassignment migrates org & removes plan cleanly
    const delOk = await app.request(`/api/v1/admin/subscriptions/plans/${customPlanId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        reassignToPlanId: planIds['solo_gym'],
        reason: 'Migrating assigned org and deleting custom pilot plan',
      }),
    });
    expect(delOk.status).toBe(200);
    expect(((await delOk.json()) as { data: { reassignedOrganizations: number } }).data.reassignedOrganizations).toBe(1);
    customPlanId = '';

    // Verify only the 3 official plans remain
    const afterPlans = await app.request('/api/v1/admin/subscriptions/plans', {
      headers: { Cookie: saCookie },
    });
    expect(afterPlans.status).toBe(200);
    expect(((await afterPlans.json()) as { data: Array<{ code: string }> }).data.map((p) => p.code)).toEqual([
      'solo_gym',
      'multi_branch',
      'enterprise',
    ]);

    // Expire org subscription -> members and CSV export remain readable (data preserved!)
    const exp = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        planId: planIds['solo_gym'],
        status: 'expired',
        billingPeriod: 'monthly',
        reason: 'Simulating expired subscription data retention check',
      }),
    });
    expect(exp.status).toBe(200);

    const membersRes = await app.request('/api/v1/members', { headers: { Cookie: ownerCookie } });
    expect(membersRes.status).toBe(200);
    const csvRes = await app.request('/api/v1/analytics/export?type=summary', { headers: { Cookie: ownerCookie } });
    expect(csvRes.status).toBe(200);
  });
});
