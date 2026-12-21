-- ============================================================================
-- GYMPULSE — MIGRATION 0009: M6 SUPER ADMIN CONTROL PLANE
-- Delegated Admin RBAC, Centralized Versioned Configuration Engine,
-- Subscription Add-ons/Discounts, Legal Holds, Backups & Restores,
-- Integrations, Persistent Jobs, GymRank Disputes.
-- All commercial/policy values are clearly flagged proposed defaults (NULL prices/quotas).
-- ============================================================================

-- 1. Delegated Super Admin RBAC
CREATE TABLE IF NOT EXISTS admin_roles (
  code              text PRIMARY KEY,
  name              text NOT NULL,
  description       text,
  permissions_json  jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_system         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now()
);

INSERT INTO admin_roles (code, name, description, permissions_json, is_system)
VALUES
  ('platform_owner', 'Platform Owner', 'Unrestricted platform governance authority', '["*"]'::jsonb, true),
  ('ops_admin', 'Operations Admin', 'Manages platform configs, storage, deletions, backups, jobs, and org operations', '["configs.read","configs.write","orgs.read","orgs.write","storage.read","deletions.manage","backups.manage","integrations.read","jobs.manage","analytics.read","gymrank.manage","audit.read"]'::jsonb, true),
  ('billing_admin', 'Billing Admin', 'Manages subscription plans, add-ons, discounts, and org billing', '["orgs.read","subscriptions.read","subscriptions.write","analytics.read","audit.read"]'::jsonb, true),
  ('support_admin', 'Support Admin', 'Manages support tickets, Learning Center CMS, and GymRank disputes', '["orgs.read","support.manage","cms.manage","gymrank.manage","audit.read"]'::jsonb, true),
  ('security_auditor', 'Security Auditor', 'Read-only access to configs, storage health, backups, analytics, audit logs, and RLS checks', '["orgs.read","configs.read","storage.read","backups.read","analytics.read","audit.read","system.read"]'::jsonb, true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS admin_role_assignments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code    text NOT NULL REFERENCES admin_roles(code),
  assigned_by  uuid REFERENCES users(id),
  reason       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role_code)
);
CREATE INDEX IF NOT EXISTS idx_admin_role_assignments_user ON admin_role_assignments(user_id);

-- 2. Centralized Versioned Configuration Engine (never store secrets here)
CREATE TABLE IF NOT EXISTS platform_configs (
  config_key          text PRIMARY KEY,
  category            text NOT NULL,
  description         text,
  value_json          jsonb NOT NULL,
  version             integer NOT NULL DEFAULT 1,
  effective_from      timestamptz NOT NULL DEFAULT now(),
  is_proposed_default boolean NOT NULL DEFAULT true,
  updated_by          uuid REFERENCES users(id),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_config_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_key      text NOT NULL REFERENCES platform_configs(config_key),
  version         integer NOT NULL,
  value_json      jsonb NOT NULL,
  effective_from  timestamptz NOT NULL,
  reason          text NOT NULL,
  changed_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (config_key, version)
);
CREATE INDEX IF NOT EXISTS idx_platform_config_versions_key
  ON platform_config_versions(config_key, version DESC);

INSERT INTO platform_configs (config_key, category, description, value_json, version, is_proposed_default)
VALUES
  (
    'maintenance.policy',
    'operations',
    'Platform-wide maintenance gate for non-Super-Admin traffic.',
    '{"enabled":false,"message":"GYMPULSE is temporarily undergoing scheduled maintenance. Please check back shortly.","allowReadOnly":false}'::jsonb,
    1,
    true
  ),
  (
    'storage.thresholds',
    'storage',
    'Proposed warning and critical storage alert thresholds (percent of org quota).',
    '{"warningPct":80,"criticalPct":95,"blockUploadsOnCritical":false,"tempFileRetentionDays":7}'::jsonb,
    1,
    true
  ),
  (
    'subscriptions.policy',
    'subscriptions',
    'Proposed trial, grace period, and grandfathering defaults.',
    '{"defaultTrialDays":30,"defaultGraceDays":7,"grandfatherExistingOnPlanEdit":true,"preserveDataOnExpiry":true}'::jsonb,
    1,
    true
  ),
  (
    'notifications.templates',
    'notifications',
    'Default SMS/Email operational message templates (no secrets).',
    '{"membershipExpiry":"Reminder: Your gym membership expires on {{expiryDate}}. Please renew at the front desk.","paymentConfirmed":"Thank you! Your payment of {{amount}} has been recorded (Ref: {{receiptNumber}})."}'::jsonb,
    1,
    true
  ),
  (
    'retention.policy',
    'governance',
    'Retention policy metadata. Financial, attendance, billing, and audit ledgers remain protected pending legal review (D-025).',
    '{"financialRecordsProtected":true,"attendanceRecordsProtected":true,"auditLogsProtected":true,"billingRecordsProtected":true,"financialRetentionYears":null,"exportCleanupDays":30}'::jsonb,
    1,
    true
  ),
  (
    'backup.policy',
    'backups',
    'Proposed backup scheduling metadata and verification policy.',
    '{"scheduleLabel":"daily-proposed","retentionDays":null,"requireChecksumVerification":true,"requireDryRunRestoreTest":true}'::jsonb,
    1,
    true
  ),
  (
    'gymrank.publication',
    'gymrank',
    'Controls public visibility and dispute window for GYMPULSE Rank.',
    '{"publicLeaderboardEnabled":true,"disputesEnabled":true,"excludeSubscriptionTierBias":true}'::jsonb,
    1,
    true
  )
