import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPool, DatabaseClient } from '../../src/db/client.js';
import { hashPassword } from '../../src/lib/password.js';

const hasDbEnv = Boolean(process.env.DATABASE_URL && process.env.DATABASE_APP_URL);

/**
 * M5 Real-PostgreSQL RLS & Enterprise Platform Suite.
 * Covers:
 * - Organization relationships & revocable scoped parent-child reporting (zero PII)
 * - Centralized analytics accuracy (unique visitors vs sessions, finance, packages)
 * - Configurable GymRank scoring rules (live enforcement of minValidVisits)
 * - Subscription plan quota enforcement (403 QUOTA_EXCEEDED) & expired data preservation
 * - Retention-safe controlled deletion workflow (protected_ledger_blocked vs safe_temp_files)
 * - Learning Center CMS publishing & Support ticket tenant RLS isolation
 */
describe.skipIf(!hasDbEnv)('M5 Enterprise Platform RLS & Integration Suite', () => {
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

  let orgBCookie = '';
  let orgBCsrf = '';
  let orgBId = '';
  let orgBSlug = '';
  let orgBMainBranchId = '';

  let superAdminCookie = '';
  let superAdminCsrf = '';
  let superAdminUserId = '';

  let relationshipId = '';
  let ticketAId = '';
  let guideSlug = `m5-test-guide-${runSuffix}`;
  let deletionIds: string[] = [];
  let prevGymRankConfig: {
    weights_json: unknown;
    min_valid_visits: number;
    min_active_members: number;
    tie_breaker_order_json: unknown;
    require_verified_only: boolean;
    is_proposed_default: boolean;
  } | null = null;

  function cookieFrom(res: Response): string {
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    const cfgRes = await adminPool.query<{
      weights_json: unknown;
      min_valid_visits: number;
      min_active_members: number;
      tie_breaker_order_json: unknown;
      require_verified_only: boolean;
      is_proposed_default: boolean;
    }>(
      `SELECT weights_json, min_valid_visits, min_active_members, tie_breaker_order_json,
              require_verified_only, is_proposed_default
         FROM gymrank_configs WHERE config_key = 'default' LIMIT 1`,
    );
    prevGymRankConfig = cfgRes.rows[0] ?? null;

    // Seed Super Admin
    superAdminUserId = crypto.randomUUID();
    const saEmail = `m5-sa-${runSuffix}@gympulse.test`;
    const saHash = await hashPassword('SuperAdminPass123');
    await adminPool.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_platform_admin)
       VALUES ($1, $2, $3, 'M5 Super Admin', true)`,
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

    // Register Org A (Parent candidate)
    const resA = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `m5-a-${runSuffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner A',
        orgName: `M5 Gym A ${runSuffix}`,
        mainBranchName: 'Alpha Main',
        mainBranchCode: 'ALPH',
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

    // Register Org B (Child candidate)
    const resB = await app.request('/api/v1/auth/register-gym', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `m5-b-${runSuffix}@gympulse.test`,
        password: 'Password123',
        fullName: 'Owner B',
        orgName: `M5 Gym B ${runSuffix}`,
        mainBranchName: 'Beta Main',
        mainBranchCode: 'BETA',
      }),
    });
    expect(resB.status).toBe(201);
    orgBCookie = cookieFrom(resB);
    const bodyB = (await resB.json()) as {
      data: {
        organization: { id: string; slug: string };
        allowedBranchIds: string[];
        csrfToken: string;
      };
    };
    orgBId = bodyB.data.organization.id;
    orgBSlug = bodyB.data.organization.slug;
    orgBMainBranchId = bodyB.data.allowedBranchIds[0]!;
    orgBCsrf = bodyB.data.csrfToken;
  });

  afterAll(async () => {
    if (!hasDbEnv) return;
    // Restore GymRank config
    if (prevGymRankConfig) {
      await adminPool.query(
        `UPDATE gymrank_configs
            SET weights_json = $1::jsonb,
                min_valid_visits = $2,
                min_active_members = $3,
                tie_breaker_order_json = $4::jsonb,
                require_verified_only = $5,
                is_proposed_default = $6,
                updated_by = NULL,
                updated_at = now()
          WHERE config_key = 'default'`,
        [
          JSON.stringify(prevGymRankConfig.weights_json),
          prevGymRankConfig.min_valid_visits,
          prevGymRankConfig.min_active_members,
          JSON.stringify(prevGymRankConfig.tie_breaker_order_json),
          prevGymRankConfig.require_verified_only,
          prevGymRankConfig.is_proposed_default,
        ],
      );
    }
    await adminPool.query('DELETE FROM learning_guides WHERE slug = $1', [guideSlug]);
    if (deletionIds.length > 0) {
      await adminPool.query('DELETE FROM deletion_requests WHERE id = ANY($1::uuid[])', [deletionIds]);
    }
    const orgIds = [orgAId, orgBId].filter(Boolean);
    if (orgIds.length > 0) {
      await adminPool.query(
        'DELETE FROM audit_logs WHERE organization_id = ANY($1::uuid[]) OR actor_user_id = $2',
        [orgIds, superAdminUserId],
      );
      await adminPool.query('DELETE FROM organization_addons WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM legal_holds WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM gymrank_disputes WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM support_tickets WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM reporting_permissions WHERE relationship_id IN (SELECT id FROM organization_relationships WHERE parent_org_id = ANY($1::uuid[]) OR child_org_id = ANY($1::uuid[]))', [orgIds]);
      await adminPool.query('DELETE FROM organization_relationships WHERE parent_org_id = ANY($1::uuid[]) OR child_org_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM subscription_billing_records WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organization_subscriptions WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM attendance_sessions WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM member_payments WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM member_memberships WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM membership_plan_branches WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM membership_plans WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM members WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM stored_files WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM sessions WHERE organization_id = ANY($1::uuid[]) OR user_id = $2', [orgIds, superAdminUserId]);
      await adminPool.query('DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM branches WHERE organization_id = ANY($1::uuid[])', [orgIds]);
      await adminPool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    }
    await adminPool.query('DELETE FROM platform_jobs WHERE created_by = $1', [superAdminUserId]);
    await adminPool.query('DELETE FROM users WHERE email LIKE $1', [`m5-%-${runSuffix}@gympulse.test`]);
    await appPool.end();
    await adminPool.end();
  });

  it('analytics: separates unique visitors from total sessions and computes finance & packages', async () => {
    // Create a plan
    const planRes = await app.request('/api/v1/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
      body: JSON.stringify({
        name: 'Monthly Test',
        durationType: 'monthly',
        priceCentavos: 150000,
        graceDays: 3,
        branchAccessScope: 'all',
        branchIds: [orgBMainBranchId],
      }),
    });
    expect(planRes.status).toBe(201);
    const planId = ((await planRes.json()) as { data: { id: string } }).data.id;

    // Create 1 member in Org B
    const memRes = await app.request('/api/v1/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
      body: JSON.stringify({
        fullName: 'Single Visitor',
        homeBranchId: orgBMainBranchId,
        phoneE164: '+639171112233',
      }),
    });
    expect(memRes.status).toBe(201);
    const memberId = ((await memRes.json()) as { data: { id: string } }).data.id;

    // Assign membership
    const assignRes = await app.request(`/api/v1/memberships/member/${memberId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
      body: JSON.stringify({ branchId: orgBMainBranchId, planId, branchIds: [orgBMainBranchId] }),
    });
    expect(assignRes.status).toBe(201);

    // Seed 2 accepted attendance sessions for that SAME member (1 unique visitor, 2 total sessions)
    const ownerBRes = await adminPool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 LIMIT 1`,
      [`m5-b-${runSuffix}@gympulse.test`],
    );
    const ownerBUserId = ownerBRes.rows[0]!.id;

    await adminPool.query(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, entry_method, status, sync_status,
         idempotency_key, recorded_by_user_id, check_in_at, check_out_at
       )
       VALUES
         ($1, $2, $3, 'manual_gym_id', 'checked_out', 'accepted', $4, $6, now() - interval '3 hours', now() - interval '2 hours'),
         ($1, $2, $3, 'manual_gym_id', 'checked_out', 'accepted', $5, $6, now() - interval '1 hour', now() - interval '10 minutes')`,
      [orgBId, orgBMainBranchId, memberId, `m5-att-1-${runSuffix}`, `m5-att-2-${runSuffix}`, ownerBUserId],
    );

    // Record 1 pending payment (outstanding)
    await adminPool.query(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, purpose, payment_method, amount_centavos,
         currency_code, status, idempotency_key, recorded_by_user_id
       )
       VALUES ($1, $2, $3, 'membership', 'cash', 150000, 'PHP', 'pending', $4, $5)`,
      [orgBId, orgBMainBranchId, memberId, `m5-pay-1-${runSuffix}`, ownerBUserId],
    );

    const anRes = await app.request('/api/v1/analytics/overview?period=monthly', {
      headers: { Cookie: orgBCookie },
    });
    expect(anRes.status).toBe(200);
    const an = (
      (await anRes.json()) as {
        data: {
          attendance: { uniqueVisitors: number; totalSessions: number };
          finance: { outstandingPendingCentavos: number; outstandingPendingCount: number };
          packagePopularity: Array<{ planId: string; activeCount: number }>;
        };
      }
    ).data;

    expect(an.attendance.uniqueVisitors).toBe(1);
    expect(an.attendance.totalSessions).toBe(2);
    expect(an.finance.outstandingPendingCentavos).toBe(150000);
    expect(an.finance.outstandingPendingCount).toBe(1);
    expect(an.packagePopularity.some((p) => p.planId === planId && p.activeCount === 1)).toBe(true);
  });

  it('relationships: enforces approval, scoped zero-PII reporting, and immediate revocation', async () => {
    // Enable GymRank opt-in on Org B so parent Org A can look up exact slug
    await adminPool.query('UPDATE organizations SET gymrank_opt_in = true WHERE id = $1', [orgBId]);

    const propRes = await app.request('/api/v1/relationships', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgACookie, 'X-CSRF-Token': orgACsrf },
      body: JSON.stringify({
        childOrgSlug: orgBSlug,
        relationshipType: 'franchise',
        notes: 'M5 franchise test',
      }),
    });
    expect(propRes.status).toBe(201);
    relationshipId = ((await propRes.json()) as { data: { id: string; status: string } }).data.id;

    // 403 before approval
    const beforeRes = await app.request(`/api/v1/relationships/${relationshipId}/report`, {
      headers: { Cookie: orgACookie },
    });
    expect(beforeRes.status).toBe(403);

    // Org B approves relationship
    const appRes = await app.request(`/api/v1/relationships/${relationshipId}/approve`, {
      method: 'POST',
      headers: { Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
    });
    expect(appRes.status).toBe(200);

    // Org B grants ONLY attendance_aggregate (no finance_summary)
    const permRes = await app.request(
      `/api/v1/relationships/${relationshipId}/reporting-permission`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
        body: JSON.stringify({ allowedScopes: ['attendance_aggregate'], status: 'active' }),
      },
    );
    expect(permRes.status).toBe(200);

    // Report returns attendance counts, finance columns strictly NULL, zero PII keys
    const repRes = await app.request(`/api/v1/relationships/${relationshipId}/report`, {
      headers: { Cookie: orgACookie },
    });
    expect(repRes.status).toBe(200);
    const rep = (
      (await repRes.json()) as {
        data: {
          uniqueVisitors: number | null;
          validVisits: number | null;
          grossRevenueCentavos: number | null;
        };
      }
    ).data;
    expect(rep.uniqueVisitors).toBe(1);
    expect(rep.validVisits).toBe(2);
    expect(rep.grossRevenueCentavos).toBeNull();
    expect(JSON.stringify(rep)).not.toContain('Single Visitor');
    expect(JSON.stringify(rep)).not.toContain('+639171112233');

    // Org B revokes -> immediately 403
    const revRes = await app.request(`/api/v1/relationships/${relationshipId}/revoke`, {
      method: 'POST',
      headers: { Cookie: orgBCookie, 'X-CSRF-Token': orgBCsrf },
    });
    expect(revRes.status).toBe(200);

    const afterRevRes = await app.request(`/api/v1/relationships/${relationshipId}/report`, {
      headers: { Cookie: orgACookie },
    });
    expect(afterRevRes.status).toBe(403);
  });

  it('gymrank config: Super Admin threshold update takes live effect on leaderboard', async () => {
    const updRes = await app.request('/api/v1/admin/gymrank/config', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        minValidVisits: 99999,
        reason: 'M5 verification raising min valid visits threshold',
      }),
    });
    expect(updRes.status).toBe(200);

    const lbRes = await app.request('/api/v1/gymrank/leaderboard?period=monthly&category=consistency', {
      headers: { Cookie: orgBCookie },
    });
    expect(lbRes.status).toBe(200);
    const lb = ((await lbRes.json()) as { data: { entries: Array<{ organizationId: string }> } }).data;
    expect(lb.entries.some((e) => e.organizationId === orgBId)).toBe(false);
  });

  it('subscriptions: enforces maxBranches quota and preserves data when expired', async () => {
    // Ensure Org A has a subscription record and look up its planId
    const subGet = await app.request('/api/v1/subscription', {
      headers: { Cookie: orgACookie },
    });
    expect(subGet.status).toBe(200);
    const planId = (
      (await subGet.json()) as { data: { subscription: { plan: { id: string } } } }
    ).data.subscription.plan.id;

    // Override maxBranches = 1 (Org A already has 1 main branch)
    const setRes = await app.request(`/api/v1/admin/subscriptions/organizations/${orgAId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        planId,
        status: 'active',
        billingPeriod: 'monthly',
        overrideQuotas: { maxBranches: 1 },
        reason: 'M5 test enforcing maxBranches quota = 1',
      }),
    });
    expect(setRes.status).toBe(200);

    // Attempting to add a 2nd branch must return 403 QUOTA_EXCEEDED
    const brRes = await app.request('/api/v1/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgACookie, 'X-CSRF-Token': orgACsrf },
      body: JSON.stringify({ name: 'Second Branch', code: 'BR2' }),
    });
    expect(brRes.status).toBe(403);
    const brErr = (await brRes.json()) as { error: { code: string } };
    expect(brErr.error.code).toBe('QUOTA_EXCEEDED');

    // Marking subscription expired must preserve read access to existing organization data
    const expRes = await app.request(`/api/v1/admin/subscriptions/organizations/${orgAId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        planId,
        status: 'expired',
        billingPeriod: 'monthly',
        reason: 'M5 test confirming expired preserves customer data',
      }),
    });
    expect(expRes.status).toBe(200);

    const readBr = await app.request('/api/v1/branches', { headers: { Cookie: orgACookie } });
    expect(readBr.status).toBe(200);
    const brList = ((await readBr.json()) as { data: Array<{ id: string }> }).data;
    expect(brList.some((b) => b.id === orgAMainBranchId)).toBe(true);
  });

  it('deletions: blocks protected ledgers and executes approved safe_temp workflow', async () => {
    // Non-super-admin must get 403
    const deniedRes = await app.request('/api/v1/admin/deletions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgACookie, 'X-CSRF-Token': orgACsrf },
      body: JSON.stringify({
        organizationId: orgAId,
        targetType: 'safe_temp_files',
        reason: 'Tenant should never access deletion workflow',
      }),
    });
    expect(deniedRes.status).toBe(403);

    // Protected ledger request is automatically blocked_retention
    const blockRes = await app.request('/api/v1/admin/deletions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        organizationId: orgAId,
        targetType: 'protected_ledger_blocked',
        reason: 'M5 test verifying financial ledger cannot be purged',
      }),
    });
    expect(blockRes.status).toBe(201);
    const blocked = ((await blockRes.json()) as { data: { id: string; status: string } }).data;
    deletionIds.push(blocked.id);
    expect(blocked.status).toBe('blocked_retention');

    const badApprove = await app.request(`/api/v1/admin/deletions/${blocked.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({ reason: 'Attempt to approve blocked retention request' }),
    });
    expect(badApprove.status).toBe(409);

    // Safe temp flow: analyzed -> approved -> executed
    const safeRes = await app.request('/api/v1/admin/deletions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        organizationId: orgAId,
        targetType: 'safe_temp_files',
        reason: 'M5 test verifying safe_temp deletion workflow',
      }),
    });
    expect(safeRes.status).toBe(201);
    const safe = ((await safeRes.json()) as { data: { id: string; status: string } }).data;
    deletionIds.push(safe.id);
    expect(safe.status).toBe('analyzed');

    const appSafe = await app.request(`/api/v1/admin/deletions/${safe.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({ reason: 'M5 approval for safe_temp test cleanup' }),
    });
    expect(appSafe.status).toBe(200);
    expect(((await appSafe.json()) as { data: { status: string } }).data.status).toBe('approved');

    const execSafe = await app.request(`/api/v1/admin/deletions/${safe.id}/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        reason: 'M5 execution for safe_temp test cleanup',
        typedConfirmation: 'PERMANENTLY DELETE',
        reauthPassword: 'SuperAdminPass123',
      }),
    });
    expect(execSafe.status).toBe(200);
    expect(((await execSafe.json()) as { data: { status: string } }).data.status).toBe('executed');
  });

  it('cms & support: isolates tenant support tickets and publishes CMS learning guide', async () => {
    // Org A creates ticket
    const tRes = await app.request('/api/v1/support/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: orgACookie, 'X-CSRF-Token': orgACsrf },
      body: JSON.stringify({
        subject: 'Need QR standee template',
        category: 'hardware',
        priority: 'normal',
        description: 'Testing tenant isolation for support ticket creation',
      }),
    });
    expect(tRes.status).toBe(201);
    ticketAId = ((await tRes.json()) as { data: { id: string } }).data.id;

    // Org B cannot see Org A's ticket (RLS enforced)
    const bTicketsRes = await app.request('/api/v1/support/tickets', {
      headers: { Cookie: orgBCookie },
    });
    expect(bTicketsRes.status).toBe(200);
    const bTickets = ((await bTicketsRes.json()) as { data: Array<{ id: string }> }).data;
    expect(bTickets.some((t) => t.id === ticketAId)).toBe(false);

    // Super Admin resolves ticket A
    const resolveRes = await app.request(`/api/v1/admin/support/tickets/${ticketAId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({ status: 'resolved', resolutionNote: 'Resolved during M5 QA verification' }),
    });
    expect(resolveRes.status).toBe(200);
    expect(((await resolveRes.json()) as { data: { status: string } }).data.status).toBe('resolved');

    // Super Admin publishes Learning Center guide
    const gRes = await app.request('/api/v1/admin/learning-guides', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: superAdminCookie,
        'X-CSRF-Token': superAdminCsrf,
      },
      body: JSON.stringify({
        slug: guideSlug,
        kind: 'tutorial',
        moduleKey: 'analytics',
        title: 'M5 Test Guide',
        summary: 'Verifying published CMS guide visibility for tenants.',
        steps: ['Step 1: Open Analytics', 'Step 2: Compare unique visitors vs sessions'],
        videoPlaceholderLabel: 'Video slot placeholder — pending recording',
        sortOrder: 99,
        isPublished: true,
      }),
    });
    expect(gRes.status).toBe(200);

    const helpRes = await app.request('/api/v1/help/guides', {
      headers: { Cookie: orgBCookie },
    });
    expect(helpRes.status).toBe(200);
    const guides = ((await helpRes.json()) as { data: Array<{ slug: string }> }).data;
    expect(guides.some((g) => g.slug === guideSlug)).toBe(true);
  });
});
