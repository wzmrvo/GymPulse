import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * M7 Unified SaaS Ecosystem Real-PostgreSQL Suite.
 * Verifies:
 * - 5-concept separation: Ownership, Brand Identity, Organization, Branch, Verification
 * - Brand impersonation prevention & strict isolation between franchisees sharing a brand
 * - Multi-branch cross-branch unique visitor deduplication + branch member transfer preserving historical attribution
 * - Public Gym Profile privacy boundary (404 when private, zero PII/finance/evidence when public)
 * - GYMPULSE Verified workflow (pending_review -> info_required -> verified -> revoked)
 * - GYMPULSE Insights CSV export & operational alerts
 */
describe.skipIf(!hasDbEnv)('M7 Unified Ecosystem RLS & Integration Suite', () => {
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
  const saEmail = `m7-sa-${suffix}@gympulse.test`;
  const saPass = 'SuperAdminPass123';
  let saUserId = '';
  let saCookie = '';
  let saCsrf = '';

  let brandId = '';
  const brandName = `Iron Brand ${suffix}`;

  let f1OrgId = '';
  let f1Slug = '';
  let f1Branch1Id = '';
  let f1Branch2Id = '';
  let f1Cookie = '';
  let f1Csrf = '';
  let f1UserId = '';

  let f2OrgId = '';
  let f2Cookie = '';
  let f2Csrf = '';

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    saUserId = crypto.randomUUID();
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'M7 Super Admin', true)`,
      [saUserId, saEmail, await hashPassword(saPass)],
    );
    const saLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: saEmail, password: saPass }),
    });
    expect(saLogin.status).toBe(200);
    saCookie = cookieFrom(saLogin);
    saCsrf = ((await saLogin.json()) as { data: { csrfToken: string } }).data.csrfToken;

    // Create verified established Brand X
    const brRes = await app.request('/api/v1/admin/brands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        name: brandName,
        brandScope: 'national',
        isVerifiedBrand: true,
        status: 'active',
      }),
    });
    expect(brRes.status).toBe(201);
    brandId = ((await brRes.json()) as { data: { id: string } }).data.id;

    // Register Franchisee 1 (locally_owned)
    const r1 = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `m7-f1-${suffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Franchisee One',
        orgName: `M7 Franchise One ${suffix}`,
        mainBranchName: 'F1 Branch 1',
        mainBranchCode: 'F1B1',
      }),
    });
    expect(r1.status).toBe(201);
    f1Cookie = cookieFrom(r1);
    const b1 = (await r1.json()) as {
      data: { user: { id: string }; organization: { id: string; slug: string }; allowedBranchIds: string[]; csrfToken: string };
    };
    f1UserId = b1.data.user.id;
    f1OrgId = b1.data.organization.id;
    f1Slug = b1.data.organization.slug;
    f1Branch1Id = b1.data.allowedBranchIds[0]!;
    f1Csrf = b1.data.csrfToken;

    // Add Branch 2 to Franchisee 1
    const br2Res = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({ name: 'F1 Branch 2', code: 'F1B2' }),
    });
    expect(br2Res.status).toBe(201);
    f1Branch2Id = ((await br2Res.json()) as { data: { id: string } }).data.id;

    // Register independent Franchisee 2
    const r2 = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `m7-f2-${suffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Franchisee Two',
        orgName: `M7 Franchise Two ${suffix}`,
        mainBranchName: 'F2 Main',
        mainBranchCode: 'F2M',
      }),
    });
    expect(r2.status).toBe(201);
    f2Cookie = cookieFrom(r2);
    const b2 = (await r2.json()) as { data: { organization: { id: string }; csrfToken: string } };
    f2OrgId = b2.data.organization.id;
    f2Csrf = b2.data.csrfToken;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    const orgIds = [f1OrgId, f2OrgId].filter(Boolean);
    if (orgIds.length > 0) {
      await adminPool.query('DELETE FROM audit_logs WHERE organization_id = ANY($1::uuid[]) OR actor_user_id = $2', [orgIds, saUserId]);
      await adminPool.query('DELETE FROM verification_applications WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organization_brand_affiliations WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM attendance_sessions WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM members WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = ANY($1::uuid[]) OR user_id = $2', [orgIds, saUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    }
    if (brandId) await adminPool.query('DELETE FROM brands WHERE id = $1', [brandId]);
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`m7-%-${suffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('brand anti-impersonation & strict tenant isolation between franchisees sharing the same brand', async () => {
    // Both Franchisee 1 and Franchisee 2 claim Brand X -> both start pending_review (NOT auto-verified)
    const c1 = await app.request('/api/v1/organization/brand-affiliation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({ brandId, affiliationType: 'franchise', evidenceNote: 'Franchise contract #1' }),
    });
    expect(c1.status).toBe(200);
    const aff1 = ((await c1.json()) as { data: { id: string; status: string } }).data;
    expect(aff1.status).toBe('pending_review');

    const c2 = await app.request('/api/v1/organization/brand-affiliation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f2Cookie, 'X-CSRF-Token': f2Csrf },
      body: JSON.stringify({ brandId, affiliationType: 'franchise', evidenceNote: 'Franchise contract #2' }),
    });
    expect(c2.status).toBe(200);
    const aff2 = ((await c2.json()) as { data: { id: string; status: string } }).data;
    expect(aff2.status).toBe('pending_review');

    // Verify both affiliations under Brand X via Super Admin
    for (const affId of [aff1.id, aff2.id]) {
      const v = await app.request(`/api/v1/admin/brand-affiliations/${affId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
        body: JSON.stringify({ status: 'verified', reason: 'M7 verified independent franchise contract' }),
      });
      expect(v.status).toBe(200);
    }

    // Create private member in Franchisee 1
    const mRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({ fullName: 'Private F1 Member', homeBranchId: f1Branch1Id, phoneE164: '+639178889900' }),
    });
    expect(mRes.status).toBe(201);
    const memberId = ((await mRes.json()) as { data: { id: string } }).data.id;

    // Franchisee 2 shares the SAME verified brand yet MUST NOT see Franchisee 1's member
    const f2List = await app.request('/api/v1/members', { headers: { Cookie: f2Cookie } });
    expect(f2List.status).toBe(200);
    const f2Body = await f2List.text();
    expect(f2Body).not.toContain('Private F1 Member');
    expect(f2Body).not.toContain(memberId);
  });

  it('multi-branch Insights deduplicates unique visitors, exports CSV, and transfers members preserving history', async () => {
    const mList = await app.request('/api/v1/members', { headers: { Cookie: f1Cookie } });
    const memberId = ((await mList.json()) as { data: Array<{ id: string }> }).data[0]!.id;

    // SAME member visits Branch 1 AND Branch 2 -> org-wide = 1 unique visitor, 2 total sessions
    await adminPool.query(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, entry_method, status, sync_status,
         idempotency_key, recorded_by_user_id, check_in_at, check_out_at
       ) VALUES
         ($1, $2, $4, 'manual_gym_id', 'checked_out', 'accepted', $5, $7, now() - interval '3 hours', now() - interval '2 hours'),
         ($1, $3, $4, 'manual_gym_id', 'checked_out', 'accepted', $6, $7, now() - interval '1 hour', now() - interval '20 minutes')`,
      [f1OrgId, f1Branch1Id, f1Branch2Id, memberId, `m7-a1-${suffix}`, `m7-a2-${suffix}`, f1UserId],
    );

    const anRes = await app.request('/api/v1/analytics/overview?period=monthly', {
      headers: { Cookie: f1Cookie },
    });
    expect(anRes.status).toBe(200);
    const an = (
      (await anRes.json()) as {
        data: { attendance: { uniqueVisitors: number; totalSessions: number }; alerts: Array<{ id: string }> };
      }
    ).data;
    expect(an.attendance.uniqueVisitors).toBe(1);
    expect(an.attendance.totalSessions).toBe(2);
    expect(Array.isArray(an.alerts)).toBe(true);

    // CSV export
    const csvRes = await app.request('/api/v1/analytics/export?period=monthly', {
      headers: { Cookie: f1Cookie },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain('Unique Visitors');
    expect(csvText).toContain('F1 Branch 1');

    // Transfer member home branch Branch 1 -> Branch 2
    const trRes = await app.request(`/api/v1/branches/${f1Branch1Id}/transfer-members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({
        targetBranchId: f1Branch2Id,
        reason: 'M7 test transferring member home branch safely',
      }),
    });
    expect(trRes.status).toBe(200);
    expect(((await trRes.json()) as { data: { transferredCount: number } }).data.transferredCount).toBe(1);

    // Verify historical attendance session retains originating Branch 1 branch_id!
    const histRes = await adminPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 AND branch_id = $2`,
      [f1OrgId, f1Branch1Id],
    );
    expect(Number(histRes.rows[0]?.cnt ?? '0')).toBe(1);
  });

  it('public gym profile privacy boundary & GYMPULSE Verified workflow', async () => {
    // Private by default -> 404
    const privRes = await app.request(`/api/v1/public/gyms/${f1Slug}`);
    expect(privRes.status).toBe(404);

    // Enable public profile
    const enRes = await app.request('/api/v1/organization/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({
        ownershipType: 'locally_owned',
        publicProfileEnabled: true,
        profile: {
          category: 'Strength Gym',
          description: 'Independent franchisee gym serving local lifters.',
          operatingHours: 'Mon-Sun 6am-10pm',
          showPublicPlans: true,
        },
      }),
    });
    expect(enRes.status).toBe(200);

    // Public directory lists it with zero private PII
    const dirRes = await app.request(`/api/v1/public/gyms?q=${encodeURIComponent(suffix)}`);
    expect(dirRes.status).toBe(200);
    const dirText = await dirRes.text();
    expect(dirText).toContain(f1Slug);
    expect(dirText).not.toContain('Private F1 Member');
    expect(dirText).not.toContain('+639178889900');

    // Submit verification application -> info_required -> verified -> revoked
    const subRes = await app.request('/api/v1/verification/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: f1Cookie, 'X-CSRF-Token': f1Csrf },
      body: JSON.stringify({
        claimedOwnershipType: 'locally_owned',
        claimedBrandId: brandId,
        claimedAffiliationType: 'franchise',
        requestedBadgeType: 'verified_franchise_location',
        businessLegalName: 'F1 Fitness OPC',
        businessAddress: '123 Test St, Manila',
        evidenceSummary: 'SEC registration & executed franchise agreement attached for review',
      }),
    });
    expect(subRes.status).toBe(201);
    const appId = ((await subRes.json()) as { data: { id: string } }).data.id;

    // Franchisee 2 cannot see Franchisee 1's verification application (RLS!)
    const f2Ver = await app.request('/api/v1/verification/status', { headers: { Cookie: f2Cookie } });
    expect(f2Ver.status).toBe(200);
    expect(await f2Ver.text()).not.toContain('F1 Fitness OPC');

    // Super Admin requests info -> approves -> checks public badge & disclaimer -> revokes
    const infoRes = await app.request(`/api/v1/admin/verifications/${appId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ status: 'info_required', reason: 'Please clarify business permit expiration date' }),
    });
    expect(infoRes.status).toBe(200);

    const approveRes = await app.request(`/api/v1/admin/verifications/${appId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({
        status: 'verified',
        badgeType: 'verified_franchise_location',
        reason: 'Verified business permit and authorized franchise agreement',
      }),
    });
    expect(approveRes.status).toBe(200);

    const pubAfter = await app.request(`/api/v1/public/gyms/${f1Slug}`);
    expect(pubAfter.status).toBe(200);
    const pubJson = (
      (await pubAfter.json()) as {
        data: { verificationStatus: string; verificationBadgeType: string; verificationDisclaimer: string | null };
      }
    ).data;
    expect(pubJson.verificationStatus).toBe('verified');
    expect(pubJson.verificationBadgeType).toBe('verified_franchise_location');
    expect(pubJson.verificationDisclaimer).toContain('does not imply GYMPULSE ownership');

    // Revoke clears badge
    const revRes = await app.request(`/api/v1/admin/verifications/${appId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ status: 'revoked', reason: 'Franchise agreement expired during M7 verification check' }),
    });
    expect(revRes.status).toBe(200);

    const pubRevoked = await app.request(`/api/v1/public/gyms/${f1Slug}`);
    const revJson = ((await pubRevoked.json()) as { data: { verificationStatus: string; verificationBadgeType: string | null } }).data;
    expect(revJson.verificationStatus).toBe('revoked');
    expect(revJson.verificationBadgeType).toBeNull();
  });
});
