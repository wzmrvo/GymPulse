import 'dotenv/config';
import crypto from 'node:crypto';
import pg from 'pg';
import { hashPassword } from '../src/lib/password.js';

interface DemoSeedSpec {
  email: string;
  password: string;
  fullName: string;
  orgName: string;
  slug: string;
  planCode: 'multi_branch' | 'enterprise';
  billingPeriod: 'monthly' | 'annual';
  priceLocked: boolean;
  gymIdPrefix: string;
  branches: Array<{ name: string; code: string; isMain: boolean; address: string }>;
  plans: Array<{ name: string; durationType: 'daily' | 'monthly' | 'annual'; priceCentavos: number }>;
  members: Array<{ fullName: string; branchIdx: number; planIdx: number; checkIns: number }>;
  expenses: Array<{ branchIdx: number; category: string; description: string; amountCentavos: number }>;
}

const DEMO_ORGS: DemoSeedSpec[] = [
  {
    email: 'multibranch@gympulse.demo',
    password: 'DemoPass123',
    fullName: 'Marco Santos',
    orgName: 'PulseFit Athletics',
    slug: 'pulsefit-athletics',
    planCode: 'multi_branch',
    billingPeriod: 'monthly',
    priceLocked: false,
    gymIdPrefix: 'PF',
    branches: [
      { name: 'Makati Central', code: 'MKT', isMain: true, address: 'Ayala Ave, Makati City' },
      { name: 'BGC High Street', code: 'BGC', isMain: false, address: '9th Ave, Bonifacio Global City' },
    ],
    plans: [
      { name: 'Day Pass', durationType: 'daily', priceCentavos: 15_000 },
      { name: 'Monthly All-Access', durationType: 'monthly', priceCentavos: 180_000 },
    ],
    members: [
      { fullName: 'Carla Mendoza', branchIdx: 0, planIdx: 1, checkIns: 3 },
      { fullName: 'Rafael Lim', branchIdx: 0, planIdx: 1, checkIns: 2 },
      { fullName: 'Bianca Tan', branchIdx: 1, planIdx: 1, checkIns: 2 },
      { fullName: 'Miguel Aquino', branchIdx: 1, planIdx: 0, checkIns: 1 },
    ],
    expenses: [
      { branchIdx: 0, category: 'Utilities', description: 'Makati electricity bill', amountCentavos: 85_000 },
    ],
  },
  {
    email: 'enterprise@gympulse.demo',
    password: 'DemoPass123',
    fullName: 'Elena Reyes',
    orgName: 'Apex Iron Network',
    slug: 'apex-iron-network',
    planCode: 'enterprise',
    billingPeriod: 'annual',
    priceLocked: true,
    gymIdPrefix: 'APX',
    branches: [
      { name: 'Ortigas Flagship', code: 'ORT', isMain: true, address: 'Emerald Ave, Pasig City' },
      { name: 'Alabang South', code: 'ALB', isMain: false, address: 'Filinvest City, Muntinlupa' },
      { name: 'QC North', code: 'QCN', isMain: false, address: 'North Ave, Quezon City' },
    ],
    plans: [
      { name: 'Day Pass', durationType: 'daily', priceCentavos: 20_000 },
      { name: 'Monthly Pro', durationType: 'monthly', priceCentavos: 250_000 },
      { name: 'Annual Elite', durationType: 'annual', priceCentavos: 2_500_000 },
    ],
    members: [
      { fullName: 'Andres Villanueva', branchIdx: 0, planIdx: 2, checkIns: 4 },
      { fullName: 'Sofia Cruz', branchIdx: 0, planIdx: 1, checkIns: 3 },
      { fullName: 'Paolo Navarro', branchIdx: 1, planIdx: 1, checkIns: 2 },
      { fullName: 'Isabela Garcia', branchIdx: 1, planIdx: 2, checkIns: 3 },
      { fullName: 'Daniel Bautista', branchIdx: 2, planIdx: 1, checkIns: 2 },
      { fullName: 'Camille Torres', branchIdx: 2, planIdx: 0, checkIns: 1 },
    ],
    expenses: [
      { branchIdx: 0, category: 'Rent', description: 'Ortigas studio lease share', amountCentavos: 650_000 },
      { branchIdx: 1, category: 'Maintenance', description: 'Alabang cable machine servicing', amountCentavos: 120_000 },
      { branchIdx: 2, category: 'Utilities', description: 'QC North power & water', amountCentavos: 95_000 },
    ],
  },
];

