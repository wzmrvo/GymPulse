-- ============================================================================
-- GYMPULSE — MIGRATION 0015: SUBSCRIPTION v4 FOUNDATION
-- Additive-only. Preserves all migrations 0001–0014 and existing tenant data.
-- Canonical active plan keys remain: solo_gym, multi_branch, enterprise.
-- Adds 6 new FORCE-RLS tenant tables (total 38).
-- ============================================================================

-- 1. Extend subscription_plans with v4 pricing tiers, per-branch growth,
--    bytes-based storage, report history, profile limits, and price versioning.
ALTER TABLE subscription_plans
  ADD COLUMN IF NOT EXISTS extra_branch_tiers_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS per_extra_branch_json jsonb NOT NULL DEFAULT '{"seats":0,"storageBytes":0,"smsCredits":0}'::jsonb,
  ADD COLUMN IF NOT EXISTS included_storage_bytes bigint CHECK (included_storage_bytes IS NULL OR included_storage_bytes >= 0),
  ADD COLUMN IF NOT EXISTS report_history_months integer CHECK (report_history_months IS NULL OR report_history_months >= 0),
  ADD COLUMN IF NOT EXISTS profile_limit integer CHECK (profile_limit IS NULL OR profile_limit >= 1),
  ADD COLUMN IF NOT EXISTS annual_months_free integer NOT NULL DEFAULT 2 CHECK (annual_months_free >= 0 AND annual_months_free <= 6),
  ADD COLUMN IF NOT EXISTS price_version integer NOT NULL DEFAULT 1 CHECK (price_version >= 1);

-- Seed v4 defaults (all editable via Super Admin; NO NULL-as-unlimited on the 3 primary tiers)
-- 1 GB = 1,073,741,824 bytes
UPDATE subscription_plans
   SET name = 'Solo Gym',
       description = 'For 1 independent gym location.',
       monthly_price_centavos = 129000,
       annual_price_centavos = 1290000,
       included_branches = 1,
       max_branches = 1,
       additional_branch_price_centavos = NULL,
       additional_branch_annual_centavos = NULL,
       extra_branch_tiers_json = '[]'::jsonb,
       per_extra_branch_json = '{"seats":0,"storageBytes":0,"smsCredits":0}'::jsonb,
       max_members = 150,
       max_staff = 3,
       max_storage_mb = 5120,
       included_storage_bytes = 5368709120,
       sms_monthly_allowance = 100,
       report_history_months = 3,
       audit_log_retention_days = 0,
       profile_limit = 2,
       max_custom_roles = 0,
       max_active_promo_codes = 0,
       max_winback_automations = 0,
       support_level = 'standard',
       support_sla_label = 'Email, 2 business days',
       trial_days = 30,
       annual_months_free = 2,
       badge_color = '#111827',
       pricing_status = 'provisional',
       entitlements_json = '{
         "core_operations": true,
         "csv_export": true,
         "public_profile": true,
         "learning_center": true,
         "revenue_report": true,
         "value_report": true,
         "value_report_one_number": true,
         "multi_branch_dashboard": false,
         "online_payments": false,
         "promo_codes": false,
         "winback_messages": false,
         "winback_automations": false,
         "member_transfer": false,
         "branch_member_transfers": false,
         "cross_branch_membership": false,
         "cross_branch_memberships": false,
         "scheduled_reports_and_auto_exports": false,
         "api_access": false,
         "basic_insights": false,
         "advanced_analytics": false,
         "standard_audit_log": false,
         "per_module_permissions": false,
         "field_hiding": false,
         "custom_roles": false,
         "brand_governance": false,
         "approval_flows": false,
         "branch_groups": false
       }'::jsonb,
       updated_at = now()
 WHERE code = 'solo_gym';

