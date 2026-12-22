-- ============================================================================
-- Migration 0016: GYMPULSE v4.1 — Active Member Config, Self-Serve Cancel/Downgrade,
-- Payment Void Metadata, Onboarding Progress, CSV Member Import Jobs & Access Decisions
-- Additive only. 3 new FORCE-RLS tenant tables (38 -> 41 total).
-- ============================================================================

-- 1. Self-serve cancel & downgrade fields on organization_subscriptions
ALTER TABLE organization_subscriptions
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

-- 2. Payment void audit columns on member_payments (enum already has 'voided')
ALTER TABLE member_payments
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by_user_id uuid REFERENCES users(id);

-- 3. Update subscriptions.policy config with activeMemberWindowDays (30d default)
UPDATE platform_configs
   SET value_json = COALESCE(value_json, '{}'::jsonb) || '{"activeMemberWindowDays": 30, "reverseTrialEnabled": true, "reverseTrialDays": 30, "graceDays": 7, "priceChangeNoticeDays": 60}'::jsonb,
       version = version + 1,
       updated_at = now()
 WHERE config_key = 'subscriptions.policy';

-- 4. Tenant-RLS Table #39: onboarding_progress
CREATE TABLE IF NOT EXISTS onboarding_progress (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  step_key            text NOT NULL,
  completed           boolean NOT NULL DEFAULT false,
  completed_at        timestamptz,
  metadata_json       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by_user_id  uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, step_key)
);
CREATE INDEX IF NOT EXISTS idx_onboarding_progress_org
  ON onboarding_progress(organization_id);

ALTER TABLE onboarding_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_progress FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'onboarding_progress' AND policyname = 'org_isolation_onboarding_progress') THEN
    CREATE POLICY org_isolation_onboarding_progress ON onboarding_progress
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 5. Tenant-RLS Table #40: member_import_jobs
CREATE TABLE IF NOT EXISTS member_import_jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id           uuid REFERENCES branches(id),
  mode                text NOT NULL CHECK (mode IN ('dry_run', 'commit')),
  status              text NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  idempotency_key     text,
  total_rows          integer NOT NULL DEFAULT 0,
  valid_rows          integer NOT NULL DEFAULT 0,
  imported_rows       integer NOT NULL DEFAULT 0,
  duplicate_rows      integer NOT NULL DEFAULT 0,
  error_rows          integer NOT NULL DEFAULT 0,
  column_mapping_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors_json         jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by_user_id  uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_member_import_jobs_org_created
  ON member_import_jobs(organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_member_import_jobs_idempotency
  ON member_import_jobs(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE member_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_import_jobs FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'member_import_jobs' AND policyname = 'org_isolation_member_import_jobs') THEN
    CREATE POLICY org_isolation_member_import_jobs ON member_import_jobs
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 6. Tenant-RLS Table #41: access_decisions (hardware-independent check-in decision log)
CREATE TABLE IF NOT EXISTS access_decisions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id           uuid REFERENCES branches(id),
  member_id           uuid REFERENCES members(id) ON DELETE SET NULL,
  credential_ref      text,
  decision            text NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason_code         text NOT NULL,
  message             text NOT NULL,
  provisional         boolean NOT NULL DEFAULT false,
  idempotency_key     text,
  decided_at          timestamptz NOT NULL DEFAULT now(),
  decided_by_user_id  uuid REFERENCES users(id),
  metadata_json       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_access_decisions_org_time
  ON access_decisions(organization_id, decided_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_access_decisions_idempotency
  ON access_decisions(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE access_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_decisions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'access_decisions' AND policyname = 'org_isolation_access_decisions') THEN
    CREATE POLICY org_isolation_access_decisions ON access_decisions
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 7. Grants for gympulse_app (NOBYPASSRLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON onboarding_progress, member_import_jobs, access_decisions TO gympulse_app;