async function seedOrg(pool: pg.Pool, spec: DemoSeedSpec) {
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE email = $1 LIMIT 1`,
    [spec.email],
  );
  if (existing.rows[0]) {
    console.log(`[skip] ${spec.orgName} (${spec.email}) already exists.`);
    return;
  }

  const planRes = await pool.query<{ id: string; code: string; monthly_price_centavos: string | null; annual_price_centavos: string | null }>(
    `SELECT id, code, monthly_price_centavos, annual_price_centavos FROM subscription_plans WHERE code = $1 LIMIT 1`,
    [spec.planCode],
  );
  if (!planRes.rows[0]) {
    throw new Error(`Subscription plan "${spec.planCode}" not found. Run migrations first.`);
  }
  const subPlan = planRes.rows[0];

  const userId = crypto.randomUUID();
  const orgId = crypto.randomUUID();
  const passwordHash = await hashPassword(spec.password);
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const periodEnd = new Date(now.getTime() + (spec.billingPeriod === 'annual' ? 365 : 30) * 86_400_000);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO users (id, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)`,
      [userId, spec.email, passwordHash, spec.fullName],
    );

    await client.query(
      `INSERT INTO organizations (
         id, name, slug, owner_display_name, contact_email, currency_code, default_timezone,
         gym_id_prefix, gym_id_next_seq, address_text, payment_methods_json, status
       ) VALUES ($1, $2, $3, $4, $5, 'PHP', 'Asia/Manila', $6, $7, $8, '["cash","gcash","bank_transfer"]'::jsonb, 'active')`,
      [
        orgId,
        spec.orgName,
        spec.slug,
        spec.fullName,
        spec.email,
        spec.gymIdPrefix,
        spec.members.length + 1,
        spec.branches[0]!.address,
      ],
    );

    const branchIds: string[] = [];
    for (const br of spec.branches) {
      const brRes = await client.query<{ id: string }>(
        `INSERT INTO branches (organization_id, name, code, is_main, address_text, timezone, status)
         VALUES ($1, $2, $3, $4, $5, 'Asia/Manila', 'active')
         RETURNING id`,
        [orgId, br.name, br.code, br.isMain, br.address],
      );
      branchIds.push(brRes.rows[0]!.id);
    }

    await client.query(
      `INSERT INTO organization_memberships (organization_id, user_id, role, all_branches)
       VALUES ($1, $2, 'owner', true)`,
      [orgId, userId],
    );

    const subAmount = spec.billingPeriod === 'annual'
      ? Number(subPlan.annual_price_centavos ?? 0)
      : Number(subPlan.monthly_price_centavos ?? 0);

    const subIns = await client.query<{ id: string }>(
      `INSERT INTO organization_subscriptions (
         organization_id, plan_id, status, billing_period, selected_branch_count,
         current_period_start, current_period_end, price_locked_until, activated_at,
         pricing_snapshot_json, auto_renew
       ) VALUES ($1, $2, 'active', $3, $4, $5, $6, $7, $5, $8::jsonb, false)
       RETURNING id`,
      [
        orgId,
        subPlan.id,
        spec.billingPeriod,
        spec.branches.length,
        now,
        periodEnd,
        spec.priceLocked ? periodEnd : null,
        JSON.stringify({ planCode: spec.planCode, billingPeriod: spec.billingPeriod, confirmedAmountCentavos: subAmount }),
      ],
    );

    await client.query(
      `INSERT INTO subscription_history (
         organization_id, subscription_id, event_type, to_plan_code, to_status,
         billing_period, branch_count, reason, actor_user_id
       ) VALUES ($1, $2, 'activated', $3, 'active', $4, $5, 'Seeded demo gym workspace', $6)`,
      [orgId, subIns.rows[0]!.id, spec.planCode, spec.billingPeriod, spec.branches.length, userId],
    );

    const planIds: string[] = [];
    for (const pl of spec.plans) {
      const pRes = await client.query<{ id: string }>(
        `INSERT INTO membership_plans (
           organization_id, name, duration_type, price_centavos, currency_code,
           grace_days, branch_access_scope, freeze_allowed, status
         ) VALUES ($1, $2, $3, $4, 'PHP', 3, 'all', $5, 'active')
         RETURNING id`,
        [orgId, pl.name, pl.durationType, pl.priceCentavos, pl.durationType !== 'daily'],
      );
      planIds.push(pRes.rows[0]!.id);
    }

    for (let i = 0; i < spec.members.length; i++) {
      const m = spec.members[i]!;
      const brId = branchIds[m.branchIdx]!;
      const pl = spec.plans[m.planIdx]!;
      const plId = planIds[m.planIdx]!;
      const gymId = `${spec.gymIdPrefix}-${String(i + 1).padStart(5, '0')}`;

      const mRes = await client.query<{ id: string }>(
        `INSERT INTO members (organization_id, home_branch_id, gym_id, full_name, normalized_name, sms_consent, status)
         VALUES ($1, $2, $3, $4, $5, true, 'active')
         RETURNING id`,
        [orgId, brId, gymId, m.fullName, m.fullName.toLowerCase()],
      );
      const memberId = mRes.rows[0]!.id;

      const durationDays = pl.durationType === 'annual' ? 365 : pl.durationType === 'monthly' ? 30 : 1;
      const endDate = new Date(now.getTime() + durationDays * 86_400_000).toISOString().slice(0, 10);
      const graceDate = new Date(now.getTime() + (durationDays + 3) * 86_400_000).toISOString().slice(0, 10);

      const mmRes = await client.query<{ id: string }>(
        `INSERT INTO member_memberships (
           organization_id, branch_id, member_id, plan_id, branch_access_scope,
           start_date, original_end_date, current_end_date, grace_end_date, status
         ) VALUES ($1, $2, $3, $4, 'all', $5::date, $6::date, $6::date, $7::date, 'active')
         RETURNING id`,
        [orgId, brId, memberId, plId, todayIso, endDate, graceDate],
      );
      const membershipId = mmRes.rows[0]!.id;

      await client.query(
        `INSERT INTO member_payments (
           organization_id, branch_id, member_id, member_membership_id, purpose,
           payment_method, amount_centavos, currency_code, status, receipt_number,
           idempotency_key, recorded_by_user_id, confirmed_by_user_id, paid_at
         ) VALUES ($1, $2, $3, $4, 'membership', 'gcash', $5, 'PHP', 'confirmed', $6, $7, $8, $8, now())`,
        [
          orgId,
          brId,
          memberId,
          membershipId,
          pl.priceCentavos,
          `${spec.gymIdPrefix}-OR-${String(i + 1).padStart(4, '0')}`,
          `seed-${spec.slug}-pay-${i + 1}`,
          userId,
        ],
      );

      for (let c = 0; c < m.checkIns; c++) {
        const checkInAt = new Date(now.getTime() - c * 86_400_000 - 3600_000);
        const checkOutAt = new Date(checkInAt.getTime() + 3600_000);
        await client.query(
          `INSERT INTO attendance_sessions (
             organization_id, branch_id, member_id, member_membership_id, entry_method,
             status, check_in_at, check_out_at, idempotency_key, sync_status,
             recorded_by_user_id, checkout_by_user_id
           ) VALUES ($1, $2, $3, $4, 'manual_gym_id', 'checked_out', $5, $6, $7, 'accepted', $8, $8)`,
          [
            orgId,
            brId,
            memberId,
            membershipId,
            checkInAt,
            checkOutAt,
            `seed-${spec.slug}-att-${i + 1}-${c + 1}`,
            userId,
          ],
        );
      }
    }

    for (const ex of spec.expenses) {
      await client.query(
        `INSERT INTO operating_expenses (
           organization_id, branch_id, category, description, amount_centavos,
           currency_code, expense_date, recorded_by_user_id
         ) VALUES ($1, $2, $3, $4, $5, 'PHP', $6::date, $7)`,
        [orgId, branchIds[ex.branchIdx]!, ex.category, ex.description, ex.amountCentavos, todayIso, userId],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (organization_id, branch_id, actor_user_id, actor_role, action, entity_type, entity_id, reason)
       VALUES ($1::uuid, $2, $3, 'owner', 'organization.seeded_demo', 'organization', $1::text, 'Demo workspace seeded for subscription tier comparison')`,
      [orgId, branchIds[0]!, userId],
    );

    await client.query('COMMIT');
    console.log(`[created] ${spec.orgName} (${spec.planCode}) -> ${spec.email} / ${spec.password}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Missing DATABASE_URL');
  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    for (const spec of DEMO_ORGS) {
      await seedOrg(pool, spec);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