UPDATE subscription_plans
   SET name = 'Multi-Branch',
       description = 'For 2 to 5 branches under one organization.',
       monthly_price_centavos = 249000,
       annual_price_centavos = 2490000,
       included_branches = 2,
       max_branches = 5,
       additional_branch_price_centavos = 99000,
       additional_branch_annual_centavos = 990000,
       extra_branch_tiers_json = '[{"fromBranch":3,"toBranch":5,"monthlyCentavos":99000}]'::jsonb,
       per_extra_branch_json = '{"seats":3,"storageBytes":5368709120,"smsCredits":0}'::jsonb,
       max_members = 800,
       max_staff = 10,
       max_storage_mb = 25600,
       included_storage_bytes = 26843545600,
       sms_monthly_allowance = 300,
       report_history_months = 12,
       audit_log_retention_days = 30,
       profile_limit = 4,
       max_custom_roles = 4,
       max_active_promo_codes = 3,
       max_winback_automations = 1,
       support_level = 'standard',
       support_sla_label = 'Email, 1 business day',
       trial_days = 30,
       annual_months_free = 2,
       badge_color = '#0066FF',
       pricing_status = 'provisional',
       entitlements_json = '{
         "core_operations": true,
         "csv_export": true,
         "public_profile": true,
         "learning_center": true,
         "revenue_report": true,
         "value_report": true,
         "value_report_one_number": true,
         "value_report_full": true,
         "multi_branch_dashboard": true,
         "online_payments": true,
         "promo_codes": true,
         "winback_messages": true,
         "winback_automations": true,
         "member_transfer": true,
         "branch_member_transfers": true,
         "cross_branch_membership": false,
         "cross_branch_memberships": false,
         "scheduled_reports_and_auto_exports": false,
         "api_access": false,
         "basic_insights": true,
         "advanced_analytics": false,
         "standard_audit_log": true,
         "per_module_permissions": true,
         "field_hiding": true,
         "custom_roles": true,
         "brand_governance": false,
         "approval_flows": false,
         "branch_groups": false
       }'::jsonb,
       updated_at = now()
 WHERE code = 'multi_branch';

UPDATE subscription_plans
   SET name = 'Enterprise',
       description = 'From PHP 5,990/mo for 6+ branches, chains, corporate networks, and franchises.',
       monthly_price_centavos = 599000,
       annual_price_centavos = 5990000,
       included_branches = 6,
       max_branches = 25,
       additional_branch_price_centavos = 79000,
       additional_branch_annual_centavos = 790000,
       extra_branch_tiers_json = '[{"fromBranch":7,"toBranch":25,"monthlyCentavos":79000},{"fromBranch":26,"toBranch":null,"monthlyCentavos":59000}]'::jsonb,
       per_extra_branch_json = '{"seats":4,"storageBytes":5368709120,"smsCredits":100}'::jsonb,
       max_members = 5000,
       max_staff = 30,
       max_storage_mb = 102400,
       included_storage_bytes = 107374182400,
       sms_monthly_allowance = 1000,
       report_history_months = 36,
       audit_log_retention_days = 365,
       profile_limit = 10,
       max_custom_roles = 10,
       max_active_promo_codes = 9999,
       max_winback_automations = 9999,
       support_level = 'priority',
       support_sla_label = 'Priority chat, 4 business hours',
       trial_days = 30,
       annual_months_free = 2,
       badge_color = '#D4AF37',
       pricing_status = 'provisional',
       entitlements_json = '{
         "core_operations": true,
         "csv_export": true,
         "public_profile": true,
         "learning_center": true,
         "revenue_report": true,
         "value_report": true,
         "value_report_one_number": true,
         "value_report_full": true,
         "multi_branch_dashboard": true,
         "online_payments": true,
         "promo_codes": true,
         "winback_messages": true,
         "winback_automations": true,
         "member_transfer": true,
         "branch_member_transfers": true,
         "cross_branch_membership": true,
         "cross_branch_memberships": true,
         "scheduled_reports_and_auto_exports": true,
         "api_access": true,
         "basic_insights": true,
         "advanced_analytics": true,
         "standard_audit_log": true,
         "per_module_permissions": true,
         "field_hiding": true,
         "custom_roles": true,
         "brand_governance": true,
         "approval_flows": true,
         "branch_groups": true
       }'::jsonb,
       updated_at = now()
 WHERE code = 'enterprise';

