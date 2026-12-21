-- ============================================================================
-- GYMPULSE — MIGRATION 0008: COMPLETE PLATFORM MODULES (M5)
-- 1. Organization Relationships & Scoped Parent Reporting (ENABLE + FORCE RLS)
-- 2. Configurable Subscriptions, Entitlements & Billing Records (FORCE RLS)
-- 3. Configurable GymRank Scoring & Consistency V2 Leaderboard
-- 4. Learning Center CMS Guides (with clearly labeled video placeholders)
-- 5. Storage Controlled Deletion Requests (retention-safe workflow)
-- 6. Support Tickets (ENABLE + FORCE RLS)
-- 7. Analytics Performance Indexes
-- Standard PostgreSQL 16+ portable DDL. Zero invented commercial prices/quotas.
-- ============================================================================

-- 1. Organization Relationships & Scoped Parent Reporting
CREATE TABLE IF NOT EXISTS organization_relationships (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_org_id     uuid NOT NULL REFERENCES organizations(id),
  child_org_id      uuid NOT NULL REFERENCES organizations(id),
  brand_id          uuid REFERENCES brands(id) ON DELETE SET NULL,
  relationship_type text NOT NULL CHECK (relationship_type IN (
    'brand_affiliation',
    'franchise',
    'company_owned',
    'independent_franchise',
    'management',
    'reporting'
  )),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  requested_by      uuid REFERENCES users(id),
  approved_by       uuid REFERENCES users(id),
  approved_at       timestamptz,
  revoked_by        uuid REFERENCES users(id),
  revoked_at        timestamptz,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_org_id <> child_org_id),
  UNIQUE (parent_org_id, child_org_id, relationship_type)
);

CREATE INDEX IF NOT EXISTS idx_org_rel_parent ON organization_relationships(parent_org_id, status);
CREATE INDEX IF NOT EXISTS idx_org_rel_child ON organization_relationships(child_org_id, status);

ALTER TABLE organization_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_relationships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation_relationships ON organization_relationships;
CREATE POLICY org_isolation_relationships ON organization_relationships
  USING (
    parent_org_id = app_current_org_id()
    OR child_org_id = app_current_org_id()
    OR app_is_super_admin()
  )
  WITH CHECK (
    parent_org_id = app_current_org_id()
    OR child_org_id = app_current_org_id()
    OR app_is_super_admin()
  );

CREATE TABLE IF NOT EXISTS reporting_permissions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  relationship_id      uuid NOT NULL UNIQUE REFERENCES organization_relationships(id) ON DELETE CASCADE,
  parent_org_id        uuid NOT NULL REFERENCES organizations(id),
  child_org_id         uuid NOT NULL REFERENCES organizations(id),
  allowed_scopes_json  jsonb NOT NULL DEFAULT '["attendance_aggregate","member_counts"]'::jsonb,
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  granted_by           uuid REFERENCES users(id),
  revoked_by           uuid REFERENCES users(id),
  revoked_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rep_perm_parent ON reporting_permissions(parent_org_id, child_org_id, status);

ALTER TABLE reporting_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reporting_permissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation_reporting_permissions ON reporting_permissions;
CREATE POLICY org_isolation_reporting_permissions ON reporting_permissions
  USING (
    parent_org_id = app_current_org_id()
    OR child_org_id = app_current_org_id()
    OR app_is_super_admin()
  )
  WITH CHECK (
    parent_org_id = app_current_org_id()
    OR child_org_id = app_current_org_id()
    OR app_is_super_admin()
  );

