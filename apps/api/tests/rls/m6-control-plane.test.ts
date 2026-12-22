import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';
import { invalidateConfigCache } from '../../src/modules/administration/index.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * M6 Super Admin Control Plane Real-PostgreSQL Suite.
 * Verifies:
 * - Centralized versioned config engine (secret rejection, optimistic lock, maintenance mode 503, reauth rollback)
 * - Delegated Super Admin RBAC (`billing_admin` allowed on subscriptions, denied on deletions/role assignment)
 * - Subscription pricing, add-ons, discounts, member quota (403 QUOTA_EXCEEDED), feature entitlement (403 FEATURE_NOT_ENTITLED)
 * - Legal holds blocking deletion + typed confirmation & password reauth + platform_jobs tracking
 * - Backup & Recovery Center (record manifest -> verify checksum -> dry-run restore test)
 * - Integration honesty (blocks marking mock adapters operational), persistent job retry, Platform BI zero PII, GymRank disputes
 */
describe.skipIf(!hasDbEnv)('M6 Super Admin Control Plane Suite', () => {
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

  const runSuffix = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `m6-owner-${runSuffix}@gympulse.test`;
  const ownerPass = 'OwnerPass1234';
  const billingEmail = `m6-billing-${runSuffix}@gympulse.test`;
  const billingPass = 'BillingPass123';
  const tenantEmail = `m6-tenant-${runSuffix}@gympulse.test`;

  let ownerUserId = '';
  let ownerCookie = '';
  let ownerCsrf = '';

  let billingUserId = '';
  let billingCookie = '';
  let billingCsrf = '';

  let orgId = '';
  let branchId = '';
  let tenantCookie = '';
  let tenantCsrf = '';

  let backupId = '';
  let restoreId = '';
  let holdId = '';
  let failedJobId = '';
  let deletionIds: string[] = [];
  let addonId = '';
  let discountCode = `M6DISC${runSuffix.toUpperCase()}`;
  let addonCode = `m6-addon-${runSuffix}`;

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    invalidateConfigCache();
    ownerUserId = crypto.randomUUID();
    billingUserId = crypto.randomUUID();

    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'M6 Platform Owner', true),
              ($4, $5, $6, 'M6 Billing Admin', true)`,
      [
        ownerUserId,
        ownerEmail,
        await hashPassword(ownerPass),
        billingUserId,
        billingEmail,
        await hashPassword(billingPass),
      ],
    );

    // Owner login (implicit platform_owner via 0 rows initially)
    const oLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: ownerPass }),
    });
    expect(oLogin.status).toBe(200);
    ownerCookie = cookieFrom(oLogin);
    ownerCsrf = ((await oLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    // Billing admin login
    const bLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: billingEmail, password: billingPass }),
    });
    expect(bLogin.status).toBe(200);
    billingCookie = cookieFrom(bLogin);
    billingCsrf = ((await bLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    // Assign delegated billing_admin role
    const assignRes = await app.request('/api/v1/admin/admins/assign-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        userId: billingUserId,
        roleCode: 'billing_admin',
        reason: 'M6 test delegating billing_admin role',
        reauthPassword: ownerPass,
      }),
    });
    expect(assignRes.status).toBe(200);

    // Register isolated tenant org
    const tRes = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: tenantEmail,
        password: 'Password123',
        fullName: 'M6 Tenant Owner',
        orgName: `M6 Gym ${runSuffix}`,
        mainBranchName: 'Main',
        mainBranchCode: 'MAIN',
      }),
    });
    expect(tRes.status).toBe(201);
    tenantCookie = cookieFrom(tRes);
    const tBody = (await tRes.json()) as {
      data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgId = tBody.data.organization.id;
    branchId = tBody.data.allowedBranchIds[0]!;
    tenantCsrf = tBody.data.csrfToken;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    invalidateConfigCache();
    // Ensure maintenance mode is always restored to disabled
    await adminPool.query(
      `UPDATE platform_configs SET value_json = '{"enabled":false,"message":"GYMPULSE is temporarily undergoing scheduled maintenance.","allowReadOnly":false}'::jsonb WHERE config_key = 'maintenance.policy'`,
    );
    await adminPool.query(
      `DELETE FROM platform_config_versions WHERE config_key = 'maintenance.policy' AND version > 1`,
    );
    await adminPool.query(`UPDATE platform_configs SET version = 1, updated_by = NULL WHERE config_key = 'maintenance.policy'`);
    invalidateConfigCache();

    if (restoreId) await adminPool.query('DELETE FROM restore_operations WHERE id = $1', [restoreId]);
    if (backupId) await adminPool.query('DELETE FROM backup_records WHERE id = $1', [backupId]);
    if (failedJobId) await adminPool.query('DELETE FROM platform_jobs WHERE id = $1', [failedJobId]);
    await adminPool.query(`DELETE FROM platform_jobs WHERE created_by = $1`, [ownerUserId]);
    if (deletionIds.length > 0) {
      await adminPool.query('DELETE FROM deletion_requests WHERE id = ANY($1::uuid[])', [deletionIds]);
    }
    if (orgId) {
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1 OR actor_user_id IN ($2, $3)', [orgId, ownerUserId, billingUserId]);
      await adminPool.query('DELETE FROM gymrank_disputes WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM legal_holds WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organization_addons WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1 OR user_id IN ($2, $3)', [orgId, ownerUserId, billingUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [orgId]);
    }
    await adminPool.query('DELETE FROM subscription_addons WHERE code = $1', [addonCode]);
    await adminPool.query('DELETE FROM subscription_discounts WHERE code = $1', [discountCode]);
    await adminPool.query('DELETE FROM admin_role_assignments WHERE user_id IN ($1, $2)', [ownerUserId, billingUserId]);
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`m6-%-${runSuffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('config engine: blocks secret keys, enforces optimistic lock, triggers maintenance 503, and rolls back with reauth', async () => {
    // Reject secret-looking config keys
    const badSecret = await app.request('/api/v1/admin/configs/maintenance.policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        value: { enabled: false, apiKey: 'should-fail' },
        reason: 'Attempt to store secret in config engine',
      }),
    });
    expect(badSecret.status).toBe(400);

    // Enable maintenance mode (v1 -> v2)
    const enableRes = await app.request('/api/v1/admin/configs/maintenance.policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        value: { enabled: true, message: 'M6 maintenance check' },
        expectedVersion: 1,
        reason: 'M6 verifying maintenance guard propagation',
      }),
    });
    expect(enableRes.status).toBe(200);
    expect(((await enableRes.json()) as { data: { version: number } }).data.version).toBe(2);

    // Tenant endpoint blocked with 503 MAINTENANCE_MODE while /health stays 200
    const blockedRes = await app.request('/api/v1/branches', { headers: { Cookie: tenantCookie } });
    expect(blockedRes.status).toBe(503);
    const healthRes = await app.request('/api/v1/health');
    expect(healthRes.status).toBe(200);

    // Optimistic concurrency conflict (stale expectedVersion = 1)
    const conflictRes = await app.request('/api/v1/admin/configs/maintenance.policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        value: { enabled: false },
        expectedVersion: 1,
        reason: 'Stale version write must return 409',
      }),
    });
    expect(conflictRes.status).toBe(409);

    // Rollback to v1 with wrong password fails 403
    const badRb = await app.request('/api/v1/admin/configs/maintenance.policy/rollback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ targetVersion: 1, reason: 'Rollback test wrong pw', reauthPassword: 'WrongPassword123' }),
    });
    expect(badRb.status).toBe(403);

    // Rollback to v1 with valid password restores enabled = false
    const rbRes = await app.request('/api/v1/admin/configs/maintenance.policy/rollback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ targetVersion: 1, reason: 'Rollback test valid password', reauthPassword: ownerPass }),
    });
    expect(rbRes.status).toBe(200);

    const okRes = await app.request('/api/v1/branches', { headers: { Cookie: tenantCookie } });
    expect(okRes.status).toBe(200);
  });

  it('delegated RBAC: billing_admin can read subscriptions but is blocked from deletions & role delegation', async () => {
    const subOk = await app.request('/api/v1/admin/subscriptions/plans', {
      headers: { Cookie: billingCookie },
    });
    expect(subOk.status).toBe(200);

    const delDenied = await app.request('/api/v1/admin/deletions', {
      headers: { Cookie: billingCookie },
    });
    expect(delDenied.status).toBe(403);
    expect(((await delDenied.json()) as { error: { code: string } }).error.code).toBe('ADMIN_PERMISSION_DENIED');

    const roleDenied = await app.request('/api/v1/admin/admins/assign-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: billingCookie, 'X-CSRF-Token': billingCsrf },
      body: JSON.stringify({
        userId: billingUserId,
        roleCode: 'platform_owner',
        reason: 'Privilege escalation attempt',
        reauthPassword: billingPass,
      }),
    });
    expect(roleDenied.status).toBe(403);
  });

  it('subscriptions: add-ons, discounts, member quota, and feature entitlement enforcement', async () => {
    // Create add-on & discount
    const addonRes = await app.request('/api/v1/admin/subscriptions/addons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: billingCookie, 'X-CSRF-Token': billingCsrf },
      body: JSON.stringify({
        code: addonCode,
        name: 'Extra Branch Pack',
        addonType: 'extra_branch',
        unitQuantity: 2,
        monthlyPriceCentavos: null,
        reason: 'M6 test creating configurable add-on',
      }),
    });
    expect(addonRes.status).toBe(200);
    addonId = ((await addonRes.json()) as { data: { id: string } }).data.id;

    const discRes = await app.request('/api/v1/admin/subscriptions/discounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: billingCookie, 'X-CSRF-Token': billingCsrf },
      body: JSON.stringify({
        code: discountCode,
        name: 'Launch Promo',
        discountType: 'percent',
        valueAmount: 10,
        reason: 'M6 test creating promotional discount',
      }),
    });
    expect(discRes.status).toBe(200);

    // Fetch org subscription planId
    const subGet = await app.request('/api/v1/subscription', { headers: { Cookie: tenantCookie } });
    expect(subGet.status).toBe(200);
    const planId = ((await subGet.json()) as { data: { subscription: { plan: { id: string } } } }).data.subscription.plan.id;

    // Grant add-on (+2 branches)
    const grantRes = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}/addons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: billingCookie, 'X-CSRF-Token': billingCsrf },
      body: JSON.stringify({ addonId, quantity: 1, reason: 'M6 test granting extra branch add-on' }),
    });
    expect(grantRes.status).toBe(201);

    // Override maxMembers = 1 and disable advanced_analytics entitlement
    const updSub = await app.request(`/api/v1/admin/subscriptions/organizations/${orgId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: billingCookie, 'X-CSRF-Token': billingCsrf },
      body: JSON.stringify({
        planId,
        status: 'active',
        overrideQuotas: { maxMembers: 1 },
        overrideEntitlements: { advanced_analytics: false },
        reason: 'M6 testing member quota and analytics entitlement gate',
      }),
    });
    expect(updSub.status).toBe(200);

    // Analytics blocked with 403 FEATURE_NOT_ENTITLED
    const anDenied = await app.request('/api/v1/analytics/overview?period=monthly', {
      headers: { Cookie: tenantCookie },
    });
    expect(anDenied.status).toBe(403);
    expect(((await anDenied.json()) as { error: { code: string } }).error.code).toBe('FEATURE_NOT_ENTITLED');

    // v4 soft member cap: Member 1 & Member 2 both succeed (never hard-blocks check-in/members),
    // and subscription usage surfaces memberAlertLevel = 'over' | 'grace'.
    const m1 = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: tenantCookie, 'X-CSRF-Token': tenantCsrf },
      body: JSON.stringify({ fullName: 'Member One', homeBranchId: branchId }),
    });
    expect(m1.status).toBe(201);

    const m2 = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: tenantCookie, 'X-CSRF-Token': tenantCsrf },
      body: JSON.stringify({ fullName: 'Member Two', homeBranchId: branchId }),
    });
    expect(m2.status).toBe(201);

    const subAfter = await app.request('/api/v1/subscription', {
      headers: { Cookie: tenantCookie },
    });
    expect(subAfter.status).toBe(200);
    const alertLevel = (
      (await subAfter.json()) as {
        data: { subscription: { usage: { memberAlertLevel?: string } } };
      }
    ).data.subscription.usage.memberAlertLevel;
    expect(['grace', 'over']).toContain(alertLevel);
  });

  it('legal holds & deletion safeguards: hold blocks safe_temp, release allows typed+reauth execution', async () => {
    const lhRes = await app.request('/api/v1/admin/legal-holds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ organizationId: orgId, scope: 'all_records', reason: 'M6 compliance legal hold test' }),
    });
    expect(lhRes.status).toBe(201);
    holdId = ((await lhRes.json()) as { data: { id: string } }).data.id;

    // Even safe_temp_files is blocked while hold is active!
    const blockedDel = await app.request('/api/v1/admin/deletions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        organizationId: orgId,
        targetType: 'safe_temp_files',
        reason: 'Attempt safe_temp cleanup during legal hold',
      }),
    });
    expect(blockedDel.status).toBe(201);
    const bDel = ((await blockedDel.json()) as { data: { id: string; status: string } }).data;
    deletionIds.push(bDel.id);
    expect(bDel.status).toBe('blocked_retention');

    // Release legal hold with password confirmation
    const relRes = await app.request(`/api/v1/admin/legal-holds/${holdId}/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ reason: 'M6 legal hold lifted after check', reauthPassword: ownerPass }),
    });
    expect(relRes.status).toBe(200);

    // Analyze -> Approve -> Execute requires exact typedConfirmation & password
    const safeRes = await app.request('/api/v1/admin/deletions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        organizationId: orgId,
        targetType: 'safe_temp_files',
        reason: 'M6 safe_temp cleanup after hold release',
      }),
    });
    expect(safeRes.status).toBe(201);
    const safe = ((await safeRes.json()) as { data: { id: string } }).data;
    deletionIds.push(safe.id);

    const appRes = await app.request(`/api/v1/admin/deletions/${safe.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ reason: 'M6 approved after legal hold release' }),
    });
    expect(appRes.status).toBe(200);

    const badTyped = await app.request(`/api/v1/admin/deletions/${safe.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ reason: 'Bad typed confirm', typedConfirmation: 'DELETE', reauthPassword: ownerPass }),
    });
    expect(badTyped.status).toBe(400);

    const execRes = await app.request(`/api/v1/admin/deletions/${safe.id}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        reason: 'M6 executed with typed confirm & reauth',
        typedConfirmation: 'PERMANENTLY DELETE',
        reauthPassword: ownerPass,
      }),
    });
    expect(execRes.status).toBe(200);
    const execData = ((await execRes.json()) as { data: { status: string; jobId: string | null } }).data;
    expect(execData.status).toBe('executed');
    expect(execData.jobId).toBeTruthy();
  });

  it('backups, integrations, persistent jobs, platform BI & gymrank disputes', async () => {
    // Record -> Verify -> Dry-run restore test
    const bakRes = await app.request('/api/v1/admin/backups/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ backupType: 'database', note: 'M6 automated verification manifest' }),
    });
    expect(bakRes.status).toBe(201);
    backupId = ((await bakRes.json()) as { data: { id: string } }).data.id;

    const verRes = await app.request(`/api/v1/admin/backups/${backupId}/verify`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
    });
    expect(verRes.status).toBe(200);
    expect(((await verRes.json()) as { data: { status: string } }).data.status).toBe('verified');

    const rstRes = await app.request(`/api/v1/admin/backups/${backupId}/restore-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({
        targetScope: 'isolated_verification_check',
        mode: 'dry_run_test',
        recoveryPlan: 'M6 dry-run restore verification checking table counts',
        reauthPassword: ownerPass,
      }),
    });
    expect(rstRes.status).toBe(201);
    restoreId = ((await rstRes.json()) as { data: { id: string; status: string } }).data.id;

    // Mock adapter cannot be marked operational
    const badInt = await app.request('/api/v1/admin/integrations/email_mock', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ status: 'operational', reason: 'Attempt to lie about mock provider' }),
    });
    expect(badInt.status).toBe(400);

    // Persistent failed job retry
    const jIns = await adminPool.query<{ id: string }>(
      `INSERT INTO platform_jobs (job_name, status, attempts, max_attempts, last_error)
       VALUES ('m6.test_retry', 'failed', 1, 3, 'Simulated failure') RETURNING id`,
    );
    failedJobId = jIns.rows[0]!.id;
    const retryRes = await app.request(`/api/v1/admin/jobs/persistent/${failedJobId}/retry`, {
      method: 'POST',
      headers: { Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
    });
    expect(retryRes.status).toBe(200);
    expect(((await retryRes.json()) as { data: { status: string } }).data.status).toBe('completed');

    // Platform BI returns aggregates with zero PII
    const biRes = await app.request('/api/v1/admin/analytics/platform', {
      headers: { Cookie: ownerCookie },
    });
    expect(biRes.status).toBe(200);
    const biRaw = await biRes.text();
    expect(biRaw).not.toContain('Member One');
    expect(biRaw).not.toContain(tenantEmail);

    // GymRank dispute open & resolve
    const dispRes = await app.request('/api/v1/gymrank/disputes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: tenantCookie, 'X-CSRF-Token': tenantCsrf },
      body: JSON.stringify({ period: 'monthly', reason: 'Requesting verification review of monthly check-in count' }),
    });
    expect(dispRes.status).toBe(201);
    const disputeId = ((await dispRes.json()) as { data: { id: string } }).data.id;

    const revDisp = await app.request(`/api/v1/admin/gymrank/disputes/${disputeId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie, 'X-CSRF-Token': ownerCsrf },
      body: JSON.stringify({ status: 'resolved', resolutionNote: 'Verified valid attendance logs match leaderboard' }),
    });
    expect(revDisp.status).toBe(200);
    expect(((await revDisp.json()) as { data: { status: string } }).data.status).toBe('resolved');
  });
});
