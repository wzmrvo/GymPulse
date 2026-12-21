import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

describe.skipIf(!hasDbEnv)('M4 GymRank, Member Profile & Kiosk Self-Check-In Suite', () => {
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
  let orgCookie = '';
  let orgCsrf = '';
  let orgId = '';
  let branchId = '';
  let kioskToken = '';
  let monthlyPlanId = '';
  let createdMemberId = '';
  let createdMemberGymId = '';

  let saCookie = '';
  let saCsrf = '';
  let saUserId = '';

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    const roleCheck = await appPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(roleCheck.rows[0]?.rolsuper).toBe(false);
    expect(roleCheck.rows[0]?.rolbypassrls).toBe(false);

    saUserId = crypto.randomUUID();
    const saEmail = `sa-m4-${runSuffix}@gympulse.test`;
    const saHash = await hashPassword('SuperAdminPass123');
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'M4 Super Admin', true)`,
      [saUserId, saEmail, saHash],
    );

    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: 'SuperAdminPass123' }),
    });
    expect(saLogin.status).toBe(200);
    saCookie = cookieFrom(saLogin);
    saCsrf = ((await saLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    const reg = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `owner-m4-${runSuffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'M4 Owner',
        orgName: `RankGym ${runSuffix}`,
        mainBranchName: 'Rank Main',
        mainBranchCode: 'RANK1',
      }),
    });
    expect(reg.status).toBe(201);
    orgCookie = cookieFrom(reg);
    const body = (await reg.json()) as {
      data: { organization: { id: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    orgId = body.data.organization.id;
    branchId = body.data.allowedBranchIds[0]!;
    orgCsrf = body.data.csrfToken;

    const brRes = await app.request('/api/v1/branches', { headers: { Cookie: orgCookie } });
    expect(brRes.status).toBe(200);
    const branches = ((await brRes.json()) as { data: Array<{ id: string; kioskToken: string }> }).data;
    kioskToken = branches.find((b) => b.id === branchId)!.kioskToken;
    expect(kioskToken.length).toBeGreaterThanOrEqual(16);

    const planRes = await app.request('/api/v1/plans', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgCookie,
        'X-CSRF-Token': orgCsrf,
      },
      body: JSON.stringify({
        name: 'Monthly Unlimited',
        durationType: 'monthly',
        priceCentavos: 150000,
        currencyCode: 'PHP',
        graceDays: 2,
        branchAccessScope: 'all',
        freezeAllowed: true,
      }),
    });
    expect(planRes.status).toBe(201);
    monthlyPlanId = ((await planRes.json()) as { data: { id: string } }).data.id;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    if (orgId) {
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM attendance_sessions WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM member_membership_branches WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM member_memberships WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM members WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM membership_plan_branches WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM membership_plans WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = $1 OR user_id = $2', [orgId, saUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = $1', [orgId]);
      await adminPool.query('DELETE FROM organizations WHERE id = $1', [orgId]);
    }
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`%-${runSuffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('Public kiosk QR flow interconnects with owner Members, Attendance & Pending Payments', async () => {
    // Invalid kiosk token returns 404
    const badRes = await app.request('/api/v1/kiosk/0000000000000000deadbeefdeadbeef');
    expect(badRes.status).toBe(404);

    // Public branch info exposes active Monthly Unlimited plan
    const infoRes = await app.request(`/api/v1/kiosk/${kioskToken}`);
    expect(infoRes.status).toBe(200);
    const info = ((await infoRes.json()) as { data: { plans: Array<{ id: string; name: string }> } }).data;
    expect(info.plans.some((p) => p.id === monthlyPlanId)).toBe(true);

    // New walk-in checks in selecting Monthly Unlimited plan
    const ciRes = await app.request(`/api/v1/kiosk/${kioskToken}/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'new_walk_in',
        fullName: 'Kiosk Test Member',
        phoneE164: '+639171234567',
        selectionType: 'plan',
        planId: monthlyPlanId,
        paymentMethod: 'gcash',
      }),
    });
    expect(ciRes.status).toBe(201);
    const ci = (
      (await ciRes.json()) as {
        data: { gymId: string; firstName: string; paymentPending: boolean; paymentDueCentavos: number };
      }
    ).data;
    expect(ci.firstName).toBe('Kiosk');
    expect(ci.paymentPending).toBe(true);
    expect(ci.paymentDueCentavos).toBe(150000);
    createdMemberGymId = ci.gymId;

    // Owner immediately sees member, active attendance session, and pending payment
    const memList = await app.request('/api/v1/members', { headers: { Cookie: orgCookie } });
    expect(memList.status).toBe(200);
    const members = ((await memList.json()) as { data: Array<{ id: string; gymId: string; fullName: string }> }).data;
    const found = members.find((m) => m.gymId === createdMemberGymId);
    expect(found?.fullName).toBe('Kiosk Test Member');
    createdMemberId = found!.id;

    const attList = await app.request('/api/v1/attendance', { headers: { Cookie: orgCookie } });
    expect(attList.status).toBe(200);
    const sessions = ((await attList.json()) as { data: Array<{ memberGymId: string; status: string }> }).data;
    expect(sessions.some((s) => s.memberGymId === createdMemberGymId && s.status === 'checked_in')).toBe(true);

    const payList = await app.request('/api/v1/finance/payments', { headers: { Cookie: orgCookie } });
    expect(payList.status).toBe(200);
    const payments = ((await payList.json()) as { data: Array<{ memberId: string; status: string; amountCentavos: number }> }).data;
    expect(payments.some((p) => p.memberId === createdMemberId && p.status === 'pending' && p.amountCentavos === 150000)).toBe(true);

    // Self-service check-out completes session
    const coRes = await app.request(`/api/v1/kiosk/${kioskToken}/check-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId: createdMemberGymId }),
    });
    expect(coRes.status).toBe(200);
    const co = ((await coRes.json()) as { data: { gymId: string; durationMinutes: number } }).data;
    expect(co.gymId).toBe(createdMemberGymId);
    expect(co.durationMinutes).toBeGreaterThanOrEqual(0);
  });

  it('Member profile returns full record and name change keeps immutable gymId with audit history', async () => {
    const updRes = await app.request(`/api/v1/members/${createdMemberId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgCookie,
        'X-CSRF-Token': orgCsrf,
      },
      body: JSON.stringify({
        fullName: 'Maria Updated Name',
        changeReason: 'Member requested spelling correction at front desk',
      }),
    });
    expect(updRes.status).toBe(200);
    const updated = ((await updRes.json()) as { data: { fullName: string; gymId: string } }).data;
    expect(updated.fullName).toBe('Maria Updated Name');
    expect(updated.gymId).toBe(createdMemberGymId);

    const profRes = await app.request(`/api/v1/members/${createdMemberId}/profile`, {
      headers: { Cookie: orgCookie },
    });
    expect(profRes.status).toBe(200);
    const profile = (
      (await profRes.json()) as {
        data: {
          member: { fullName: string; gymId: string };
          memberships: Array<{ planName: string }>;
          recentAttendance: Array<{ status: string }>;
          recentPayments: Array<{ status: string }>;
          changeHistory: Array<{ action: string; reason: string | null }>;
        };
      }
    ).data;
    expect(profile.member.fullName).toBe('Maria Updated Name');
    expect(profile.memberships.length).toBeGreaterThanOrEqual(1);
    expect(profile.recentAttendance.length).toBeGreaterThanOrEqual(1);
    expect(profile.recentPayments.length).toBeGreaterThanOrEqual(1);
    expect(
      profile.changeHistory.some(
        (h) =>
          h.action === 'member.updated' &&
          h.reason === 'Member requested spelling correction at front desk',
      ),
    ).toBe(true);
  });

  it('GymRank reflects custom branding, excludes test sessions, exposes zero PII, and supports Super Admin verify/disqualify', async () => {
    // Save custom GymRank branding
    const brandRes = await app.request('/api/v1/organization', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: orgCookie,
        'X-CSRF-Token': orgCsrf,
      },
      body: JSON.stringify({
        gymrankOptIn: true,
        branding: {
          tagline: 'Strongest crew in town',
          city: 'Makati',
          accentColor: '#FF5A4E',
          amenities: ['Free Weights', 'Squat Racks'],
        },
      }),
    });
    expect(brandRes.status).toBe(200);

    // Insert a test attendance session directly — MUST be excluded from GymRank counts
    await adminPool.query(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, entry_method, status, is_test_record,
         check_in_at, server_received_at, is_offline, idempotency_key, sync_status
       ) VALUES ($1, $2, $3, 'manual_gym_id', 'checked_out', true, now(), now(), false, $4, 'accepted')`,
      [orgId, branchId, createdMemberId, `test_excl_${runSuffix}`],
    );

    const lbRes = await app.request('/api/v1/gymrank/leaderboard?period=monthly&category=visits', {
      headers: { Cookie: orgCookie },
    });
    expect(lbRes.status).toBe(200);
    const lbText = await lbRes.text();
    // Privacy check: zero member names or phones leaked in leaderboard response
    expect(lbText).not.toContain('Maria Updated Name');
    expect(lbText).not.toContain('+639171234567');
    const lb = (JSON.parse(lbText) as {
      data: {
        entries: Array<{
          organizationId: string;
          branding: { city?: string; tagline?: string };
          validVisits: number;
          uniqueVisitors: number;
          verified: boolean;
        }>;
      };
    }).data;
    const myEntry = lb.entries.find((e) => e.organizationId === orgId);
    expect(myEntry).toBeTruthy();
    expect(myEntry!.branding.city).toBe('Makati');
    expect(myEntry!.validVisits).toBe(1); // test session excluded!
    expect(myEntry!.uniqueVisitors).toBe(1);
    expect(myEntry!.verified).toBe(false);

    // Super Admin verifies org -> reflected on GymRank
    const verifyRes = await app.request(`/api/v1/admin/organizations/${orgId}/gymrank`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: saCookie,
        'X-CSRF-Token': saCsrf,
      },
      body: JSON.stringify({
        gymrankVerified: true,
        reason: 'Verified business registration for GymRank pilot',
      }),
    });
    expect(verifyRes.status).toBe(200);

    const lbVerified = await app.request('/api/v1/gymrank/leaderboard?period=monthly&category=visits', {
      headers: { Cookie: orgCookie },
    });
    const myVerified = (
      (await lbVerified.json()) as {
        data: { entries: Array<{ organizationId: string; verified: boolean }> };
      }
    ).data.entries.find((e) => e.organizationId === orgId);
    expect(myVerified?.verified).toBe(true);

    // Super Admin disqualifies org -> removed from leaderboard
    const dqRes = await app.request(`/api/v1/admin/organizations/${orgId}/gymrank`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: saCookie,
        'X-CSRF-Token': saCsrf,
      },
      body: JSON.stringify({
        gymrankDisqualified: true,
        reason: 'Temporary test disqualification verification check',
      }),
    });
    expect(dqRes.status).toBe(200);

    const lbDq = await app.request('/api/v1/gymrank/leaderboard?period=monthly&category=visits', {
      headers: { Cookie: orgCookie },
    });
    const myDq = (
      (await lbDq.json()) as {
        data: { entries: Array<{ organizationId: string }> };
      }
    ).data.entries.find((e) => e.organizationId === orgId);
    expect(myDq).toBeUndefined();
  });
});