-- Narrow SECURITY DEFINER function: returns ONLY approved aggregate KPIs for a child org.
-- Returns 0 rows when relationship or reporting permission is missing/revoked.
-- Financial columns return NULL unless 'finance_summary' is explicitly in allowed_scopes_json.
CREATE OR REPLACE FUNCTION parent_reporting_get_child_aggregate(
  p_parent_org_id uuid,
  p_child_org_id uuid,
  p_from_date date,
  p_to_date date
)
RETURNS TABLE(
  relationship_id uuid,
  child_org_id uuid,
  child_org_name text,
  currency_code text,
  allowed_scopes_json jsonb,
  active_members bigint,
  unique_visitors bigint,
  valid_visits bigint,
  gross_revenue_centavos bigint,
  refunds_centavos bigint,
  net_revenue_centavos bigint,
  operating_expenses_centavos bigint,
  operating_profit_centavos bigint
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  WITH auth_rel AS (
    SELECT
      r.id AS relationship_id,
      r.child_org_id,
      o.name AS child_org_name,
      o.default_timezone,
      trim(o.currency_code) AS currency_code,
      rp.allowed_scopes_json
    FROM organization_relationships r
    JOIN reporting_permissions rp ON rp.relationship_id = r.id
    JOIN organizations o ON o.id = r.child_org_id
    WHERE r.parent_org_id = p_parent_org_id
      AND r.child_org_id = p_child_org_id
      AND r.status = 'active'
      AND rp.status = 'active'
      AND o.status = 'active'
    LIMIT 1
  ),
  mem_agg AS (
    SELECT count(*)::bigint AS active_members
    FROM members m
    JOIN auth_rel ar ON ar.child_org_id = m.organization_id
    WHERE m.status = 'active'
  ),
  att_agg AS (
    SELECT
      count(DISTINCT a.member_id)::bigint AS unique_visitors,
      count(*)::bigint AS valid_visits
    FROM attendance_sessions a
    JOIN auth_rel ar ON ar.child_org_id = a.organization_id
    WHERE a.sync_status = 'accepted'
      AND a.status <> 'cancelled'
      AND a.is_test_record = false
      AND (a.check_in_at AT TIME ZONE ar.default_timezone)::date BETWEEN p_from_date AND p_to_date
  ),
  fin_pay AS (
    SELECT COALESCE(sum(p.amount_centavos), 0)::bigint AS gross
    FROM member_payments p
    JOIN auth_rel ar ON ar.child_org_id = p.organization_id
    WHERE p.status = 'confirmed'
      AND (p.paid_at AT TIME ZONE ar.default_timezone)::date BETWEEN p_from_date AND p_to_date
  ),
  fin_ref AS (
    SELECT COALESCE(sum(rf.amount_centavos), 0)::bigint AS refunds
    FROM member_refunds rf
    JOIN auth_rel ar ON ar.child_org_id = rf.organization_id
    WHERE (rf.refunded_at AT TIME ZONE ar.default_timezone)::date BETWEEN p_from_date AND p_to_date
  ),
  fin_exp AS (
    SELECT COALESCE(sum(e.amount_centavos), 0)::bigint AS expenses
    FROM operating_expenses e
    JOIN auth_rel ar ON ar.child_org_id = e.organization_id
    WHERE e.expense_date BETWEEN p_from_date AND p_to_date
  )
  SELECT
    ar.relationship_id,
    ar.child_org_id,
    ar.child_org_name,
    ar.currency_code,
    ar.allowed_scopes_json,
    CASE WHEN ar.allowed_scopes_json ? 'member_counts' THEN ma.active_members ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'attendance_aggregate' THEN aa.unique_visitors ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'attendance_aggregate' THEN aa.valid_visits ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'finance_summary' THEN fp.gross ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'finance_summary' THEN fr.refunds ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'finance_summary' THEN (fp.gross - fr.refunds) ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'finance_summary' THEN fe.expenses ELSE NULL END,
    CASE WHEN ar.allowed_scopes_json ? 'finance_summary' THEN (fp.gross - fr.refunds - fe.expenses) ELSE NULL END
  FROM auth_rel ar
  CROSS JOIN mem_agg ma
  CROSS JOIN att_agg aa
  CROSS JOIN fin_pay fp
  CROSS JOIN fin_ref fr
  CROSS JOIN fin_exp fe;
$$;

-- 2. Configurable SaaS Subscriptions & Feature Entitlements (NO invented prices/quotas)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text NOT NULL UNIQUE,
  name                   text NOT NULL,
  description            text,
  monthly_price_centavos bigint CHECK (monthly_price_centavos IS NULL OR monthly_price_centavos >= 0),
  annual_price_centavos  bigint CHECK (annual_price_centavos IS NULL OR annual_price_centavos >= 0),
  currency_code          char(3) NOT NULL DEFAULT 'PHP',
  max_branches           integer CHECK (max_branches IS NULL OR max_branches >= 1),
  max_staff              integer CHECK (max_staff IS NULL OR max_staff >= 1),
  max_storage_mb         integer CHECK (max_storage_mb IS NULL OR max_storage_mb >= 10),
  entitlements_json      jsonb NOT NULL DEFAULT '{}'::jsonb,
  trial_days             integer NOT NULL DEFAULT 30 CHECK (trial_days >= 0),
  is_proposed_default    boolean NOT NULL DEFAULT true,
  status                 record_status_enum NOT NULL DEFAULT 'active',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

INSERT INTO subscription_plans (code, name, description, monthly_price_centavos, annual_price_centavos, max_branches, max_staff, max_storage_mb, entitlements_json, trial_days, is_proposed_default)
VALUES
  ('local', 'Local', 'Proposed tier for independent single-location gyms (prices & quotas configurable by Super Admin).', NULL, NULL, NULL, NULL, NULL, '{"analytics":true,"gymrank":true,"parent_reporting":true,"offline_sync":true,"sms_reminders":true,"kiosk_qr":true}'::jsonb, 30, true),
  ('growth', 'Growth', 'Proposed tier for growing multi-branch gyms (prices & quotas configurable by Super Admin).', NULL, NULL, NULL, NULL, NULL, '{"analytics":true,"gymrank":true,"parent_reporting":true,"offline_sync":true,"sms_reminders":true,"kiosk_qr":true}'::jsonb, 30, true),
  ('network', 'Network', 'Proposed tier for established gym chains and franchise networks (prices & quotas configurable).', NULL, NULL, NULL, NULL, NULL, '{"analytics":true,"gymrank":true,"parent_reporting":true,"offline_sync":true,"sms_reminders":true,"kiosk_qr":true}'::jsonb, 30, true),
  ('global', 'Global', 'Proposed tier for large and international fitness organizations (prices & quotas configurable).', NULL, NULL, NULL, NULL, NULL, '{"analytics":true,"gymrank":true,"parent_reporting":true,"offline_sync":true,"sms_reminders":true,"kiosk_qr":true}'::jsonb, 30, true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_subscriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          uuid NOT NULL UNIQUE REFERENCES organizations(id),
  plan_id                  uuid NOT NULL REFERENCES subscription_plans(id),
  status                   text NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing', 'active', 'grace', 'past_due', 'expired', 'cancelled')),
  billing_period           text NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly', 'annual')),
  trial_ends_at            timestamptz,
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  grace_ends_at            timestamptz,
  auto_renew               boolean NOT NULL DEFAULT false,
  override_quotas_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  override_entitlements_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by               uuid REFERENCES users(id),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE organization_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation_org_subscriptions ON organization_subscriptions;
CREATE POLICY org_isolation_org_subscriptions ON organization_subscriptions
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE IF NOT EXISTS subscription_billing_records (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  subscription_id   uuid NOT NULL REFERENCES organization_subscriptions(id),
  record_type       text NOT NULL CHECK (record_type IN ('invoice', 'payment', 'credit', 'failed_payment', 'adjustment')),
  amount_centavos   bigint NOT NULL,
  currency_code     char(3) NOT NULL DEFAULT 'PHP',
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'voided')),
  provider_name     text NOT NULL DEFAULT 'manual_placeholder',
  external_ref      text,
  notes             text,
  recorded_by       uuid REFERENCES users(id),
  recorded_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_billing_org ON subscription_billing_records(organization_id, recorded_at DESC);

ALTER TABLE subscription_billing_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_billing_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation_sub_billing ON subscription_billing_records;
CREATE POLICY org_isolation_sub_billing ON subscription_billing_records
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- 3. Configurable GymRank Scoring Config & V2 Leaderboard (adds consistency metric)
CREATE TABLE IF NOT EXISTS gymrank_configs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_key            text NOT NULL UNIQUE DEFAULT 'default',
  weights_json          jsonb NOT NULL DEFAULT '{"visits":0.4,"unique_members":0.3,"engagement":0.15,"consistency":0.15}'::jsonb,
  min_valid_visits      integer NOT NULL DEFAULT 0 CHECK (min_valid_visits >= 0),
  min_active_members    integer NOT NULL DEFAULT 0 CHECK (min_active_members >= 0),
  tie_breaker_order_json jsonb NOT NULL DEFAULT '["valid_visits","unique_visitors","consistency_pct","name"]'::jsonb,
  require_verified_only boolean NOT NULL DEFAULT false,
  is_proposed_default   boolean NOT NULL DEFAULT true,
  updated_by            uuid REFERENCES users(id),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

INSERT INTO gymrank_configs (config_key, is_proposed_default)
VALUES ('default', true)
ON CONFLICT (config_key) DO NOTHING;

CREATE OR REPLACE FUNCTION gymrank_compute_leaderboard_v2(p_since timestamptz)
RETURNS TABLE(
  organization_id uuid,
  name text,
  slug text,
  branding_json jsonb,
  logo_file_id uuid,
  gymrank_verified boolean,
  unique_visitors bigint,
  valid_visits bigint,
  active_memberships bigint,
  active_days_count bigint
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    o.id AS organization_id,
    o.name,
    o.slug::text,
    COALESCE(o.branding_json, '{}'::jsonb) AS branding_json,
    o.logo_file_id,
    o.gymrank_verified,
    COALESCE(att.unique_visitors, 0)::bigint AS unique_visitors,
    COALESCE(att.valid_visits, 0)::bigint AS valid_visits,
    COALESCE(mem.active_memberships, 0)::bigint AS active_memberships,
    COALESCE(att.active_days_count, 0)::bigint AS active_days_count
  FROM organizations o
  LEFT JOIN (
    SELECT
      a.organization_id,
      count(DISTINCT a.member_id) AS unique_visitors,
      count(*) AS valid_visits,
      count(DISTINCT (a.check_in_at AT TIME ZONE COALESCE(org_tz.default_timezone, 'Asia/Manila'))::date) AS active_days_count
    FROM attendance_sessions a
    JOIN organizations org_tz ON org_tz.id = a.organization_id
    WHERE a.sync_status = 'accepted'
      AND a.status <> 'cancelled'
      AND a.is_test_record = false
      AND a.check_in_at >= p_since
    GROUP BY a.organization_id
  ) att ON att.organization_id = o.id
  LEFT JOIN (
    SELECT
      mm.organization_id,
      count(*) AS active_memberships
    FROM member_memberships mm
    WHERE mm.status IN ('active', 'grace')
    GROUP BY mm.organization_id
  ) mem ON mem.organization_id = o.id
  WHERE o.status = 'active'
    AND o.gymrank_opt_in = true
    AND o.gymrank_disqualified = false;
$$;

-- 4. Learning Center CMS Guides
CREATE TABLE IF NOT EXISTS learning_guides (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                    text NOT NULL UNIQUE,
  kind                    text NOT NULL CHECK (kind IN ('tutorial', 'recommendation', 'operational_alert', 'faq', 'troubleshooting')),
  module_key              text NOT NULL DEFAULT 'general',
  title                   text NOT NULL,
  summary                 text NOT NULL,
  steps_json              jsonb NOT NULL DEFAULT '[]'::jsonb,
  video_placeholder_label text,
  app_version             text NOT NULL DEFAULT 'v0.2',
  sort_order              integer NOT NULL DEFAULT 100,
  is_published            boolean NOT NULL DEFAULT true,
  created_by              uuid REFERENCES users(id),
  updated_by              uuid REFERENCES users(id),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

INSERT INTO learning_guides (slug, kind, module_key, title, summary, steps_json, video_placeholder_label, app_version, sort_order)
VALUES
  (
    'guide-onboarding',
    'tutorial',
    'onboarding',
    'Getting Started: First Gym Setup',
    'Complete these core steps so your front desk, self-service kiosk QR, and reports are ready for daily operations.',
    '["Complete your Gym Profile (contact info, timezone, walk-in rate, and GymRank branding).","Configure your branch operating hours and print your Branch Entrance QR poster.","Create membership plans (daily, weekly, monthly, quarterly, annual, or custom).","Confirm accepted manual payment methods (cash, GCash, bank transfer).","Register your first member (assigns a permanent Gym ID like GYM-000001).","Issue a Digital Gym ID with random revocable QR token.","Perform an explicit QR or manual check-in and check-out.","Review Owner Insights & Analytics (unique visitors vs total sessions and operating profit)."]'::jsonb,
    'Video walkthrough placeholder — administrator can attach hosted video later.',
    'v0.2',
    10
  ),
  (
    'guide-kiosk-qr',
    'tutorial',
    'attendance',
    'Setting Up the Branch Entrance QR Kiosk',
    'Allow walk-ins and returning members to scan once at the door to check in, pick a plan, and check out.',
    '["Open Attendance & QR and click Show Entrance QR.","Download or print the poster and place it at your front desk.","When a new visitor scans, they receive a stable Gym ID and pending front-desk payment entry.","Confirm payment under Payments & Finance after actually receiving funds.","Rotate the branch kiosk token immediately if a printed poster is replaced or exposed."]'::jsonb,
    'Video walkthrough placeholder — kiosk self-check-in demo.',
    'v0.2',
    20
  ),
  (
    'guide-offline',
    'tutorial',
    'attendance',
    'Using Offline Check-In Safely',
    'Keep front-desk check-ins running during Wi-Fi outages without creating duplicate records.',
    '["Use Offline Mode on the Attendance screen when connectivity drops.","Every queued scan receives a unique idempotency key and device timestamp.","Tap Sync Now once reconnected — double syncing never duplicates attendance.","Approve or reject flagged items in the Manager Review Queue."]'::jsonb,
    NULL,
    'v0.2',
    30
  ),
  (
    'trouble-validation',
    'troubleshooting',
    'staff',
    'Troubleshooting Staff Invite & Password Errors',
    'All staff, owner, and Super Admin login accounts require strong passwords with at least 10 characters, including both a letter and a number.',
    '["Use the eye icon to verify your password has 10+ characters, at least one letter, and at least one number.","Verify the email is not already assigned to another active membership in the same org.","Assign at least one branch or check All Branches for Managers and Staff."]'::jsonb,
    NULL,
    'v0.2',
    40
  ),
  (
    'faq-gymid',
    'faq',
    'members',
    'Does a Member''s Gym ID Change When They Edit Their Name?',
    'No. A member''s human-readable Gym ID (e.g., GYM-000001) and internal UUID stay permanent across name corrections, plan renewals, and QR regenerations. All profile edits are recorded in audit history.',
    '[]'::jsonb,
    NULL,
    'v0.2',
    50
  ),
  (
    'rec-sms-consent',
    'recommendation',
    'notifications',
    'Collect SMS Consent at Registration',
    'Always record explicit member consent before enabling expiry reminders. Frozen and opted-out members are skipped automatically. Current environment runs MockSmsProvider (₱0 spend).',
    '[]'::jsonb,
    NULL,
    'v0.2',
    60
  ),
  (
    'alert-receipt-label',
    'operational_alert',
    'finance',
    'Payment Records Are Not Official Tax Receipts',
    'Generated payment acknowledgements are labeled "Payment Record / Acknowledgement (Not an Official Receipt)" until Philippine BIR compliance review is complete.',
    '[]'::jsonb,
    NULL,
    'v0.2',
    70
  )
ON CONFLICT (slug) DO NOTHING;

-- 5. Storage Controlled Deletion Workflow Requests
CREATE TABLE IF NOT EXISTS deletion_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid REFERENCES organizations(id),
  target_type          text NOT NULL CHECK (target_type IN ('safe_temp_files', 'orphaned_files', 'expired_exports', 'protected_ledger_blocked')),
  status               text NOT NULL DEFAULT 'identified' CHECK (status IN ('identified', 'analyzed', 'approved', 'executed', 'rejected', 'blocked_retention')),
  candidate_count      integer NOT NULL DEFAULT 0 CHECK (candidate_count >= 0),
  reclaimable_bytes    bigint NOT NULL DEFAULT 0 CHECK (reclaimable_bytes >= 0),
  retention_check_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  verification_json    jsonb,
  reason               text NOT NULL,
  requested_by         uuid REFERENCES users(id),
  approved_by          uuid REFERENCES users(id),
  approved_at          timestamptz,
  executed_by          uuid REFERENCES users(id),
  executed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deletion_requests_status ON deletion_requests(status, created_at DESC);

-- 6. Support Tickets (ENABLE + FORCE RLS)
CREATE TABLE IF NOT EXISTS support_tickets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  branch_id           uuid,
  created_by_user_id  uuid NOT NULL REFERENCES users(id),
  subject             text NOT NULL,
  category            text NOT NULL DEFAULT 'general',
  priority            text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  description         text NOT NULL,
  resolution_note     text,
  assigned_to_user_id uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_org ON support_tickets(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, created_at DESC);

ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation_support_tickets ON support_tickets;
CREATE POLICY org_isolation_support_tickets ON support_tickets
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- 7. Analytics Performance Indexes
CREATE INDEX IF NOT EXISTS idx_attendance_analytics_valid
  ON attendance_sessions(organization_id, check_in_at DESC)
  WHERE sync_status = 'accepted' AND status <> 'cancelled' AND is_test_record = false;

CREATE INDEX IF NOT EXISTS idx_payments_analytics_confirmed
  ON member_payments(organization_id, status, paid_at DESC);

CREATE INDEX IF NOT EXISTS idx_memberships_analytics_plan
  ON member_memberships(organization_id, plan_id, status);

-- 8. Least-Privilege Grants for `gympulse_app`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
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

    -- Never allow destructive DELETE of financial/billing/audit/deletion records from app role
    REVOKE DELETE ON
      organization_relationships,
      reporting_permissions,
      subscription_plans,
      organization_subscriptions,
      subscription_billing_records,
      gymrank_configs,
      deletion_requests,
      support_tickets
    FROM gympulse_app;

    GRANT EXECUTE ON FUNCTION parent_reporting_get_child_aggregate(uuid, uuid, date, date) TO gympulse_app;
    GRANT EXECUTE ON FUNCTION gymrank_compute_leaderboard_v2(timestamptz) TO gympulse_app;
  END IF;
END
$$;
