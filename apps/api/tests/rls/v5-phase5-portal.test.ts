import 'dotenv/config';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { assertSafeDatabaseTarget } from '../../src/db/prod-guard.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);
assertSafeDatabaseTarget(process.env.DATABASE_URL, { label: 'v5-phase5-portal.test.ts' });

describe.skipIf(!hasDbEnv)('v5 Phase 5 — Separate-Realm Member Portal & FORCE RLS (dev-v5)', () => {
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
  let orgSoloId = '';
  let orgSoloSlug = '';
  let branchSoloId = '';
  let ownerSoloCookie = '';
  let ownerSoloCsrf = '';
  let ownerSoloUserId = '';
  let memberAId = '';
  let memberAGymId = '';
  let memberBId = '';
  let memberBGymId = '';
  let paymentAId = '';
  let paymentBId = '';

  let orgMultiId = '';
  let orgMultiSlug = '';
  let branchMultiId = '';
  let ownerMultiCookie = '';
  let ownerMultiCsrf = '';
  let ownerMultiUserId = '';
  let memberM1Id = '';
  let memberM1GymId = '';
  let memberM2Id = '';
  let paymentM1Id = '';
  let paymentM2Id = '';

  beforeAll(async () => {
    const regSolo = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Portal Solo ${suffix}`,
        mainBranchName: 'Solo Main',
        mainBranchCode: 'SM',
        fullName: 'Solo Owner',
        email: `v5-p5-solo-${suffix}@test.local`,
        password: 'Password1234',
        timezone: 'Asia/Manila',
        currencyCode: 'PHP',
      }),
    });
    expect(regSolo.status).toBe(201);
    ownerSoloCookie = (regSolo.headers.get('set-cookie') || '').split(';')[0]!;
    const sj = (await regSolo.json()) as any;
    orgSoloId = sj.data.organization.id;
    orgSoloSlug = sj.data.organization.slug;
    branchSoloId = sj.data.allowedBranchIds[0];
    ownerSoloCsrf = sj.data.csrfToken;
    ownerSoloUserId = sj.data.user.id;

    const soloPlan = await adminPool.query<{ id: string }>(`SELECT id FROM subscription_plans WHERE code = 'solo_gym' LIMIT 1`);
    await adminPool.query(`UPDATE organization_subscriptions SET plan_id = $2, status = 'active' WHERE organization_id = $1`, [
      orgSoloId,
      soloPlan.rows[0]!.id,
    ]);

    const regMulti = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgName: `V5 Portal Multi ${suffix}`,
        mainBranchName: 'Multi Main',
        mainBranchCode: 'MM',
        fullName: 'Multi Owner',
        email: `v5-p5-multi-${suffix}@test.local`,
        password: 'Password1234',
        timezone: 'Asia/Manila',
        currencyCode: 'PHP',
      }),
    });
    expect(regMulti.status).toBe(201);
    ownerMultiCookie = (regMulti.headers.get('set-cookie') || '').split(';')[0]!;
    const mj = (await regMulti.json()) as any;
    orgMultiId = mj.data.organization.id;
    orgMultiSlug = mj.data.organization.slug;
    branchMultiId = mj.data.allowedBranchIds[0];
    ownerMultiCsrf = mj.data.csrfToken;
    ownerMultiUserId = mj.data.user.id;

    const multiPlan = await adminPool.query<{ id: string }>(`SELECT id FROM subscription_plans WHERE code = 'multi_branch' LIMIT 1`);
    await adminPool.query(`UPDATE organization_subscriptions SET plan_id = $2, status = 'active' WHERE organization_id = $1`, [
      orgMultiId,
      multiPlan.rows[0]!.id,
    ]);

    const mkMember = async (cookie: string, csrf: string, branchId: string, fullName: string, notes: string) => {
      const r = await app.request('/api/v1/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf },
        body: JSON.stringify({ fullName, homeBranchId: branchId, phoneE164: '+639179990001', notes }),
      });
      expect(r.status).toBe(201);
      const j = (await r.json()) as any;
      return { id: (j.data?.member?.id ?? j.data?.id) as string, gymId: (j.data?.member?.gymId ?? j.data?.gymId) as string };
    };

    const a = await mkMember(ownerSoloCookie, ownerSoloCsrf, branchSoloId, 'Member A', 'SECRET_STAFF_NOTE_A');
    memberAId = a.id;
    memberAGymId = a.gymId;
    const b = await mkMember(ownerSoloCookie, ownerSoloCsrf, branchSoloId, 'Member B', 'SECRET_STAFF_NOTE_B');
    memberBId = b.id;
    memberBGymId = b.gymId;

    const m1 = await mkMember(ownerMultiCookie, ownerMultiCsrf, branchMultiId, 'Multi M1', 'STAFF_NOTE_M1');
    memberM1Id = m1.id;
    memberM1GymId = m1.gymId;
    const m2 = await mkMember(ownerMultiCookie, ownerMultiCsrf, branchMultiId, 'Multi M2', 'STAFF_NOTE_M2');
    memberM2Id = m2.id;

    // Seed payments (1 per member)
    const mkPay = async (orgId: string, branchId: string, memberId: string, actorId: string, amt: number, receipt: string) => {
      const r = await adminPool.query<{ id: string }>(
        `INSERT INTO member_payments (
           organization_id, branch_id, member_id, purpose, payment_method,
           amount_centavos, currency_code, status, receipt_number, idempotency_key, recorded_by_user_id, confirmed_by_user_id, paid_at
         ) VALUES ($1, $2, $3, 'membership', 'cash', $4, 'PHP', 'confirmed', $5, $6, $7, $7, now()) RETURNING id`,
        [orgId, branchId, memberId, amt, receipt, `p5-pay-${crypto.randomUUID()}`, actorId],
      );
      return r.rows[0]!.id;
    };
    paymentAId = await mkPay(orgSoloId, branchSoloId, memberAId, ownerSoloUserId, 129000, `PR-A-${suffix}`);
    paymentBId = await mkPay(orgSoloId, branchSoloId, memberBId, ownerSoloUserId, 99900, `PR-B-${suffix}`);
    paymentM1Id = await mkPay(orgMultiId, branchMultiId, memberM1Id, ownerMultiUserId, 249000, `PR-M1-${suffix}`);
    paymentM2Id = await mkPay(orgMultiId, branchMultiId, memberM2Id, ownerMultiUserId, 150000, `PR-M2-${suffix}`);
  });

  afterAll(async () => {
    const ids = [orgSoloId, orgMultiId].filter(Boolean);
    for (const id of ids) {
      await adminPool.query('DELETE FROM member_portal_sessions WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM member_portal_codes WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [id]).catch(() => undefined);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [id]).catch(() => undefined);
    }
    const uids = [ownerSoloUserId, ownerMultiUserId].filter(Boolean);
    if (uids.length > 0) {
      await adminPool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [uids]).catch(() => undefined);
    }
    await appPool.end();
    await adminPool.end();
  });

  it('issues hashed single-use code (audit-logged), blocks cross-realm tokens, and isolates member data on Solo Gym', async () => {
    // 1. Staff issues portal code for Member A
    const issueRes = await app.request(`/api/v1/members/${memberAId}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerSoloCookie, 'X-CSRF-Token': ownerSoloCsrf },
      body: JSON.stringify({}),
    });
    expect(issueRes.status).toBe(201);
    const issueJson = (await issueRes.json()) as any;
    const rawCode = issueJson.data.code as string;

    // Verify plaintext code is NOT stored in DB
    const dbCode = await adminPool.query<{ code_hash: string }>(
      `SELECT code_hash FROM member_portal_codes WHERE organization_id = $1 AND member_id = $2 ORDER BY created_at DESC LIMIT 1`,
      [orgSoloId, memberAId],
    );
    expect(dbCode.rows[0]?.code_hash).not.toContain(rawCode.replace('-', ''));

    // Verify audit log written
    const audit = await adminPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM audit_logs WHERE organization_id = $1 AND action = 'member_portal.code_issued' AND entity_id = $2`,
      [orgSoloId, memberAId],
    );
    expect(Number(audit.rows[0]?.cnt)).toBe(1);

    // 2. Staff token MUST NOT work on portal API
    const staffOnPortal = await app.request('/api/v1/portal/me', { headers: { Cookie: ownerSoloCookie } });
    expect(staffOnPortal.status).toBe(401);

    // 3. Exchange code -> portal session
    const ex1 = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberAGymId, code: rawCode }),
    });
    expect(ex1.status).toBe(200);
    const ex1Json = (await ex1.json()) as any;
    const portalToken = ex1Json.data.portalToken as string;
    const portalCookie = (ex1.headers.get('set-cookie') || '').split(';')[0]!;

    // 4. Single-use: second exchange with same code MUST fail
    const ex2 = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberAGymId, code: rawCode }),
    });
    expect(ex2.status).toBe(401);

    // 5. Portal token MUST NOT work on staff API
    const portalOnStaff = await app.request('/api/v1/members', {
      headers: { Cookie: portalCookie, Authorization: `Bearer ${portalToken}` },
    });
    expect(portalOnStaff.status).toBe(401);

    // 6. Basic view works on Solo Gym & NEVER leaks staff notes, raw phone, or Member B
    const meRes = await app.request('/api/v1/portal/me', { headers: { Authorization: `Bearer ${portalToken}` } });
    expect(meRes.status).toBe(200);
    const meText = await meRes.text();
    expect(meText).toContain('Member A');
    expect(meText).not.toContain('SECRET_STAFF_NOTE');
    expect(meText).not.toContain('639179990001');
    expect(meText).not.toContain('Member B');

    const payRes = await app.request('/api/v1/portal/payments', { headers: { Authorization: `Bearer ${portalToken}` } });
    expect(payRes.status).toBe(200);
    const payJson = (await payRes.json()) as any;
    expect(payJson.data).toHaveLength(1);
    expect(payJson.data[0].id).toBe(paymentAId);
    expect(payJson.data.some((p: any) => p.id === paymentBId)).toBe(false);

    // 7. Solo Gym extras gated -> 403
    expect(
      (await app.request('/api/v1/portal/branches', { headers: { Authorization: `Bearer ${portalToken}` } })).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/v1/portal/payments/${paymentAId}/receipt`, {
          headers: { Authorization: `Bearer ${portalToken}` },
        })
      ).status,
    ).toBe(403);

    // 8. Revoked session fails immediately
    const revRes = await app.request(`/api/v1/members/${memberAId}/portal-sessions/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerSoloCookie, 'X-CSRF-Token': ownerSoloCsrf },
      body: JSON.stringify({}),
    });
    expect(revRes.status).toBe(200);
    const afterRev = await app.request('/api/v1/portal/me', { headers: { Authorization: `Bearer ${portalToken}` } });
    expect(afterRev.status).toBe(401);
  });

  it('rejects expired codes and locks out after 5 wrong brute-force attempts', async () => {
    // Issue code for Member B, force expire
    const expIssue = await app.request(`/api/v1/members/${memberBId}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerSoloCookie, 'X-CSRF-Token': ownerSoloCsrf },
      body: JSON.stringify({}),
    });
    const expCode = ((await expIssue.json()) as any).data.code as string;
    await adminPool.query(
      `UPDATE member_portal_codes SET expires_at = now() - interval '1 minute' WHERE organization_id = $1 AND member_id = $2`,
      [orgSoloId, memberBId],
    );
    const expRes = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: expCode }),
    });
    expect(expRes.status).toBe(401);

    // Issue fresh code for Member B, submit 5 wrong codes -> lockout even for real code
    const freshIssue = await app.request(`/api/v1/members/${memberBId}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerSoloCookie, 'X-CSRF-Token': ownerSoloCsrf },
      body: JSON.stringify({}),
    });
    const freshCode = ((await freshIssue.json()) as any).data.code as string;
    for (let i = 0; i < 4; i++) {
      const bad = await app.request('/api/v1/portal/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: 'WRONG-0000' }),
      });
      expect(bad.status).toBe(401);
    }
    const fifth = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: 'WRONG-0000' }),
    });
    expect(fifth.status).toBe(429);

    const afterLock = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: freshCode }),
    });
    expect(afterLock.status).toBe(429);

    // Issuing a brand-new code MUST NOT bypass per-member lockout within 15 min
    const reissue = await app.request(`/api/v1/members/${memberBId}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerSoloCookie, 'X-CSRF-Token': ownerSoloCsrf },
      body: JSON.stringify({}),
    });
    const reissuedCode = ((await reissue.json()) as any).data.code as string;
    const afterReissue = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
      body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: reissuedCode }),
    });
    expect(afterReissue.status).toBe(429);

    // Dedicated per-IP rate limit (10/min/IP) returns 429 RATE_LIMITED on burst
    const burstIp = '203.0.113.99';
    let hitRateLimit = false;
    for (let i = 0; i < 12; i++) {
      const r = await app.request('/api/v1/portal/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': burstIp },
        body: JSON.stringify({ gymSlug: orgSoloSlug, gymId: memberBGymId, code: 'RATE-0000' }),
      });
      if (r.status === 429) {
        const j = (await r.json()) as any;
        if (j?.error?.code === 'RATE_LIMITED') hitRateLimit = true;
      }
    }
    expect(hitRateLimit).toBe(true);
  });

  it('Fix-pack /ready returns minimal status only and portal_lookup_* functions are hardened', async () => {
    const readyRes = await app.request('/api/v1/ready');
    expect(readyRes.status).toBe(200);
    const readyJson = (await readyRes.json()) as Record<string, unknown>;
    expect(readyJson).toEqual({ status: 'ready' });
    expect(Object.keys(readyJson)).toEqual(['status']);

    // Verify SECURITY DEFINER + pinned search_path + PUBLIC execute revoked
    const fnRes = await adminPool.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      public_can_exec: boolean;
    }>(
      `SELECT p.proname, p.prosecdef, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_exec
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN ('portal_lookup_member_for_code', 'portal_lookup_session')
        ORDER BY p.proname`,
    );
    expect(fnRes.rows).toHaveLength(2);
    for (const row of fnRes.rows) {
      expect(row.prosecdef).toBe(true);
      expect(row.proconfig?.some((cfg) => cfg.startsWith('search_path='))).toBe(true);
      expect(row.public_can_exec).toBe(false);
    }
  });

  it('enables Multi-Branch extras (own receipt 200, other member receipt 404, cross-org 0 rows under FORCE RLS)', async () => {
    const issueM1 = await app.request(`/api/v1/members/${memberM1Id}/portal-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerMultiCookie, 'X-CSRF-Token': ownerMultiCsrf },
      body: JSON.stringify({}),
    });
    const codeM1 = ((await issueM1.json()) as any).data.code as string;
    const exM1 = await app.request('/api/v1/portal/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymSlug: orgMultiSlug, gymId: memberM1GymId, code: codeM1 }),
    });
    expect(exM1.status).toBe(200);
    const tokenM1 = ((await exM1.json()) as any).data.portalToken as string;

    // Own receipt succeeds
    const ownRc = await app.request(`/api/v1/portal/payments/${paymentM1Id}/receipt`, {
      headers: { Authorization: `Bearer ${tokenM1}` },
    });
    expect(ownRc.status).toBe(200);
    expect((await app.request('/api/v1/portal/branches', { headers: { Authorization: `Bearer ${tokenM1}` } })).status).toBe(200);

    // Member M2's receipt (same org) and Org Solo's payment (other org) -> 404
    expect(
      (await app.request(`/api/v1/portal/payments/${paymentM2Id}/receipt`, { headers: { Authorization: `Bearer ${tokenM1}` } })).status,
    ).toBe(404);
    expect(
      (await app.request(`/api/v1/portal/payments/${paymentAId}/receipt`, { headers: { Authorization: `Bearer ${tokenM1}` } })).status,
    ).toBe(404);

    // Cross-tenant FORCE RLS check
    const leak = await db.withTenantTx({ orgId: orgMultiId, userId: ownerMultiUserId }, async (tx) => {
      const c = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM member_portal_codes WHERE organization_id = $1`, [orgSoloId]);
      const s = await tx.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM member_portal_sessions WHERE organization_id = $1`, [orgSoloId]);
      return { codes: Number(c.rows[0]?.cnt), sessions: Number(s.rows[0]?.cnt) };
    });
    expect(leak).toEqual({ codes: 0, sessions: 0 });
  });
});