-- 2. Extend subscription_addons & seed v4 add-ons (exact PHP centavos, non-discounted)
ALTER TABLE subscription_addons
  ADD COLUMN IF NOT EXISTS display_unit text NOT NULL DEFAULT 'unit',
  ADD COLUMN IF NOT EXISTS validity_months integer,
  ADD COLUMN IF NOT EXISTS max_per_org integer,
  ADD COLUMN IF NOT EXISTS price_max_centavos bigint;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'subscription_addons'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%addon_type%'
  LOOP
    EXECUTE format('ALTER TABLE subscription_addons DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE subscription_addons
  ADD CONSTRAINT subscription_addons_addon_type_check
  CHECK (addon_type IN ('extra_branch', 'extra_storage_mb', 'extra_storage_bytes', 'extra_staff', 'sms_credits', 'service', 'integration', 'support'));

INSERT INTO subscription_addons (
  code, name, description, addon_type, unit_quantity, display_unit,
  monthly_price_centavos, price_max_centavos, currency_code, billing_frequency,
  validity_months, eligible_plan_codes_json, annual_discount_eligible,
  is_proposed_default, status
) VALUES
  ('storage_10gb', '+10 GB Storage', 'Additional organization-wide storage capacity.', 'extra_storage_mb', 10240, 'GB', 9900, NULL, 'PHP', 'monthly', NULL, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'),
  ('seats_5', '+5 Staff Seats', 'Additional active staff login seats (owner never uses a seat).', 'extra_staff', 5, 'seats', 50000, NULL, 'PHP', 'monthly', NULL, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'),
  ('sms_500', '500 SMS Pack', 'Top-up SMS credits valid for 12 months.', 'sms_credits', 500, 'SMS', 45000, NULL, 'PHP', 'one_time', 12, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'),
  ('sms_2000', '2,000 SMS Pack', 'Top-up SMS credits valid for 12 months.', 'sms_credits', 2000, 'SMS', 160000, NULL, 'PHP', 'one_time', 12, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'),
  ('sms_10000', '10,000 SMS Pack', 'High-volume SMS credits valid for 12 months.', 'sms_credits', 10000, 'SMS', 700000, NULL, 'PHP', 'one_time', 12, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'),
  ('setup_import', 'Setup & Data Import', 'One-time guided onboarding and spreadsheet migration service (PHP 1,500–5,000).', 'service', 1, 'service', 150000, 500000, 'PHP', 'one_time', NULL, '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active')
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  addon_type = EXCLUDED.addon_type,
  unit_quantity = EXCLUDED.unit_quantity,
  display_unit = EXCLUDED.display_unit,
  monthly_price_centavos = EXCLUDED.monthly_price_centavos,
  price_max_centavos = EXCLUDED.price_max_centavos,
  billing_frequency = EXCLUDED.billing_frequency,
  validity_months = EXCLUDED.validity_months,
  annual_discount_eligible = false,
  status = 'active',
  updated_at = now();

-- Archive legacy placeholder add-ons replaced by exact v4 catalog
UPDATE subscription_addons
   SET status = 'archived', updated_at = now()
 WHERE code IN ('sms_pack_500', 'extra_storage_5gb');

-- 3. Extend organization_subscriptions lifecycle & billing fields
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'organization_subscriptions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE organization_subscriptions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE organization_subscriptions
  ADD CONSTRAINT organization_subscriptions_status_check
  CHECK (status IN ('preview', 'pending_payment', 'trialing', 'active', 'grace', 'past_due', 'read_only', 'suspended', 'expired', 'cancelled'));

ALTER TABLE organization_subscriptions
  ADD COLUMN IF NOT EXISTS price_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS reverse_trial_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pending_plan_id uuid REFERENCES subscription_plans(id),
  ADD COLUMN IF NOT EXISTS pending_plan_effective_at timestamptz,
  ADD COLUMN IF NOT EXISTS pending_branch_count integer,
  ADD COLUMN IF NOT EXISTS notice_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_policy_note text,
  ADD COLUMN IF NOT EXISTS annual_saved_centavos bigint NOT NULL DEFAULT 0;

-- Extend subscription_billing_records for sequential invoice/receipt numbering
ALTER TABLE subscription_billing_records
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS period_start timestamptz,
  ADD COLUMN IF NOT EXISTS period_end timestamptz,
  ADD COLUMN IF NOT EXISTS price_version integer NOT NULL DEFAULT 1;

CREATE SEQUENCE IF NOT EXISTS saas_invoice_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS saas_receipt_seq START 1001;

-- Extend organizations with Stage A lifecycle status & phone verification (for SMS trial abuse guard)
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active'
    CHECK (lifecycle_status IN ('active', 'suspended', 'archived', 'pending_deletion', 'deleted')),
  ADD COLUMN IF NOT EXISTS closure_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS closure_reason text,
  ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz;

-- 4. Soft-delete columns for Stage A governance (members & attendance_sessions)
-- (stored_files already has deleted_at)
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS delete_reason text,
  ADD COLUMN IF NOT EXISTS anonymized_at timestamptz;

ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS delete_reason text;

-- 5. Tenant-RLS Table #33: sms_credit_ledger
CREATE TABLE IF NOT EXISTS sms_credit_ledger (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entry_type      text NOT NULL CHECK (entry_type IN ('monthly_grant', 'pack_purchase', 'debit', 'adjustment', 'expiry')),
  credits_delta   integer NOT NULL,
  source_ref      text,
  period_key      text,
  expires_at      timestamptz,
  notes           text,
  actor_user_id   uuid REFERENCES users(id),
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sms_ledger_org_created
  ON sms_credit_ledger(organization_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sms_ledger_idempotency
  ON sms_credit_ledger(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE sms_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_credit_ledger FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_credit_ledger' AND policyname = 'org_isolation_sms_credit_ledger') THEN
    CREATE POLICY org_isolation_sms_credit_ledger ON sms_credit_ledger
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 6. Tenant-RLS Table #34: billing_nudges
CREATE TABLE IF NOT EXISTS billing_nudges (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  nudge_key           text NOT NULL,
  trigger_type        text NOT NULL,
  savings_centavos    bigint NOT NULL DEFAULT 0,
  paid_so_far_centavos bigint NOT NULL DEFAULT 0,
  message             text NOT NULL,
  shown_at            timestamptz NOT NULL DEFAULT now(),
  dismissed_at        timestamptz,
  converted_at        timestamptz
);
CREATE INDEX IF NOT EXISTS idx_billing_nudges_org_key
  ON billing_nudges(organization_id, nudge_key, shown_at DESC);

ALTER TABLE billing_nudges ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_nudges FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'billing_nudges' AND policyname = 'org_isolation_billing_nudges') THEN
    CREATE POLICY org_isolation_billing_nudges ON billing_nudges
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 7. Tenant-RLS Table #35: staff_access_profiles (uses ZERO seats!)
CREATE TABLE IF NOT EXISTS staff_access_profiles (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code             text NOT NULL,
  name             text NOT NULL,
  description      text,
  is_locked        boolean NOT NULL DEFAULT false,
  is_system        boolean NOT NULL DEFAULT false,
  permissions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  hidden_fields_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  branch_scope     text NOT NULL DEFAULT 'assigned' CHECK (branch_scope IN ('all', 'assigned')),
  created_by       uuid REFERENCES users(id),
  updated_by       uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_org
  ON staff_access_profiles(organization_id);

ALTER TABLE organization_memberships
  ADD COLUMN IF NOT EXISTS access_profile_id uuid REFERENCES staff_access_profiles(id) ON DELETE SET NULL;

ALTER TABLE staff_access_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_access_profiles FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'staff_access_profiles' AND policyname = 'org_isolation_staff_access_profiles') THEN
    CREATE POLICY org_isolation_staff_access_profiles ON staff_access_profiles
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 8. Tenant-RLS Table #36: member_erasure_requests (Stage A; NEEDS_LEGAL_REVIEW)
CREATE TABLE IF NOT EXISTS member_erasure_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id         uuid REFERENCES members(id) ON DELETE SET NULL,
  requested_by_name text NOT NULL,
  reason            text,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_review', 'completed', 'rejected')),
  operation_id      text NOT NULL UNIQUE,
  notes             text,
  handled_by        uuid REFERENCES users(id),
  requested_at      timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz
);
CREATE INDEX IF NOT EXISTS idx_erasure_org_status
  ON member_erasure_requests(organization_id, status, requested_at DESC);

ALTER TABLE member_erasure_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_erasure_requests FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'member_erasure_requests' AND policyname = 'org_isolation_member_erasure_requests') THEN
    CREATE POLICY org_isolation_member_erasure_requests ON member_erasure_requests
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 9. Tenant-RLS Table #37: org_usage_events (P1 cost-to-serve metering)
CREATE TABLE IF NOT EXISTS org_usage_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_type      text NOT NULL CHECK (event_type IN ('sms_sent', 'storage_bytes', 'api_request', 'db_ms')),
  quantity        bigint NOT NULL,
  metadata_json   jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_events_org_time
  ON org_usage_events(organization_id, recorded_at DESC);

ALTER TABLE org_usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_usage_events FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'org_usage_events' AND policyname = 'org_isolation_org_usage_events') THEN
    CREATE POLICY org_isolation_org_usage_events ON org_usage_events
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 10. Tenant-RLS Table #38: org_usage_monthly_rollup (P1 cost-to-serve rollup)
CREATE TABLE IF NOT EXISTS org_usage_monthly_rollup (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  period_month              text NOT NULL, -- YYYY-MM
  sms_sent                  bigint NOT NULL DEFAULT 0,
  storage_bytes_peak        bigint NOT NULL DEFAULT 0,
  api_requests              bigint NOT NULL DEFAULT 0,
  db_ms                     bigint NOT NULL DEFAULT 0,
  revenue_centavos          bigint NOT NULL DEFAULT 0,
  estimated_cost_centavos   bigint NOT NULL DEFAULT 0,
  cost_to_price_pct         numeric(6,2) NOT NULL DEFAULT 0,
  flagged_high_cost         boolean NOT NULL DEFAULT false,
  computed_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, period_month)
);

ALTER TABLE org_usage_monthly_rollup ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_usage_monthly_rollup FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'org_usage_monthly_rollup' AND policyname = 'org_isolation_org_usage_monthly_rollup') THEN
    CREATE POLICY org_isolation_org_usage_monthly_rollup ON org_usage_monthly_rollup
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 11. Platform configs for v4 policies (all editable via Super Admin)
INSERT INTO platform_configs (config_key, category, description, value_json, version)
VALUES
  (
    'subscriptions.policy',
    'subscriptions',
    'Global trial, grace period, reverse trial, notice window, and annual discount policy',
    '{"defaultTrialDays":30,"graceDays":7,"reverseTrialEnabled":true,"reverseTrialBranchCap":2,"trialSmsCap":20,"priceChangeNoticeDays":60,"annualMonthsFree":2,"memberSoftGracePct":10,"storageGracePct":5}'::jsonb,
    1
  ),
  (
    'billing.nudges',
    'subscriptions',
    'Frequency caps and enablement flags for annual savings billing nudges',
    '{"enabled":true,"cooldownDays":14,"maxPerMonth":3,"triggers":{"trial_day_20":true,"third_monthly_payment":true,"renewal_recovered":true,"monthly_receipt":true,"annual_renewal_30d":true,"annual_renewal_7d":true}}'::jsonb,
    1
  ),
  (
    'cost_to_serve.unit_costs',
    'analytics',
    'Configurable PHP centavos unit costs for cost-to-serve margin flags (ASSUMED defaults)',
    '{"smsCentavosPerMessage":65,"storageCentavosPerGbMonth":250,"apiCentavosPer10kRequests":50,"dbCentavosPerHour":100,"highCostAlertPct":40}'::jsonb,
    1
  )
ON CONFLICT (config_key) DO NOTHING;

-- Update storage.thresholds to include v4 grace buffer
UPDATE platform_configs
   SET value_json = '{"warningPct":80,"criticalPct":100,"graceBufferPct":5,"blockUploadsOnCritical":true}'::jsonb
 WHERE config_key = 'storage.thresholds';

-- 12. Grants for least-privilege app role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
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
END
$$;
