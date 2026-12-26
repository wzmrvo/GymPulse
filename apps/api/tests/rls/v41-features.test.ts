import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

describe.skipIf(!hasDbEnv)('v4.1 Onboarding, CSV Import, Void, Self-Serve Cancel/Downgrade, Access Decision & Platform Monitor', () => {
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
  const saEmail = `v41-sa-${suffix}@gympulse.test`;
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
  let ownerBUserId = '';
  let importJobId = '';
  let memberAId = '';
  let paymentAId = '';

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    saUserId = crypto.randomUUID();
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'V41 Super Admin', true)`,
      [saUserId, saEmail, await hashPassword(saPass)],
    );
    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: saPass }),
    });
    saCookie = cookieFrom(saLogin);
    saCsrf = ((await saLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    const regA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V41 Gym A ${suffix}`,
        mainBranchName: 'Main A',
        mainBranchCode: 'MAIN',
        fullName: 'Owner A',
        email: `v41-own-a-${suffix}@gympulse.test`,
        password: 'OwnerPassword123',
        planCode: 'multi_branch',
        billingPeriod: 'monthly',
        selectedBranchCount: 2,
      }),
    });
    expect(regA.status).toBe(201);
    const bodyA = (await regA.json()) as {
      data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgAId = bodyA.data.organization.id;
    branchAId = bodyA.data.allowedBranchIds[0]!;
    ownerACookie = cookieFrom(regA);
    ownerACsrf = bodyA.data.csrfToken;

    const regB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V41 Gym B ${suffix}`,
        mainBranchName: 'Main B',
        mainBranchCode: 'MAIN',
        fullName: 'Owner B',
        email: `v41-own-b-${suffix}@gympulse.test`,
        password: 'OwnerPassword123',
        planCode: 'solo_gym',
        billingPeriod: 'monthly',
        selectedBranchCount: 1,
      }),
    });
    expect(regB.status).toBe(201);
    const bodyB = (await regB.json()) as {
      data: { organization: { id: string }; user: { id: string } };
    };
    orgBId = bodyB.data.organization.id;
    ownerBUserId = bodyB.data.user.id;
    ownerBCookie = cookieFrom(regB);
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    for (const id of [orgAId, orgBId].filter(Boolean)) {
      await adminPool.query('DELETE FROM access_decisions WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM member_import_jobs WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM onboarding_progress WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM sms_credit_ledger WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM billing_nudges WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM staff_access_profiles WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM attendance_sessions WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [id]);
      await adminPool.query('DELETE FROM stored_files WHERE organization_id = $1', [id]);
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

  it('CSV member import supports template, dry-run validation/duplicates, error CSV, and idempotent commit', async () => {
    const tpl = await app.request('/api/v1/members/import/template', { headers: { Cookie: ownerACookie } });
    expect(tpl.status).toBe(200);
    expect(await tpl.text()).toContain('full_name,phone_e164');

    const csvText = [
      'full_name,phone_e164,notes,sms_consent',
      'Alice Cruz,+639171000001,Morning,true',
      'Alice Cruz,+639171000001,Duplicate row,true',
      'X,bad-phone,Invalid row,false',
      'Bob Reyes,+639171000002,Evening,false',
    ].join('\n');

    const dry = await app.request('/api/v1/members/import/dry-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ branchId: branchAId, csvText }),
    });
    expect(dry.status).toBe(200);
    const dryJson = (await dry.json()) as {
      data: { jobId: string; validRows: number; duplicateRows: number; errorRows: number };
    };
    importJobId = dryJson.data.jobId;
    expect(dryJson.data.validRows).toBe(2);
    expect(dryJson.data.duplicateRows).toBe(1);
    expect(dryJson.data.errorRows).toBe(1);

    const errCsv = await app.request(`/api/v1/members/import/jobs/${importJobId}/errors?format=csv`, {
      headers: { Cookie: ownerACookie },
    });
    expect(errCsv.status).toBe(200);
    expect(await errCsv.text()).toContain('duplicate_in_file');

    const idemKey = `v41-imp-${suffix}`;
    const c1 = await app.request('/api/v1/members/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf, 'Idempotency-Key': idemKey },
      body: JSON.stringify({ branchId: branchAId, csvText }),
    });
    expect(c1.status).toBe(201);
    expect(((await c1.json()) as { data: { importedRows: number } }).data.importedRows).toBe(2);

    // Replay returns 200 Idempotent-Replay
    const c2 = await app.request('/api/v1/members/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf, 'Idempotency-Key': idemKey },
      body: JSON.stringify({ branchId: branchAId, csvText }),
    });
    expect(c2.status).toBe(200);
    expect(c2.headers.get('Idempotent-Replay')).toBe('true');

    const memList = await app.request('/api/v1/members', { headers: { Cookie: ownerACookie } });
    const members = ((await memList.json()) as { data: Array<{ id: string }> }).data;
    memberAId = members[0]!.id;
  });

  it('onboarding wizard returns live progress & milestones and persists manual step updates', async () => {
    const w = await app.request('/api/v1/onboarding/wizard', { headers: { Cookie: ownerACookie } });
    expect(w.status).toBe(200);
    const wData = (await w.json()) as { data: { totalSteps: number; steps: unknown[]; counts: { membersTotal: number } } };
    expect(wData.data.totalSteps).toBe(6);
    expect(wData.data.counts.membersTotal).toBe(2);

    const upd = await app.request('/api/v1/onboarding/wizard/step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ stepKey: 'gym_profile', completed: true }),
    });
    expect(upd.status).toBe(200);
  });

  it('active-members-explain returns rule-by-rule breakdown', async () => {
    const res = await app.request('/api/v1/subscription/active-members-explain', {
      headers: { Cookie: ownerACookie },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      data: { windowDays: number; evaluations: Array<{ rule: string; isActive: boolean }> };
    };
    expect(data.data.windowDays).toBe(30);
    expect(data.data.evaluations.length).toBe(2);
  });

  it('payment void preserves original record while DELETE remains 403', async () => {
    const pRes = await app.request('/api/v1/finance/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        branchId: branchAId,
        memberId: memberAId,
        purpose: 'walk_in',
        paymentMethod: 'cash',
        amountCentavos: 12_000,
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

    const voided = await app.request(`/api/v1/finance/payments/${paymentAId}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ reason: 'Duplicate front-desk cash entry corrected' }),
    });
    expect(voided.status).toBe(200);
    expect(((await voided.json()) as { data: { status: string } }).data.status).toBe('voided');
  });

  it('self-serve downgrade and period-end cancel preserve data cleanly', async () => {
    const dg = await app.request('/api/v1/subscription/downgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ targetPlanCode: 'solo_gym', targetBranchCount: 1, reason: 'Scaling down' }),
    });
    expect(dg.status).toBe(200);
    expect(((await dg.json()) as { data: { dataPreserved: boolean } }).data.dataPreserved).toBe(true);

    const cancel = await app.request('/api/v1/subscription/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ reason: 'Temporary renovation pause' }),
    });
    expect(cancel.status).toBe(200);
    const cJson = (await cancel.json()) as { data: { cancelAtPeriodEnd: boolean; fallbackStatus: string; dataPreserved: boolean } };
    expect(cJson.data.cancelAtPeriodEnd).toBe(true);
    expect(cJson.data.fallbackStatus).toBe('read_only');
    expect(cJson.data.dataPreserved).toBe(true);
  });

  it('access decision endpoint returns structured allow/deny reasons, idempotency, and org_suspended deny', async () => {
    const idem = `v41-acc-${suffix}`;
    const d1 = await app.request('/api/v1/access/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf, 'Idempotency-Key': idem },
      body: JSON.stringify({ branchId: branchAId, memberId: memberAId }),
    });
    expect(d1.status).toBe(200);
    const b1 = (await d1.json()) as { data: { decision: string; reasonCode: string } };
    expect(b1.data.decision).toBe('deny');
    expect(['expired', 'unpaid_policy', 'frozen', 'wrong_branch']).toContain(b1.data.reasonCode);

    const d2 = await app.request('/api/v1/access/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf, 'Idempotency-Key': idem },
      body: JSON.stringify({ branchId: branchAId, memberId: memberAId }),
    });
    expect(d2.headers.get('Idempotent-Replay')).toBe('true');

    // Unknown credential -> not_found
    const nf = await app.request('/api/v1/access/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ branchId: branchAId, gymId: 'GYM-999999' }),
    });
    expect(((await nf.json()) as { data: { reasonCode: string } }).data.reasonCode).toBe('not_found');
  });

  it('P1 Platform Monitor & Super Admin Suspend/Archive/Restore never delete tenant data', async () => {
    const mon = await app.request('/api/v1/admin/platform-monitor', {
      headers: { Cookie: saCookie },
    });
    expect(mon.status).toBe(200);
    const monJson = (await mon.json()) as { data: { databaseSizeBytes: number; neonMetricsStatus: string } };
    expect(monJson.data.databaseSizeBytes).toBeGreaterThan(0);
    expect(monJson.data.neonMetricsStatus).toBe('not connected');

    const susp = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgAId}/lifecycle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ action: 'suspend', reason: 'Testing suspension lifecycle audit' }),
    });
    expect(susp.status).toBe(200);

    // Suspended org is blocked either by requireAuth (403) or /access/decide (org_suspended)
    const denySusp = await app.request('/api/v1/access/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({ branchId: branchAId, memberId: memberAId }),
    });
    if (denySusp.status === 200) {
      expect(((await denySusp.json()) as { data: { reasonCode: string } }).data.reasonCode).toBe('org_suspended');
    } else {
      expect([401, 403]).toContain(denySusp.status);
    }

    const rest = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgAId}/lifecycle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ action: 'restore', reason: 'Testing restore lifecycle audit' }),
    });
    expect(rest.status).toBe(200);
  });

  it('isolates all 3 new v4.1 FORCE-RLS tables across tenants and fails closed', async () => {
    const newTables = ['onboarding_progress', 'member_import_jobs', 'access_decisions'];
    for (const tbl of newTables) {
      const bRows = await db.withTenantTx({ orgId: orgBId, userId: ownerBUserId }, (tx) =>
        tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${tbl} WHERE organization_id = $1`, [orgAId]),
      );
      expect(Number(bRows.rows[0]?.cnt ?? '0')).toBe(0);
    }
    const crossErr = await app.request(`/api/v1/members/import/jobs/${importJobId}/errors`, {
      headers: { Cookie: ownerBCookie },
    });
    expect(crossErr.status).toBe(404);
  });

  it('Super Admin permanent org delete is blocked by Stage A guard by default, and when explicitly enabled blocks active orgs & premature countdown before deleting suspended org', async () => {
    const pastIso = new Date(Date.now() - 10_000).toISOString();

    // 0. Stage A default-safe guard MUST block permanent org deletion (403)
    const defaultBlocked = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgBId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: pastIso,
        reason: 'Default Stage A guard should reject permanent org delete',
      }),
    });
    expect(defaultBlocked.status).toBe(403);

    await adminPool.query(
      `UPDATE platform_configs SET value_json = jsonb_set(value_json, '{allowPermanentOrgDeletion}', 'true'::jsonb) WHERE config_key = 'governance.deletion_policy'`,
    );
    try {
    // 1. Active org MUST be rejected (409)
    const activeBlock = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgBId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: pastIso,
        reason: 'Attempt to delete active org should fail',
      }),
    });
    expect(activeBlock.status).toBe(409);

    // 2. Suspend Org B
    const suspB = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgBId}/lifecycle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ action: 'suspend', reason: 'Suspending Org B prior to permanent deletion test' }),
    });
    expect(suspB.status).toBe(200);

    // 3. Premature countdown (<5s) rejected (400)
    const tooFast = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgBId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: new Date().toISOString(),
        reason: 'Countdown test should fail immediately',
      }),
    });
    expect(tooFast.status).toBe(400);

    // 4. Valid permanent deletion removes Org B from PostgreSQL & writes immutable platform audit log
    const delRes = await app.request(`/api/v1/admin/platform-monitor/organizations/${orgBId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: pastIso,
        reason: 'Permanent deletion of suspended test org verified',
      }),
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { data: { deleted: boolean; organizationId: string } };
    expect(delJson.data.deleted).toBe(true);

    const checkGone = await adminPool.query('SELECT id FROM organizations WHERE id = $1', [orgBId]);
    expect(checkGone.rowCount).toBe(0);

    const checkAudit = await adminPool.query(
      `SELECT action FROM audit_logs WHERE is_platform_event = true AND action = 'super_admin.org_permanently_deleted' AND entity_id = $1`,
      [orgBId],
    );
    expect(checkAudit.rowCount).toBe(1);
    orgBId = ''; // already deleted
    } finally {
      await adminPool.query(
        `UPDATE platform_configs SET value_json = jsonb_set(value_json, '{allowPermanentOrgDeletion}', 'false'::jsonb) WHERE config_key = 'governance.deletion_policy'`,
      );
    }
  });

  it('Owner permanent member delete is blocked by Stage A guard by default, and when explicitly enabled wipes member & linked records', async () => {
    const pastIso = new Date(Date.now() - 10_000).toISOString();
    // 0. Default Stage A policy MUST block deleting member with payment history (403)
    const defaultBlocked = await app.request(`/api/v1/data-governance/members/${memberAId}/permanent`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: pastIso,
        reason: 'Default Stage A guard should block financial record deletion',
      }),
    });
    expect(defaultBlocked.status).toBe(403);

    await adminPool.query(
      `UPDATE platform_configs SET value_json = jsonb_set(value_json, '{allowFinancialRecordDeletion}', 'true'::jsonb) WHERE config_key = 'governance.deletion_policy'`,
    );
    try {
    // Attach a mock stored_files photo row + attendance session to memberAId
    const photoFileId = crypto.randomUUID();
    await adminPool.query(
      `INSERT INTO stored_files (id, organization_id, branch_id, object_key, entity_type, entity_id, mime_type, size_bytes, sha256_hex)
       VALUES ($1, $2, $3, $4, 'member_photo', $5, 'image/jpeg', 2048, $6)`,
      [photoFileId, orgAId, branchAId, `tenants/${orgAId}/photos/${photoFileId}.jpg`, memberAId, 'a'.repeat(64)],
    );
    await adminPool.query(
      `UPDATE members SET photo_file_id = $1 WHERE id = $2`,
      [photoFileId, memberAId],
    );
    await adminPool.query(
      `INSERT INTO attendance_sessions (organization_id, branch_id, member_id, entry_method, status, check_in_at, idempotency_key)
       VALUES ($1, $2, $3, 'manual_gym_id', 'checked_in', now(), $4)`,
      [orgAId, branchAId, memberAId, `purge-att-${suffix}`],
    );

    const res = await app.request(`/api/v1/data-governance/members/${memberAId}/permanent`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Cookie: ownerACookie, 'X-CSRF-Token': ownerACsrf },
      body: JSON.stringify({
        confirmation: 'DELETE',
        countdownStartedAt: pastIso,
        reason: 'Permanent purge test wiping member and all related records',
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        deleted: boolean;
        paymentsDeleted: number;
        attendanceSessionsDeleted: number;
        filesDeleted: number;
        reclaimedBytes: number;
      };
    };
    expect(json.data.deleted).toBe(true);
    expect(json.data.paymentsDeleted).toBe(1);
    expect(json.data.attendanceSessionsDeleted).toBe(1);
    expect(json.data.filesDeleted).toBe(1);
    expect(json.data.reclaimedBytes).toBe(2048);

    const mGone = await adminPool.query('SELECT id FROM members WHERE id = $1', [memberAId]);
    expect(mGone.rowCount).toBe(0);
    const pGone = await adminPool.query('SELECT id FROM member_payments WHERE member_id = $1', [memberAId]);
    expect(pGone.rowCount).toBe(0);
    const aGone = await adminPool.query('SELECT id FROM attendance_sessions WHERE member_id = $1', [memberAId]);
    expect(aGone.rowCount).toBe(0);
    const fGone = await adminPool.query('SELECT id FROM stored_files WHERE id = $1', [photoFileId]);
    expect(fGone.rowCount).toBe(0);
    } finally {
      await adminPool.query(
        `UPDATE platform_configs SET value_json = jsonb_set(value_json, '{allowFinancialRecordDeletion}', 'false'::jsonb) WHERE config_key = 'governance.deletion_policy'`,
      );
    }
  });
});
