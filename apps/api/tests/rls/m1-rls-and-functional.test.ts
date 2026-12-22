import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * Full real-PostgreSQL RLS & M1 Functional Test Suite.
 * Runs against Neon Singapore (or local PG16) using non-superuser `gympulse_app`.
 * Covers: T-SEC-01..05, T-SEC-10..12 and T-M1-01..09.
 */
describe.skipIf(!hasDbEnv)('M1 Real-PostgreSQL RLS & Functional Suite', () => {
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
  let orgACookie = '';
  let orgACsrf = '';
  let orgAId = '';
  let orgAMainBranchId = '';
  let orgABranch2Id = '';

  let orgBCookie = '';
  let orgBId = '';

  let bmCookie = '';
  let bmCsrf = '';

  let superAdminCookie = '';
  let superAdminCsrf = '';
  let superAdminUserId = '';

  function cookieFrom(res: Response): string {
    const raw = res.headers.get('set-cookie') ?? '';
    return raw.split(';')[0] ?? '';
  }

  beforeAll(async () => {
    // Verify `gympulse_app` does NOT have BYPASSRLS or superuser.
    const roleCheck = await appPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(roleCheck.rows[0]?.rolsuper).toBe(false);
    expect(roleCheck.rows[0]?.rolbypassrls).toBe(false);

    // Seed a platform Super Admin account via adminPool.
    superAdminUserId = crypto.randomUUID();
    const saEmail = `superadmin-${runSuffix}@gympulse.test`;
    const saHash = await hashPassword('SuperAdminPass123');
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'Platform Super Admin', true)`,
      [superAdminUserId, saEmail, saHash],
    );

    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: 'SuperAdminPass123' }),
    });
    expect(saLogin.status).toBe(200);
    superAdminCookie = cookieFrom(saLogin);
    superAdminCsrf = ((await saLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    // Cleanup seeded test records via adminPool so repeated runs stay clean.
    const orgIds = [orgAId, orgBId].filter(Boolean);
    if (orgIds.length > 0) {
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM staff_branch_assignments WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM branch_addition_requests WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = ANY($1::uuid[]) OR user_id = $2', [orgIds, superAdminUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    }
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`%-${runSuffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('T-M1-01 & T-M1-03: registers isolated Org A and independent Org B', async () => {
    const resA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `owner-a-${runSuffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner A',
        orgName: `Gym A ${runSuffix}`,
        mainBranchName: 'Branch 1 Main',
        mainBranchCode: 'MAIN1',
      }),
    });
    expect(resA.status).toBe(201);
    orgACookie = cookieFrom(resA);
    const bodyA = (await resA.json()) as {
      data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgAId = bodyA.data.organization.id;
    orgAMainBranchId = bodyA.data.allowedBranchIds[0]!;
    orgACsrf = bodyA.data.csrfToken;

    const resB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `owner-b-${runSuffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner B',
        orgName: `Gym B ${runSuffix}`,
        mainBranchName: 'Gym B Main',
        mainBranchCode: 'MAINB',
      }),
    });
    expect(resB.status).toBe(201);
    orgBCookie = cookieFrom(resB);
    orgBId = ((await resB.json()) as { data: { organization: { id: string } } }).data.organization.id;
    expect(orgAId).not.toBe(orgBId);
  });

  it('T-SEC-11 & T-SEC-10: FORCE RLS fails closed (0 rows) when organization_id is unset', async () => {
    const count = await db.withPlatformTx(async (tx) => {
      const r = await tx.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM branches');
      return Number(r.rows[0]?.cnt ?? '0');
    });
    expect(count).toBe(0);
  });

  it('T-M1-04: rejects unsetting or archiving sole Main Branch (R3)', async () => {
    const res = await app.request(`/api/v1/branches/${orgAMainBranchId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ status: 'archived' }),
    });
    expect(res.status).toBe(409);
  });

  it('T-M1-02, T-M1-05 & T-M1-06: expands Org A with Branch 2 via direct add and approved request (R4, R10)', async () => {
    const addRes = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ name: 'Branch 2', code: 'BR2', timezone: 'Asia/Manila' }),
    });
    expect(addRes.status).toBe(201);
    orgABranch2Id = ((await addRes.json()) as { data: { id: string } }).data.id;

    const reqRes = await app.request('/api/v1/branch-requests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ proposedName: 'Branch 3', proposedCode: 'BR3' }),
    });
    expect(reqRes.status).toBe(201);
    const reqId = ((await reqRes.json()) as { data: { id: string } }).data.id;

    const decideRes = await app.request(`/api/v1/branch-requests/${reqId}/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ decision: 'approved', reviewNote: 'Verified same owner' }),
    });
    expect(decideRes.status).toBe(200);
    expect(((await decideRes.json()) as { data: { createdBranchId: string | null } }).data.createdBranchId).toBeTruthy();
  });

  it('T-SEC-01, T-SEC-02, T-SEC-04 & T-SEC-05: blocks cross-tenant IDOR, tampering, and unauth access', async () => {
    // Unauth denied (T-SEC-05)
    const unauth = await app.request('/api/v1/organization');
    expect(unauth.status).toBe(401);

    // Body org_id tampering rejected (T-SEC-02)
    const tamper = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ name: 'Evil', code: 'EVIL', organization_id: orgBId }),
    });
    expect(tamper.status).toBe(403);

    // Org B cannot see Org A's branch (T-SEC-01 / T-SEC-04)
    const listB = await app.request('/api/v1/branches', { headers: { Cookie: orgBCookie } });
    expect(listB.status).toBe(200);
    const branchesB = ((await listB.json()) as { data: Array<{ organizationId: string }> }).data;
    expect(branchesB.every((b) => b.organizationId === orgBId)).toBe(true);
  });

  it('T-SEC-03 & T-M1-07: scopes Branch Manager strictly to assigned branch', async () => {
    const inv = await app.request('/api/v1/staff', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({
        email: `bm-a-${runSuffix}@gympulse.test`,
        fullName: 'BM Branch 1',
        temporaryPassword: 'Password123',
        role: 'branch_manager',
        allBranches: false,
        branchIds: [orgAMainBranchId],
      }),
    });
    expect(inv.status).toBe(201);

    const bmLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `bm-a-${runSuffix}@gympulse.test`, password: 'Password123' }),
    });
    expect(bmLogin.status).toBe(200);
    bmCookie = cookieFrom(bmLogin);
    bmCsrf = ((await bmLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    // BM cannot edit unassigned Branch 2 (T-SEC-03)
    const crossBranch = await app.request(`/api/v1/branches/${orgABranch2Id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bmCookie,
        'X-CSRF-Token': bmCsrf,
      },
      body: JSON.stringify({ operatingHours: { mon: '08:00-20:00' } }),
    });
    expect(crossBranch.status).toBe(403);

    // BM cannot invite staff (T-M1-07)
    const esc = await app.request('/api/v1/staff', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bmCookie,
        'X-CSRF-Token': bmCsrf,
      },
      body: JSON.stringify({
        email: `esc-${runSuffix}@gympulse.test`,
        fullName: 'Esc',
        temporaryPassword: 'Password123',
        role: 'owner',
      }),
    });
    expect(esc.status).toBe(403);
  });

  it('T-M1-08: audit_logs is append-only (UPDATE/DELETE rejected for gympulse_app)', async () => {
    await expect(
      db.withTenantTx({ orgId: orgAId, userId: superAdminUserId }, async (tx) => {
        await tx.query(`DELETE FROM audit_logs WHERE organization_id = $1`, [orgAId]);
      }),
    ).rejects.toThrow();
  });

  it('T-SEC-12 & T-M1-09: Super Admin break-glass requires reason and writes immutable platform audit log', async () => {
    const noReason = await app.request('/api/v1/admin/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({ organizationId: orgAId, reason: 'short' }),
    });
    expect(noReason.status).toBe(400);

    const valid = await app.request('/api/v1/admin/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        organizationId: orgAId,
        reason: 'Ticket #INC-9001: owner requested verification of active branch count',
      }),
    });
    expect(valid.status).toBe(200);
    const data = ((await valid.json()) as { data: { branchCount: number; auditRecorded: boolean } }).data;
    expect(data.branchCount).toBe(3);
    expect(data.auditRecorded).toBe(true);
  });

  it('Super Admin platform console APIs work for super_admin and return 403 for tenant owners', async () => {
    // Non-super-admin tenant owner is strictly blocked from all /admin/* endpoints.
    for (const path of [
      '/api/v1/admin/overview',
      '/api/v1/admin/organizations',
      '/api/v1/admin/audit-logs',
      '/api/v1/admin/storage',
      '/api/v1/admin/system',
    ]) {
      const denied = await app.request(path, { headers: { Cookie: orgACookie } });
      expect(denied.status).toBe(403);
    }
    const deniedStatusPatch = await app.request(`/api/v1/admin/organizations/${orgAId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgACookie,
        'X-CSRF-Token': orgACsrf,
      },
      body: JSON.stringify({ status: 'suspended', reason: 'Attempted unauthorized status change' }),
    });
    expect(deniedStatusPatch.status).toBe(403);

    // Overview returns aggregate counts and runtime metadata.
    const overviewRes = await app.request('/api/v1/admin/overview', {
      headers: { Cookie: superAdminCookie },
    });
    expect(overviewRes.status).toBe(200);
    const overview = (
      (await overviewRes.json()) as {
        data: { orgCounts: { total: number }; branchCount: number };
      }
    ).data;
    expect(overview.orgCounts.total).toBeGreaterThanOrEqual(2);
    expect(overview.branchCount).toBeGreaterThanOrEqual(4);

    // Directory search finds Org A.
    const dirRes = await app.request(
      `/api/v1/admin/organizations?q=${encodeURIComponent(runSuffix)}`,
      { headers: { Cookie: superAdminCookie } },
    );
    expect(dirRes.status).toBe(200);
    const dirRows = (
      (await dirRes.json()) as { data: Array<{ id: string; branchCount: number }> }
    ).data;
    const foundOrgA = dirRows.find((r) => r.id === orgAId);
    expect(foundOrgA?.branchCount).toBe(3);

    // Status change requires >=10-char reason; suspend & reactivate Org A cleanly.
    const shortReason = await app.request(`/api/v1/admin/organizations/${orgAId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({ status: 'suspended', reason: 'short' }),
    });
    expect(shortReason.status).toBe(400);

    const suspendRes = await app.request(`/api/v1/admin/organizations/${orgAId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        status: 'suspended',
        reason: 'Test ticket #SUP-101 temporary suspension check',
      }),
    });
    expect(suspendRes.status).toBe(200);
    expect(((await suspendRes.json()) as { data: { status: string } }).data.status).toBe('suspended');

    const reactivateRes = await app.request(`/api/v1/admin/organizations/${orgAId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        status: 'active',
        reason: 'Test ticket #SUP-101 reactivation after check',
      }),
    });
    expect(reactivateRes.status).toBe(200);

    // Feature flags update with reason.
    const flagRes = await app.request(`/api/v1/admin/organizations/${orgAId}/feature-flags`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        featureFlags: { sms_reminders_pilot: true, offline_sync_beta: false },
        reason: 'Enable pilot SMS reminder flag for verification',
      }),
    });
    expect(flagRes.status).toBe(200);
    const updatedFlags = (
      (await flagRes.json()) as { data: { featureFlags: Record<string, boolean> } }
    ).data.featureFlags;
    expect(updatedFlags.sms_reminders_pilot).toBe(true);
    expect(updatedFlags.offline_sync_beta).toBe(false);

    // Platform audit logs capture all Super Admin actions for Org A.
    const auditRes = await app.request(`/api/v1/admin/audit-logs?organizationId=${orgAId}`, {
      headers: { Cookie: superAdminCookie },
    });
    expect(auditRes.status).toBe(200);
    const actions = (
      (await auditRes.json()) as { data: Array<{ action: string; isPlatformEvent: boolean }> }
    ).data;
    expect(actions.every((a) => a.isPlatformEvent)).toBe(true);
    expect(actions.some((a) => a.action === 'super_admin.organization_status_changed')).toBe(true);
    expect(actions.some((a) => a.action === 'super_admin.organization_feature_flags_updated')).toBe(
      true,
    );

    // Storage usage endpoint returns org aggregates.
    const storageRes = await app.request('/api/v1/admin/storage', {
      headers: { Cookie: superAdminCookie },
    });
    expect(storageRes.status).toBe(200);
    const storageRows = (
      (await storageRes.json()) as { data: Array<{ organizationId: string; fileCount: number }> }
    ).data;
    expect(storageRows.some((r) => r.organizationId === orgAId)).toBe(true);

    // System status confirms all 41 tenant tables enforce FORCE RLS with policies.
    const systemRes = await app.request('/api/v1/admin/system', {
      headers: { Cookie: superAdminCookie },
    });
    expect(systemRes.status).toBe(200);
    const sys = (
      (await systemRes.json()) as {
        data: { dbConnected: boolean; rlsTablesChecked: number; rlsCompliantCount: number };
      }
    ).data;
    expect(sys.dbConnected).toBe(true);
    expect(sys.rlsTablesChecked).toBe(41);
    expect(sys.rlsCompliantCount).toBe(41);
  });
});