ON CONFLICT (config_key) DO NOTHING;

INSERT INTO platform_config_versions (config_key, version, value_json, effective_from, reason)
SELECT config_key, version, value_json, effective_from, 'Initial proposed default seed (migration 0009)'
  FROM platform_configs
ON CONFLICT (config_key, version) DO NOTHING;

-- 3. Subscription Plan Extensions, Add-ons, Discounts & Org Add-ons
ALTER TABLE subscription_plans
  ADD COLUMN IF NOT EXISTS additional_branch_price_centavos bigint,
  ADD COLUMN IF NOT EXISTS max_members integer,
  ADD COLUMN IF NOT EXISTS analytics_tier text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS support_level text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS grandfather_existing boolean NOT NULL DEFAULT true;

INSERT INTO subscription_plans (
  code, name, description, monthly_price_centavos, annual_price_centavos,
  currency_code, max_branches, max_staff, max_storage_mb, max_members,
  additional_branch_price_centavos, analytics_tier, support_level,
  entitlements_json, trial_days, is_proposed_default, status
)
VALUES (
  'enterprise',
  'Enterprise',
  'Proposed enterprise tier for large chains and international fitness groups (pricing & quotas TBD).',
  NULL, NULL, 'PHP', NULL, NULL, NULL, NULL, NULL,
  'enterprise', 'dedicated',
  '{"advanced_analytics":true,"cross_org_reporting":true,"custom_branding":true}'::jsonb,
  30, true, 'active'
)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS subscription_addons (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text UNIQUE NOT NULL,
  name                   text NOT NULL,
  addon_type             text NOT NULL CHECK (addon_type IN ('extra_branch','extra_storage_mb','extra_staff','integration','support')),
  unit_quantity          integer NOT NULL DEFAULT 1 CHECK (unit_quantity >= 1),
  monthly_price_centavos bigint,
  currency_code          char(3) NOT NULL DEFAULT 'PHP',
  is_proposed_default    boolean NOT NULL DEFAULT true,
  status                 record_status_enum NOT NULL DEFAULT 'active',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscription_discounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text UNIQUE NOT NULL,
  name              text NOT NULL,
  discount_type     text NOT NULL CHECK (discount_type IN ('percent','fixed_centavos')),
  value_amount      integer NOT NULL CHECK (value_amount >= 0),
  max_redemptions   integer,
  redemption_count  integer NOT NULL DEFAULT 0,
  valid_from        timestamptz,
  valid_until       timestamptz,
  status            record_status_enum NOT NULL DEFAULT 'active',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organization_addons (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  addon_id        uuid NOT NULL REFERENCES subscription_addons(id),
  quantity        integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  status          record_status_enum NOT NULL DEFAULT 'active',
  effective_from  timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz,
  granted_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_organization_addons_org ON organization_addons(organization_id, status);

ALTER TABLE organization_addons ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_addons FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'organization_addons'
      AND policyname = 'org_isolation_organization_addons'
  ) THEN
    CREATE POLICY org_isolation_organization_addons ON organization_addons
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 4. Data Lifecycle, Legal Holds & Deletion Extensions
ALTER TABLE deletion_requests
  ADD COLUMN IF NOT EXISTS data_category text NOT NULL DEFAULT 'category_a_safe',
  ADD COLUMN IF NOT EXISTS impact_assessment_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS typed_confirmation text,
  ADD COLUMN IF NOT EXISTS job_id uuid;

CREATE TABLE IF NOT EXISTS legal_holds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  scope           text NOT NULL DEFAULT 'all_records',
  reason          text NOT NULL,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  placed_by       uuid REFERENCES users(id),
  released_by     uuid REFERENCES users(id),
  released_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_legal_holds_org_status ON legal_holds(organization_id, status);

ALTER TABLE legal_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_holds FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'legal_holds'
      AND policyname = 'org_isolation_legal_holds'
  ) THEN
    CREATE POLICY org_isolation_legal_holds ON legal_holds
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 5. Backup & Recovery Center
CREATE TABLE IF NOT EXISTS backup_records (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_type            text NOT NULL CHECK (backup_type IN ('database','object_storage_policy')),
  status                 text NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','verified','failed')),
  artifact_ref           text NOT NULL,
  size_bytes             bigint NOT NULL DEFAULT 0,
  checksum_sha256        text NOT NULL,
  table_count            integer NOT NULL DEFAULT 0,
  protected_from_cleanup boolean NOT NULL DEFAULT true,
  metadata_json          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by             uuid REFERENCES users(id),
  verified_by            uuid REFERENCES users(id),
  verified_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS restore_operations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_id         uuid NOT NULL REFERENCES backup_records(id),
  target_scope      text NOT NULL,
  mode              text NOT NULL DEFAULT 'dry_run_test' CHECK (mode IN ('dry_run_test','planned_restore')),
  status            text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','completed','rejected')),
  recovery_plan     text NOT NULL,
  verification_json jsonb,
  requested_by      uuid REFERENCES users(id),
  approved_by       uuid REFERENCES users(id),
  approved_at       timestamptz,
  executed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- 6. Integration Configs (honest mock vs real statuses; zero secrets)
CREATE TABLE IF NOT EXISTS integration_configs (
  provider_key     text PRIMARY KEY,
  category         text NOT NULL CHECK (category IN ('database','storage','email','sms','payment','monitoring','jobs')),
  display_name     text NOT NULL,
  driver_name      text NOT NULL,
  status           text NOT NULL CHECK (status IN ('configured','connected','operational','degraded','disconnected','not_implemented')),
  is_mock_adapter  boolean NOT NULL DEFAULT true,
  settings_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_checked_at  timestamptz,
  updated_by       uuid REFERENCES users(id),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

INSERT INTO integration_configs (provider_key, category, display_name, driver_name, status, is_mock_adapter, settings_json)
VALUES
  ('database_neon', 'database', 'Neon PostgreSQL (Singapore)', 'pg-pool', 'operational', false, '{"region":"ap-southeast-1","rlsEnforced":true}'::jsonb),
  ('storage_local', 'storage', 'Local Filesystem Storage Adapter', 'local', 'configured', false, '{"note":"Dev adapter; swap to Cloudflare R2/S3 in production"}'::jsonb),
  ('jobs_inprocess', 'jobs', 'In-Process + DB Job Runner', 'in-process', 'configured', false, '{"maxAttempts":3}'::jsonb),
  ('email_mock', 'email', 'Mock Email Provider (Dev)', 'mock-email', 'not_implemented', true, '{"note":"Dev stub only — no external emails sent"}'::jsonb),
  ('sms_mock', 'sms', 'Mock SMS Provider (Dev)', 'mock-sms', 'not_implemented', true, '{"note":"Dev stub only — configure PH SMS provider for production"}'::jsonb),
  ('payment_manual', 'payment', 'Manual Payment Placeholder', 'manual_placeholder', 'not_implemented', true, '{"note":"Records manual acknowledgements only — zero live charges"}'::jsonb)
ON CONFLICT (provider_key) DO NOTHING;

-- 7. Persistent Background Jobs Queue
CREATE TABLE IF NOT EXISTS platform_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name        text NOT NULL,
  idempotency_key text UNIQUE,
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  attempts        integer NOT NULL DEFAULT 0,
  max_attempts    integer NOT NULL DEFAULT 3,
  payload_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  result_json     jsonb,
  last_error      text,
  created_by      uuid REFERENCES users(id),
  started_at      timestamptz,
  finished_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_jobs_status_created ON platform_jobs(status, created_at DESC);

-- 8. GymRank Disputes
CREATE TABLE IF NOT EXISTS gymrank_disputes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  period          text NOT NULL,
  reason          text NOT NULL,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','under_review','resolved','dismissed')),
  resolution_note text,
  created_by      uuid REFERENCES users(id),
  resolved_by     uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gymrank_disputes_org ON gymrank_disputes(organization_id, created_at DESC);

ALTER TABLE gymrank_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gymrank_disputes FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'gymrank_disputes'
      AND policyname = 'org_isolation_gymrank_disputes'
  ) THEN
    CREATE POLICY org_isolation_gymrank_disputes ON gymrank_disputes
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 9. Least-Privilege Grants for gympulse_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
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
END $$;
