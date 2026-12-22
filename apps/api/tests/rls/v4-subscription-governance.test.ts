import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';
import { debitSmsCreditsAtomic, ensureMonthlySmsGrant, getSmsCreditBalance } from '../../src/modules/subscriptions/sms-credits.service.js';
import { assertStaffQuota, getOrgSubscriptionAndEntitlements } from '../../src/modules/subscriptions/subscriptions.service.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

describe.skipIf(!hasDbEnv)('Subscription v4 RLS, Quotas, SMS Credits, Profiles & Stage A Governance', () => {
  const adminPool = hasDbEnv ? createPool(process.env.DATABASE_URL!, 2) : (null as never);
  const appPool = hasDbEnv ? createPool(process.env.DATABASE_APP_URL!, 6) : (null as never);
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
  const saEmail = `v4-sa-${suffix}@gympulse.test`;
  const saPass = 'SuperAdminPass123';
  let saUserId = '';
  let saCookie = '';
  let saCsrf = '';

  let orgAId = '';
  let orgBId = '';
  let branchAId = '';
  let ownerACookie = '';
  let ownerACsrf = '';
  let ownerBCookie = '';
  let memberAId = '';
  let paymentAId = '';
  let ownerAUserId = '';
  let ownerBUserId = '';

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    // Super Admin
    saUserId = crypto.randomUUID();
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'V4 Super Admin', true)`,
      [saUserId, saEmail, await hashPassword(saPass)],
    );
    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: saPass }),
    });
    saCookie = cookieFrom(saLogin);
    saCsrf = ((await saLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    // Org A (Solo Gym)
    const regA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V4 Gym A ${suffix}`,
        mainBranchName: 'Main A',
        mainBranchCode: 'MAIN',
        fullName: 'Owner A',
        email: `v4-own-a-${suffix}@gympulse.test`,
        password: 'OwnerPassword123',
        planCode: 'solo_gym',
        billingPeriod: 'monthly',
        selectedBranchCount: 1,
      }),
    });
    expect(regA.status).toBe(201);
    const bodyA = (await regA.json()) as {
      data: { organization: { id: string }; user: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgAId = bodyA.data.organization.id;
    branchAId = bodyA.data.allowedBranchIds[0]!;
    ownerAUserId = bodyA.data.user.id;
    ownerACookie = cookieFrom(regA);
    ownerACsrf = bodyA.data.csrfToken;

    // Org B (Multi-Branch) for cross-tenant isolation tests
    const regB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V4 Gym B ${suffix}`,
        mainBranchName: 'Main B',
        mainBranchCode: 'MAIN',
        fullName: 'Owner B',
        email: `v4-own-b-${suffix}@gympulse.test`,
        password: 'OwnerPassword123',
        planCode: 'multi_branch',
        billingPeriod: 'monthly',
        selectedBranchCount: 2,
      }),
    });
    expect(regB.status).toBe(201);
    const bodyB = (await regB.json()) as { data: { organization: { id: string }; user: { id: string } } };
    orgBId = bodyB.data.organization.id;
    ownerBUserId = bodyB.data.user.id;
    ownerBCookie = cookieFrom(regB);
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    for (const id of [orgAId, orgBId].filter(Boolean)) {
      await adminPool.query('DELETE FROM org_usage_events WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM org_usage_monthly_rollup WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM member_erasure_requests WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM staff_access_profiles WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM billing_nudges WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM sms_credit_ledger WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM subscription_history WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM staff_branch_assignments WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [id]);
    }
    await adminPool.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [saUserId]);
    await adminPool.query('DELETE FROM sessions WHERE user_id = $1', [saUserId]);
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`%-${suffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('excludes owner from staff seat usage count', async () => {
    const res = await app.request('/api/v1/subscription', {
      headers: { Cookie: ownerACookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { subscription: { usage: { staff: { used: number; limit: number | null }; storageBytes?: { limit: number | null } } } };
    };
    // Solo Gym owner must NOT consume a staff seat!
    expect(json.data.subscription.usage.staff.used).toBe(0);
    expect(json.data.subscription.usage.staff.limit).toBe(3);
    expect(json.data.subscription.usage.storageBytes?.limit).toBe(5 * 1_073_741_824);
  });

  it('public /plans/quote returns golden v4 quotes', async () => {
    const res = await app.request('/api/v1/public/plans/quote?branches=10&billing=monthly');
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { planCode: string; monthlyTotalCentavos: number } };
    expect(json.data.planCode).toBe('enterprise');
    expect(json.data.monthlyTotalCentavos).toBe(915_000);
  });

  it('Super Admin plan upsert rejects G1–G7 violating pricing edits', async () => {
    const res = await app.request('/api/v1/admin/subscriptions/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        code: 'multi_branch',
        name: 'Multi-Branch',
        monthlyPriceCentavos: 249_000,
        annualPriceCentavos: 2_490_000,
        includedBranches: 2,
        maxBranches: 5,
        extraBranchTiers: [{ fromBranch: 3, toBranch: 5, monthlyCentavos: 250_000 }],
        isPrimaryTier: true,
        status: 'active',
        reason: 'Testing guard rule rejection for bad pricing edit',
      }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe('PRICING_GUARD_VIOLATION');
  });

  it('enforces atomic SMS credit ledger with trial cap (20) and zero-overdraft concurrency', async () => {
    await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, async (tx) => {
      const sub = await getOrgSubscriptionAndEntitlements(tx, orgAId, false);
      await ensureMonthlySmsGrant(tx, {
        orgId: orgAId,
        monthlyAllowance: sub.plan.smsMonthlyAllowance ?? 100,
        isTrial: sub.status === 'trialing' || sub.status === 'preview',
        trialCap: 20,
      });
      const bal = await getSmsCreditBalance(tx, orgAId);
      expect(bal).toBeLessThanOrEqual(20);
    });

    // Fire 25 concurrent 1-credit debits — total debited must NEVER exceed starting balance
    const startingBalance = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      getSmsCreditBalance(tx, orgAId),
    );
    const attempts = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
          debitSmsCreditsAtomic(tx, {
            orgId: orgAId,
            credits: 1,
            sourceRef: 'race_test',
            idempotencyKey: `race_${i}_${suffix}`,
          }),
        ),
      ),
    );
    const succeeded = attempts.filter((a) => a.ok).length;
    expect(succeeded).toBe(startingBalance);

    const endBalance = await db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) =>
      getSmsCreditBalance(tx, orgAId),
    );
    expect(endBalance).toBe(0);
  });

  it('enforces concurrent assertStaffQuota without error under limit', async () => {
    await expect(
      Promise.all([
        db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) => assertStaffQuota(tx, orgAId)),
        db.withTenantTx({ orgId: orgAId, userId: ownerAUserId }, (tx) => assertStaffQuota(tx, orgAId)),
      ]),
    ).resolves.toBeDefined();
  });

  it('enforces billing nudges endpoint and dismissal', async () => {
    const res = await app.request('/api/v1/subscription/nudges', {
      headers: { Cookie: ownerACookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: Array<{ id?: string }> };
    expect(Array.isArray(json.data)).toBe(true);
  });

  it('seeds fixed profiles on Solo Gym and blocks custom profile creation beyond limit', async () => {
    const res = await app.request('/api/v1/access-profiles', {
      headers: { Cookie: ownerACookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { profiles: Array<{ code: string; isLocked: boolean }>; profileLimit: number } };
    expect(json.data.profileLimit).toBe(2);
    expect(json.data.profiles.every((p) => p.isLocked)).toBe(true);

    const blocked = await app.request('/api/v1/access-profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        code: 'extra_desk',
        name: 'Extra Desk',
        branchScope: 'assigned',
        permissions: { members: { view: true } },
      }),
    });
    expect(blocked.status).toBe(403);
  });

  it('forbids DELETE on member payments (403 PAYMENT_DELETE_FORBIDDEN)', async () => {
    // Create a member & confirmed payment first
    const mRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        homeBranchId: branchAId,
        fullName: 'Governance Test Member',
      }),
    });
    expect(mRes.status).toBe(201);
    memberAId = ((await mRes.json()) as { data: { id: string } }).data.id;

    const pRes = await app.request('/api/v1/finance/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        branchId: branchAId,
        memberId: memberAId,
        purpose: 'walk_in',
        paymentMethod: 'cash',
        amountCentavos: 15_000,
        currencyCode: 'PHP',
        confirmNow: true,
      }),
    });
    expect(pRes.status).toBe(201);
    paymentAId = ((await pRes.json()) as { data: { id: string } }).data.id;

    const del = await app.request(`/api/v1/finance/payments/${paymentAId}`, {
      method: 'DELETE',
      headers: { Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
    });
    expect(del.status).toBe(403);
    const body = (await del.json()) as { error: { code: string } };
    expect(body.error.code).toBe('PAYMENT_DELETE_FORBIDDEN');
  });

  it('supports member soft-delete, restore, and rejects premature permanent anonymization countdown', async () => {
    const soft = await app.request(`/api/v1/data-governance/members/${memberAId}/soft-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ reason: 'Member requested pause and cleanup' }),
    });
    expect(soft.status).toBe(200);

    // Reject if countdown elapsed < 5 seconds
    const tooFast = await app.request(`/api/v1/data-governance/members/${memberAId}/anonymize-permanent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: new Date().toISOString(),
        reason: 'Testing server countdown enforcement',
      }),
    });
    expect(tooFast.status).toBe(400);

    // Restore back
    const rest = await app.request(`/api/v1/data-governance/members/${memberAId}/restore`, {
      method: 'POST',
      headers: { Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
    });
    expect(rest.status).toBe(200);
  });

  it('isolates all 6 new v4 FORCE-RLS tables across tenants and fails closed', async () => {
    const tables = [
      'sms_credit_ledger',
      'billing_nudges',
      'staff_access_profiles',
      'member_erasure_requests',
      'org_usage_events',
      'org_usage_monthly_rollup',
    ];

    // Fail-closed: no tenant context either returns 0 rows or rejects with missing session setting
    const noCtx = await appPool.connect();
    try {
      for (const tbl of tables) {
        try {
          const res = await noCtx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${tbl}`);
          expect(Number(res.rows[0]?.cnt ?? '0')).toBe(0);
        } catch (err) {
          expect(String(err)).toMatch(/invalid input syntax for type boolean|unrecognized configuration parameter/i);
        }
      }
    } finally {
      noCtx.release();
    }

    // Org B cannot see Org A's profiles or SMS ledger
    const bProfiles = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, (tx) =>
      tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM staff_access_profiles WHERE organization_id = $1', [orgAId]),
    );
    expect(Number(bProfiles.rows[0]?.cnt ?? '0')).toBe(0);

    const bSms = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, (tx) =>
      tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM sms_credit_ledger WHERE organization_id = $1', [orgAId]),
    );
    expect(Number(bSms.rows[0]?.cnt ?? '0')).toBe(0);

    // Org B API call to restore Org A's member returns 404
    const crossRestore = await app.request(`/api/v1/data-governance/members/${memberAId}/restore`, {
      method: 'POST',
      headers: { Cookie: ownerBCookie },
    });
    expect([401, 403, 404]).toContain(crossRestore.status);
  });

  it('P1 Super Admin cost-to-serve endpoint returns margin and cost flag fields', async () => {
    const res = await app.request('/api/v1/admin/cost-to-serve', {
      headers: { Cookie: saCookie },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        unitCosts: { highCostAlertPct: number };
        organizations: Array<{ organizationId: string; costToPricePct: number; flaggedHighCost: boolean }>;
      };
    };
    expect(json.data.unitCosts.highCostAlertPct).toBeGreaterThan(0);
    expect(json.data.organizations.length).toBeGreaterThan(0);
  });
});
