import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool } from './client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRANTS_SQL = path.join(__dirname, 'migrations', '0002_m1_grants.sql');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('Missing DATABASE_URL in environment (.env).');
    process.exit(1);
  }

  const providedPassword = process.env.GYMPULSE_APP_DB_PASSWORD?.trim();
  const rolePassword = providedPassword || crypto.randomBytes(24).toString('base64url');
  const pool = createPool(databaseUrl, 2);
  const client = await pool.connect();

  try {
    const exists = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'gympulse_app'`,
    );

    if (!exists.rowCount) {
      // Safe literal escaping via single-quote doubling
      const escaped = rolePassword.replace(/'/g, "''");
      await client.query(
        `CREATE ROLE gympulse_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD '${escaped}'`,
      );
      console.log('Created non-superuser role `gympulse_app` (NOBYPASSRLS).');
      if (!providedPassword) {
        console.log('Set GYMPULSE_APP_DB_PASSWORD in .env and re-run if you want a chosen password, or update DATABASE_APP_URL manually in Neon.');
      }
    } else {
      const roleFlags = exists.rows[0]!;
      if (roleFlags.rolsuper || roleFlags.rolbypassrls) {
        throw new Error(
          '`gympulse_app` has unsafe flags (SUPERUSER or BYPASSRLS). Fix this role manually in your database console.',
        );
      }
      if (providedPassword) {
        const escaped = providedPassword.replace(/'/g, "''");
        await client.query(`ALTER ROLE gympulse_app PASSWORD '${escaped}'`);
        console.log('Verified `gympulse_app` (NOBYPASSRLS) and updated password from GYMPULSE_APP_DB_PASSWORD.');
      } else {
        console.log('Verified `gympulse_app` exists with NOBYPASSRLS (password unchanged).');
      }
    }

    const grantsSql = await fs.readFile(GRANTS_SQL, 'utf8');
    await client.query(grantsSql);
    const m2m3GrantsPath = path.join(__dirname, 'migrations', '0006_m2_m3_grants.sql');
    const m2m3Exists = await fs.access(m2m3GrantsPath).then(() => true, () => false);
    if (m2m3Exists) {
      await client.query(await fs.readFile(m2m3GrantsPath, 'utf8'));
    }
    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'auth_lookup_active_org_for_login') THEN
          GRANT EXECUTE ON FUNCTION auth_lookup_active_org_for_login(uuid) TO gympulse_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'kiosk_resolve_branch') THEN
          GRANT EXECUTE ON FUNCTION kiosk_resolve_branch(text) TO gympulse_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'gymrank_compute_leaderboard') THEN
          GRANT EXECUTE ON FUNCTION gymrank_compute_leaderboard(timestamptz) TO gympulse_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'gymrank_get_logo_meta') THEN
          GRANT EXECUTE ON FUNCTION gymrank_get_logo_meta(uuid) TO gympulse_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'parent_reporting_get_child_aggregate') THEN
          GRANT EXECUTE ON FUNCTION parent_reporting_get_child_aggregate(uuid, uuid, date, date) TO gympulse_app;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'gymrank_compute_leaderboard_v2') THEN
          GRANT EXECUTE ON FUNCTION gymrank_compute_leaderboard_v2(timestamptz) TO gympulse_app;
        END IF;
      END
      $$;
    `);
    const m5Path = path.join(__dirname, 'migrations', '0008_complete_platform_modules.sql');
    const m5Exists = await fs.access(m5Path).then(() => true, () => false);
    if (m5Exists) {
      await client.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'organization_relationships') THEN
            GRANT SELECT, INSERT, UPDATE ON
              organization_relationships,
              reporting_permissions,
              subscription_plans,
              organization_subscriptions,
              subscription_billing_records,
              gymrank_configs,
              learning_guides,
              deletion_requests,
              support_tickets
            TO gympulse_app;
          END IF;
        END
        $$;
      `);
    }
    const m6Path = path.join(__dirname, 'migrations', '0009_super_admin_control_plane.sql');
    const m6Exists = await fs.access(m6Path).then(() => true, () => false);
    if (m6Exists) {
      await client.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'platform_configs') THEN
            GRANT SELECT, INSERT, UPDATE ON
              admin_roles,
              platform_configs,
              platform_config_versions,
              subscription_addons,
              subscription_discounts,
              organization_addons,
              legal_holds,
              backup_records,
              restore_operations,
              integration_configs,
              platform_jobs,
              gymrank_disputes
            TO gympulse_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON admin_role_assignments TO gympulse_app;
          END IF;
        END
        $$;
      `);
    }
    const m7Path = path.join(__dirname, 'migrations', '0010_unified_brand_profile_verification.sql');
    const m7Exists = await fs.access(m7Path).then(() => true, () => false);
    if (m7Exists) {
      await client.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'verification_applications') THEN
            GRANT SELECT, INSERT, UPDATE ON
              brands,
              organization_brand_affiliations,
              verification_applications
            TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'public_gym_directory_list') THEN
            GRANT EXECUTE ON FUNCTION public_gym_directory_list(text, text, boolean) TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'public_gym_profile_get') THEN
            GRANT EXECUTE ON FUNCTION public_gym_profile_get(text) TO gympulse_app;
          END IF;
        END
        $$;
      `);
    }
    const m8Path = path.join(__dirname, 'migrations', '0011_subscriptions_three_tier_provisioning.sql');
    const m8Exists = await fs.access(m8Path).then(() => true, () => false);
    if (m8Exists) {
      await client.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'subscription_history') THEN
            GRANT SELECT, INSERT ON subscription_history TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'public_subscription_catalog_get') THEN
            GRANT EXECUTE ON FUNCTION public_subscription_catalog_get() TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'gymrank_get_plan_badges') THEN
            GRANT EXECUTE ON FUNCTION gymrank_get_plan_badges() TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'super_admin_delete_organization') THEN
            GRANT EXECUTE ON FUNCTION super_admin_delete_organization(uuid, uuid, text) TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'purge_member_permanently') THEN
            GRANT EXECUTE ON FUNCTION purge_member_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'purge_file_permanently') THEN
            GRANT EXECUTE ON FUNCTION purge_file_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'purge_attendance_permanently') THEN
            GRANT EXECUTE ON FUNCTION purge_attendance_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'sms_credit_ledger') THEN
            GRANT SELECT, INSERT, UPDATE ON
              sms_credit_ledger,
              billing_nudges,
              staff_access_profiles,
              member_erasure_requests,
              org_usage_events,
              org_usage_monthly_rollup
            TO gympulse_app;
            GRANT DELETE ON staff_access_profiles TO gympulse_app;
            GRANT USAGE, SELECT ON SEQUENCE saas_invoice_seq, saas_receipt_seq TO gympulse_app;
          END IF;
          IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'subscription_plans') THEN
            GRANT DELETE ON subscription_plans TO gympulse_app;
          END IF;
        END
        $$;
      `);
    }
    console.log('Applied least-privilege grants (M1–M8).');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Role bootstrap failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
