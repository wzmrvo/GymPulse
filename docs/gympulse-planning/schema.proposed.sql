-- ============================================================================
-- GYMPULSE — PROPOSED POSTGRESQL 16+ SCHEMA (M1–M4 FULL + LATER PHASES OUTLINE)
-- ============================================================================
-- STATUS: PROPOSED ONLY — DO NOT EXECUTE WITHOUT OWNER APPROVAL OF BLOCKING
--         DECISIONS (D-001, D-002, D-003, D-004, D-006, D-034, D-042).
-- CONVENTIONS:
--   * Standard PostgreSQL 16+ DDL (portable: Local / Neon / AWS RDS).
--   * Every tenant table has organization_id UUID NOT NULL + UNIQUE(organization_id, id).
--   * Every branch-specific table has branch_id UUID NOT NULL + composite FK
--     (organization_id, branch_id) REFERENCES branches(organization_id, id).
--   * Every tenant table has ENABLE + FORCE ROW LEVEL SECURITY + CREATE POLICY.
--   * Runtime app connects as non-superuser role `gympulse_app` (NO BYPASSRLS).
--   * Money is stored in integer minor units (*_centavos BIGINT), never FLOAT.
--   * Zero member passwords/login columns (R11). Zero raw card columns (R24).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- Application runtime role (created/managed by deployment bootstrap)
-- CREATE ROLE gympulse_app NOINHERIT LOGIN PASSWORD '...'; -- NOBYPASSRLS default

-- ============================================================================
-- 1. SESSION CONTEXT HELPERS (SET LOCAL PER TRANSACTION BY BACKEND)
-- ============================================================================

CREATE OR REPLACE FUNCTION app_current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(current_setting('app.is_super_admin', true), 'false')::boolean;
$$;

-- ============================================================================
-- 2. ENUMS (M1–M4 + OUTLINE HOOKS)
-- ============================================================================

CREATE TYPE user_role_enum AS ENUM (
  'owner',
  'branch_manager',
  'staff',
  'super_admin'
  -- Post-MVP: 'parent_brand_admin', 'support'
);

CREATE TYPE record_status_enum AS ENUM ('active', 'archived', 'suspended');
CREATE TYPE branch_request_status_enum AS ENUM ('pending', 'approved', 'rejected', 'cancelled');
CREATE TYPE qr_token_status_enum AS ENUM ('active', 'revoked', 'expired');
CREATE TYPE plan_duration_enum AS ENUM ('daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom');
CREATE TYPE branch_access_scope_enum AS ENUM ('single', 'selected', 'all');
CREATE TYPE membership_status_enum AS ENUM ('pending', 'active', 'frozen', 'grace', 'expired', 'cancelled');
CREATE TYPE freeze_status_enum AS ENUM ('scheduled', 'active', 'ended', 'cancelled');
CREATE TYPE attendance_status_enum AS ENUM ('checked_in', 'checked_out', 'unfinished', 'cancelled');
CREATE TYPE sync_status_enum AS ENUM ('accepted', 'rejected', 'needs_review');
CREATE TYPE payment_method_enum AS ENUM ('cash', 'gcash', 'bank_transfer', 'other_manual');
CREATE TYPE payment_purpose_enum AS ENUM ('membership', 'walk_in', 'freeze_fee', 'other');
CREATE TYPE payment_status_enum AS ENUM ('pending', 'confirmed', 'voided');
CREATE TYPE notification_status_enum AS ENUM ('queued', 'sending', 'sent', 'failed', 'retrying', 'suppressed', 'cancelled');
CREATE TYPE retention_class_enum AS ENUM ('safe_temp', 'conditional', 'protected');
CREATE TYPE malware_scan_enum AS ENUM ('pending', 'clean', 'quarantined', 'skipped_dev');

-- Post-MVP outline enums
CREATE TYPE relationship_type_enum AS ENUM (
  'parent_company', 'brand', 'franchise', 'licensee', 'management', 'reporting'
); -- Candidate types; NOT final (R7 / D-004)
CREATE TYPE subscription_status_enum AS ENUM (
  'trial', 'active', 'renewal', 'upgrade', 'downgrade',
  'past_due', 'grace', 'suspension', 'cancellation', 'reactivation'
); -- R33
CREATE TYPE deletion_stage_enum AS ENUM (
  'detected', 'analyzed', 'in_review', 'approved', 'deleted', 'verified', 'rejected'
); -- R35

-- ============================================================================
-- 3. PLATFORM / GLOBAL TABLES (NO TENANT OWNERSHIP)
-- ============================================================================

-- Brands are optional affiliation labels ONLY; never merge tenants or imply ownership (R5).
CREATE TABLE brands (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  slug              citext NOT NULL UNIQUE,
  logo_object_key   text,
  status            record_status_enum NOT NULL DEFAULT 'active',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Staff / Owner / Super Admin login accounts ONLY (members have NO login — R11).
CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               citext NOT NULL UNIQUE,
  password_hash       text NOT NULL,
  full_name           text NOT NULL,
  phone_e164          text,
  is_platform_admin   boolean NOT NULL DEFAULT false,
  mfa_enabled         boolean NOT NULL DEFAULT false,
  mfa_secret_enc      text,
  status              record_status_enum NOT NULL DEFAULT 'active',
  last_login_at       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 4. M1 FOUNDATION — TENANTS, BRANCHES, AUTH, ROLES, AUDIT
-- ============================================================================

CREATE TABLE organizations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text NOT NULL,
  slug                  citext NOT NULL UNIQUE,
  brand_id              uuid REFERENCES brands(id) ON DELETE SET NULL,
  owner_display_name    text NOT NULL,
  contact_email         citext,
  contact_phone         text,
  address_text          text,
  logo_object_key       text,
  branding_json         jsonb NOT NULL DEFAULT '{}'::jsonb,
  walk_in_rate_centavos bigint CHECK (walk_in_rate_centavos IS NULL OR walk_in_rate_centavos >= 0),
  payment_methods_json  jsonb NOT NULL DEFAULT '["cash","gcash","bank_transfer"]'::jsonb,
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  default_timezone      text NOT NULL DEFAULT 'Asia/Manila',
  -- Configurable placeholders (R22 / ASM-06, ASM-10, ASM-11) — NOT final hardcoded values
  policy_config_json    jsonb NOT NULL DEFAULT '{
    "freeze": {"min_days": 7, "max_days_per_term": 30, "max_freezes_per_term": 2, "fee_centavos": 0, "allow_monthly_plus": true},
    "offline": {"clock_drift_review_minutes": 15, "max_age_review_hours": 24},
    "attendance": {"stale_session_hours": 12},
    "sms": {"enabled": false, "steps_days_before": [7, 3, 0], "send_window_local": "09:00-18:00"}
  }'::jsonb,
  feature_flags_json    jsonb NOT NULL DEFAULT '{}'::jsonb, -- Simple MVP flags (Section 5)
  status                record_status_enum NOT NULL DEFAULT 'active',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_organizations ON organizations
  USING (id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (id = app_current_org_id() OR app_is_super_admin());

-- Sessions bound to verified user_id and (for non-super-admins) verified organization_id.
CREATE TABLE sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id   uuid REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash        text NOT NULL UNIQUE,
  csrf_token_hash   text,
  ip_address        inet,
  user_agent        text,
  expires_at        timestamptz NOT NULL,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_expires ON sessions(expires_at) WHERE revoked_at IS NULL;

CREATE TABLE branches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  name              text NOT NULL,
  code              text NOT NULL,
  is_main           boolean NOT NULL DEFAULT false, -- Organization owns all branches (R3)
  address_text      text,
  contact_phone     text,
  operating_hours   jsonb NOT NULL DEFAULT '{}'::jsonb,
  timezone          text NOT NULL DEFAULT 'Asia/Manila',
  status            record_status_enum NOT NULL DEFAULT 'active',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, code)
);
-- Exactly one designated Main Branch per organization (R3)
CREATE UNIQUE INDEX idx_branches_one_main_per_org
  ON branches(organization_id) WHERE is_main = true;

ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_branches ON branches
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Verified branch addition workflow — prevents attaching by name search (R10, ASM-16).
CREATE TABLE branch_addition_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  requested_by_user_id  uuid NOT NULL REFERENCES users(id),
  proposed_name         text NOT NULL,
  proposed_code         text NOT NULL,
  proposed_address      text,
  proposed_timezone     text NOT NULL DEFAULT 'Asia/Manila',
  verification_note     text,
  status                branch_request_status_enum NOT NULL DEFAULT 'pending',
  reviewed_by_user_id   uuid REFERENCES users(id),
  reviewed_at           timestamptz,
  review_note           text,
  created_branch_id     uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, created_branch_id) REFERENCES branches(organization_id, id)
);

ALTER TABLE branch_addition_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE branch_addition_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_branch_requests ON branch_addition_requests
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE organization_memberships (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  user_id           uuid NOT NULL REFERENCES users(id),
  role              user_role_enum NOT NULL CHECK (role <> 'super_admin'),
  -- Granular staff flags: e.g., {"can_register_member":true,"can_scan":true,"can_record_payment":false}
  capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  all_branches      boolean NOT NULL DEFAULT false,
  status            record_status_enum NOT NULL DEFAULT 'active',
  invited_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, user_id)
);

ALTER TABLE organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_org_memberships ON organization_memberships
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE staff_branch_assignments (
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  org_membership_id   uuid NOT NULL,
  branch_id           uuid NOT NULL,
  assigned_by         uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, org_membership_id, branch_id),
  FOREIGN KEY (organization_id, org_membership_id) REFERENCES organization_memberships(organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);

ALTER TABLE staff_branch_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_branch_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_staff_branches ON staff_branch_assignments
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Append-only audit log for sensitive actions & Super Admin access (R34, R39).
CREATE TABLE audit_logs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid REFERENCES organizations(id),
  branch_id           uuid,
  is_platform_event   boolean NOT NULL DEFAULT false,
  actor_user_id       uuid REFERENCES users(id),
  actor_role          text NOT NULL,
  action              text NOT NULL,
  entity_type         text NOT NULL,
  entity_id           text,
  reason              text, -- Mandatory for corrections, back-dated freezes, Super Admin views
  before_json         jsonb, -- Redacted: no secrets/passwords/raw phone numbers
  after_json          jsonb,
  request_id          text,
  ip_address          inet,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (is_platform_event = true OR organization_id IS NOT NULL),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);
CREATE INDEX idx_audit_org_time ON audit_logs(organization_id, created_at DESC);
CREATE INDEX idx_audit_entity ON audit_logs(organization_id, entity_type, entity_id, created_at DESC);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_audit_logs ON audit_logs
  USING (
    (organization_id = app_current_org_id() AND is_platform_event = false)
    OR app_is_super_admin()
  )
  WITH CHECK (
    (organization_id = app_current_org_id() AND is_platform_event = false)
    OR app_is_super_admin()
  );

-- ============================================================================
-- 5. STORAGE METADATA (SHARED ACROSS M2–M4 & POST-MVP STORAGE CONTROL CENTER)
-- ============================================================================

CREATE TABLE stored_files (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  branch_id           uuid, -- NULL = org-level asset (e.g., org logo)
  object_key          text NOT NULL UNIQUE, -- tenants/{org_id}/branches/{branch_id|org}/{type}/{id}/{uuid}.{ext}
  entity_type         text NOT NULL,        -- member_photo | digital_id_pdf | digital_id_png | expense_receipt | logo | export
  entity_id           uuid,
  mime_type           text NOT NULL,
  size_bytes          bigint NOT NULL CHECK (size_bytes >= 0),
  sha256_hex          char(64) NOT NULL,
  retention_class     retention_class_enum NOT NULL DEFAULT 'conditional',
  malware_scan_status malware_scan_enum NOT NULL DEFAULT 'pending',
  uploaded_by         uuid REFERENCES users(id),
  expires_at          timestamptz,          -- Used for safe_temp cleanup (R35)
  deleted_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);
CREATE INDEX idx_stored_files_org_branch ON stored_files(organization_id, branch_id) WHERE deleted_at IS NULL;

ALTER TABLE stored_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_files FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_stored_files ON stored_files
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- ============================================================================
-- 6. M2 DAILY OPERATIONS — MEMBERS, QR, PLANS, MEMBERSHIPS, FREEZE, ATTENDANCE
-- ============================================================================

CREATE TABLE members (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(), -- Immutable internal member_id (R12)
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  home_branch_id      uuid NOT NULL,
  gym_id              text NOT NULL, -- Human-readable stable ID, e.g., IH-000125; NOT a secret (R12, R13)
  full_name           text NOT NULL,
  normalized_name     text NOT NULL, -- Lowercase/trimmed for duplicate-name warning (R14)
  phone_e164          text,          -- Optional; NEVER write to general logs (R27)
  photo_file_id       uuid,
  sms_consent         boolean NOT NULL DEFAULT false,
  sms_consent_at      timestamptz,
  sms_consent_source  text,          -- e.g., "paper_form", "front_desk_verbal_recorded"
  sms_opted_out_at    timestamptz,
  registered_at       timestamptz NOT NULL DEFAULT now(),
  notes               text,
  status              record_status_enum NOT NULL DEFAULT 'active',
  created_by          uuid REFERENCES users(id),
  updated_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, gym_id), -- Independent org namespaces (R14)
  FOREIGN KEY (organization_id, home_branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, photo_file_id) REFERENCES stored_files(organization_id, id)
);
CREATE INDEX idx_members_org_name ON members(organization_id, normalized_name);
CREATE INDEX idx_members_org_status ON members(organization_id, status, registered_at DESC);

ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE members FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_members ON members
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Random CSPRNG tokens stored hashed ONLY; revocable & regenerable (R15, ASM-12).
CREATE TABLE member_qr_tokens (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  member_id         uuid NOT NULL,
  token_hash        char(64) NOT NULL UNIQUE, -- SHA-256 hex of 256-bit random token
  status            qr_token_status_enum NOT NULL DEFAULT 'active',
  issued_at         timestamptz NOT NULL DEFAULT now(),
  issued_by         uuid REFERENCES users(id),
  revoked_at        timestamptz,
  revoked_by        uuid REFERENCES users(id),
  revoke_reason     text,
  last_scanned_at   timestamptz,
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES members(organization_id, id)
);
-- Default 1 active QR token per member (ASM-12; adjustable per D-040)
CREATE UNIQUE INDEX idx_qr_one_active_per_member
  ON member_qr_tokens(organization_id, member_id) WHERE status = 'active';

ALTER TABLE member_qr_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_qr_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_qr_tokens ON member_qr_tokens
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE membership_plans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  name                  text NOT NULL,
  duration_type         plan_duration_enum NOT NULL,
  duration_days         integer CHECK (duration_days IS NULL OR duration_days > 0), -- Required for custom
  price_centavos        bigint NOT NULL CHECK (price_centavos >= 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  grace_days            integer NOT NULL DEFAULT 0 CHECK (grace_days >= 0),
  branch_access_scope   branch_access_scope_enum NOT NULL DEFAULT 'single',
  freeze_allowed        boolean NOT NULL DEFAULT false,
  status                record_status_enum NOT NULL DEFAULT 'active',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);

ALTER TABLE membership_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_plans ON membership_plans
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE membership_plan_branches (
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  plan_id           uuid NOT NULL,
  branch_id         uuid NOT NULL,
  PRIMARY KEY (organization_id, plan_id, branch_id),
  FOREIGN KEY (organization_id, plan_id) REFERENCES membership_plans(organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);

ALTER TABLE membership_plan_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_plan_branches FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_plan_branches ON membership_plan_branches
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE member_memberships (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL, -- Originating branch
  member_id             uuid NOT NULL,
  plan_id               uuid NOT NULL,
  branch_access_scope   branch_access_scope_enum NOT NULL,
  start_date            date NOT NULL,
  original_end_date     date NOT NULL,
  current_end_date      date NOT NULL, -- Shifts forward by actual frozen days (R22)
  grace_end_date        date NOT NULL,
  total_frozen_days     integer NOT NULL DEFAULT 0 CHECK (total_frozen_days >= 0),
  status                membership_status_enum NOT NULL DEFAULT 'active',
  assigned_by           uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (current_end_date >= start_date),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES members(organization_id, id),
  FOREIGN KEY (organization_id, plan_id) REFERENCES membership_plans(organization_id, id)
);
CREATE INDEX idx_member_memberships_expiry
  ON member_memberships(organization_id, status, current_end_date);
CREATE INDEX idx_member_memberships_member
  ON member_memberships(organization_id, member_id, created_at DESC);

ALTER TABLE member_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_member_memberships ON member_memberships
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE member_membership_branches (
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  member_membership_id  uuid NOT NULL,
  branch_id             uuid NOT NULL,
  PRIMARY KEY (organization_id, member_membership_id, branch_id),
  FOREIGN KEY (organization_id, member_membership_id) REFERENCES member_memberships(organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);

ALTER TABLE member_membership_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_membership_branches FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_mm_branches ON member_membership_branches
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Freeze/hold records with full audit history (R22, ASM-06).
CREATE TABLE membership_freezes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  member_membership_id  uuid NOT NULL,
  start_date            date NOT NULL,
  planned_end_date      date NOT NULL,
  actual_end_date       date,
  actual_frozen_days    integer CHECK (actual_frozen_days IS NULL OR actual_frozen_days >= 0),
  old_expiry_date       date NOT NULL,
  new_expiry_date       date,
  is_backdated          boolean NOT NULL DEFAULT false, -- Owner-only + reason required
  reason                text NOT NULL,
  status                freeze_status_enum NOT NULL DEFAULT 'scheduled',
  approved_by           uuid NOT NULL REFERENCES users(id),
  ended_by              uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (planned_end_date >= start_date),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, member_membership_id) REFERENCES member_memberships(organization_id, id)
);
CREATE INDEX idx_freezes_active ON membership_freezes(organization_id, member_membership_id, status);

ALTER TABLE membership_freezes ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_freezes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_freezes ON membership_freezes
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Explicit check-in/check-out & offline sync records (R16–R19, R28–R29).
CREATE TABLE attendance_sessions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  member_id             uuid NOT NULL,
  member_membership_id  uuid,
  qr_token_id           uuid,
  entry_method          text NOT NULL CHECK (entry_method IN ('qr', 'manual_gym_id', 'walk_in')),
  status                attendance_status_enum NOT NULL DEFAULT 'checked_in',
  is_test_record        boolean NOT NULL DEFAULT false, -- Excluded from analytics & GymRank (R30)
  -- Timestamps (R17, R18)
  check_in_at           timestamptz NOT NULL,
  check_out_at          timestamptz,
  device_captured_at    timestamptz,
  server_received_at    timestamptz NOT NULL DEFAULT now(),
  is_offline            boolean NOT NULL DEFAULT false,
  clock_drift_seconds   integer,
  -- Offline sync disposition (R18)
  idempotency_key       text NOT NULL,
  sync_status           sync_status_enum NOT NULL DEFAULT 'accepted',
  sync_reason_code      text,
  reviewed_by           uuid REFERENCES users(id),
  reviewed_at           timestamptz,
  recorded_by_user_id   uuid NOT NULL REFERENCES users(id),
  checkout_by_user_id   uuid REFERENCES users(id),
  duration_minutes      integer GENERATED ALWAYS AS (
    CASE WHEN check_out_at IS NOT NULL
      THEN GREATEST(0, floor(extract(epoch FROM (check_out_at - check_in_at)) / 60)::integer)
    END
  ) STORED,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out_at IS NULL OR check_out_at >= check_in_at),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES members(organization_id, id),
  FOREIGN KEY (organization_id, member_membership_id) REFERENCES member_memberships(organization_id, id),
  FOREIGN KEY (organization_id, qr_token_id) REFERENCES member_qr_tokens(organization_id, id)
);
-- Prevent duplicate active accepted check-in per member (R16)
CREATE UNIQUE INDEX idx_attendance_one_active_checkin
  ON attendance_sessions(organization_id, member_id)
  WHERE status = 'checked_in' AND sync_status = 'accepted';
CREATE INDEX idx_attendance_branch_time
  ON attendance_sessions(organization_id, branch_id, check_in_at DESC);
CREATE INDEX idx_attendance_member_time
  ON attendance_sessions(organization_id, member_id, check_in_at DESC);
CREATE INDEX idx_attendance_review_queue
  ON attendance_sessions(organization_id, branch_id, sync_status)
  WHERE sync_status IN ('needs_review', 'rejected');

ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_attendance ON attendance_sessions
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Preserves full original attendance history on every correction (R16).
CREATE TABLE attendance_corrections (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  attendance_session_id uuid NOT NULL,
  previous_snapshot     jsonb NOT NULL,
  new_snapshot          jsonb NOT NULL,
  reason                text NOT NULL,
  corrected_by_user_id  uuid NOT NULL REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, attendance_session_id) REFERENCES attendance_sessions(organization_id, id)
);

ALTER TABLE attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_corrections FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_attendance_corrections ON attendance_corrections
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- ============================================================================
-- 7. M3 FINANCE (GYM-TO-MEMBER DOMAIN ONLY — R23–R26) & SMS NOTIFICATIONS (R27)
-- ============================================================================

CREATE TABLE member_payments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL, -- Originating branch retained forever (R8, R24)
  member_id             uuid,          -- Nullable for anonymous walk-in payments
  member_membership_id  uuid,
  purpose               payment_purpose_enum NOT NULL,
  payment_method        payment_method_enum NOT NULL,
  external_reference    text,          -- e.g., GCash ref no., bank trace no. (NO card PAN/CVV!)
  amount_centavos       bigint NOT NULL CHECK (amount_centavos > 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  status                payment_status_enum NOT NULL DEFAULT 'pending', -- Selecting method != confirmed (R20)
  receipt_number        text,          -- Internal Payment Record ID (NOT Official Receipt until T1 cleared)
  idempotency_key       text NOT NULL,
  notes                 text,
  recorded_by_user_id   uuid NOT NULL REFERENCES users(id),
  confirmed_by_user_id  uuid REFERENCES users(id),
  paid_at               timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (organization_id, receipt_number),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES members(organization_id, id),
  FOREIGN KEY (organization_id, member_membership_id) REFERENCES member_memberships(organization_id, id)
);
CREATE INDEX idx_payments_branch_date
  ON member_payments(organization_id, branch_id, paid_at DESC) WHERE status = 'confirmed';
CREATE INDEX idx_payments_member
  ON member_payments(organization_id, member_id, created_at DESC);

ALTER TABLE member_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_member_payments ON member_payments
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE member_refunds (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL, -- Must match original payment's branch
  original_payment_id   uuid NOT NULL,
  amount_centavos       bigint NOT NULL CHECK (amount_centavos > 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  reason                text NOT NULL,
  idempotency_key       text NOT NULL,
  approved_by_user_id   uuid NOT NULL REFERENCES users(id),
  refunded_at           timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, original_payment_id) REFERENCES member_payments(organization_id, id)
);
CREATE INDEX idx_refunds_branch_date ON member_refunds(organization_id, branch_id, refunded_at DESC);

ALTER TABLE member_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_refunds FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_member_refunds ON member_refunds
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE operating_expenses (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  category              text NOT NULL,
  description           text NOT NULL,
  amount_centavos       bigint NOT NULL CHECK (amount_centavos > 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  expense_date          date NOT NULL,
  receipt_file_id       uuid,
  recorded_by_user_id   uuid NOT NULL REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, receipt_file_id) REFERENCES stored_files(organization_id, id)
);
CREATE INDEX idx_expenses_branch_date ON operating_expenses(organization_id, branch_id, expense_date DESC);

ALTER TABLE operating_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE operating_expenses FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_expenses ON operating_expenses
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE financial_adjustments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  related_entity_type   text NOT NULL, -- payment | refund | expense | cash_drawer
  related_entity_id     uuid,
  delta_centavos        bigint NOT NULL CHECK (delta_centavos <> 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  reason                text NOT NULL,
  approved_by_user_id   uuid NOT NULL REFERENCES users(id),
  effective_at          timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);

ALTER TABLE financial_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_adjustments ON financial_adjustments
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- SMS reminder delivery log — NO phone numbers, Gym IDs, or amounts in general logs (R27).
CREATE TABLE notification_logs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid,
  member_id             uuid NOT NULL,
  member_membership_id  uuid,
  channel               text NOT NULL DEFAULT 'sms' CHECK (channel = 'sms'),
  template_key          text NOT NULL, -- expiry_7d | expiry_3d | expiry_0d | payment_confirmed
  schedule_step_key     text NOT NULL, -- Idempotent: {membership_id}:{step}:{target_date}
  phone_masked          text NOT NULL, -- e.g., +639******1234
  provider_name         text NOT NULL, -- mock | semaphore | twilio | vonage
  provider_msg_id       text,
  status                notification_status_enum NOT NULL DEFAULT 'queued',
  attempts              integer NOT NULL DEFAULT 0,
  next_attempt_at       timestamptz,
  error_code            text,
  suppressed_reason     text,          -- frozen | opted_out | no_consent
  sent_at               timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, schedule_step_key),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES members(organization_id, id),
  FOREIGN KEY (organization_id, member_membership_id) REFERENCES member_memberships(organization_id, id)
);
CREATE INDEX idx_notif_dispatch ON notification_logs(status, next_attempt_at)
  WHERE status IN ('queued', 'retrying');

ALTER TABLE notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_notifications ON notification_logs
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- ============================================================================
-- 8. LATER PHASES OUTLINE (POST-MVP DATA HOOKS — NO INVENTED PRICES/QUOTAS)
-- ============================================================================

CREATE TABLE organization_relationships (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_org_id     uuid NOT NULL REFERENCES organizations(id),
  child_org_id      uuid NOT NULL REFERENCES organizations(id),
  relationship_type relationship_type_enum NOT NULL,
  status            text NOT NULL DEFAULT 'pending',
  approved_at       timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_org_id <> child_org_id)
);

CREATE TABLE data_sharing_grants (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id), -- Grantor (child org)
  relationship_id       uuid NOT NULL REFERENCES organization_relationships(id),
  allowed_categories    text[] NOT NULL, -- e.g., {'aggregate_attendance','revenue_summary'}
  revoked_at            timestamptz,
  granted_by_user_id    uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE data_sharing_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_sharing_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_sharing_grants ON data_sharing_grants
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- SaaS subscription domain (strictly separate from member_payments — R23, R31–R33)
CREATE TABLE subscription_plans (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text NOT NULL UNIQUE, -- local | growth | network | global (PROPOSED)
  display_name      text NOT NULL,
  entitlements_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  quotas_json       jsonb NOT NULL DEFAULT '{}'::jsonb, -- NULL/unset until owner sets D-010..D-014
  is_active         boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_subscriptions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  plan_id           uuid NOT NULL REFERENCES subscription_plans(id),
  status            subscription_status_enum NOT NULL,
  trial_ends_at     timestamptz,
  period_start_at   timestamptz,
  period_end_at     timestamptz,
  grace_ends_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE organization_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_org_subs ON organization_subscriptions
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE saas_invoices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  subscription_id   uuid REFERENCES organization_subscriptions(id),
  amount_centavos   bigint,
  currency_code     char(3) NOT NULL DEFAULT 'PHP',
  status            text NOT NULL DEFAULT 'draft',
  issued_at         timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE saas_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_saas_invoices ON saas_invoices
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE saas_payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  saas_invoice_id   uuid REFERENCES saas_invoices(id),
  gateway_name      text, -- Undecided (D-016)
  gateway_txn_id    text,
  amount_centavos   bigint,
  currency_code     char(3) NOT NULL DEFAULT 'PHP',
  status            text NOT NULL DEFAULT 'pending',
  created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE saas_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_saas_payments ON saas_payments
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE entitlement_overrides (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  feature_key       text NOT NULL,
  override_value    jsonb NOT NULL,
  reason            text NOT NULL,
  expires_at        timestamptz,
  set_by_user_id    uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE entitlement_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE entitlement_overrides FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_entitlement_overrides ON entitlement_overrides
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Storage & 7-stage permanent deletion (R35)
CREATE TABLE storage_usage_snapshots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  branch_id         uuid,
  object_bytes      bigint NOT NULL DEFAULT 0,
  temp_bytes        bigint NOT NULL DEFAULT 0,
  db_est_bytes      bigint NOT NULL DEFAULT 0,
  backup_bytes      bigint NOT NULL DEFAULT 0, -- Tracked separately from tenant quota
  captured_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);
ALTER TABLE storage_usage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_usage_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_storage_snapshots ON storage_usage_snapshots
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE legal_holds (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  scope_description text NOT NULL,
  reason            text NOT NULL,
  placed_by         uuid REFERENCES users(id),
  released_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE legal_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_legal_holds ON legal_holds
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE deletion_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  candidate_class   retention_class_enum NOT NULL,
  target_ref        text NOT NULL,
  stage             deletion_stage_enum NOT NULL DEFAULT 'detected',
  approved_by       uuid REFERENCES users(id),
  verified_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE deletion_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_deletion_requests ON deletion_requests
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Historical analytics & GymRank aggregates (R28–R30; NO finalized GymRank formula)
CREATE TABLE daily_branch_metrics (
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  branch_id         uuid NOT NULL,
  metric_date       date NOT NULL,
  unique_visitors   integer NOT NULL DEFAULT 0,
  total_sessions    integer NOT NULL DEFAULT 0,
  gross_centavos    bigint NOT NULL DEFAULT 0,
  refund_centavos   bigint NOT NULL DEFAULT 0,
  expense_centavos  bigint NOT NULL DEFAULT 0,
  computed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, branch_id, metric_date),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id)
);
ALTER TABLE daily_branch_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_branch_metrics FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_daily_metrics ON daily_branch_metrics
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE gymrank_enrollments (
  organization_id   uuid PRIMARY KEY REFERENCES organizations(id),
  opted_in          boolean NOT NULL DEFAULT false,
  verified_at       timestamptz,
  disqualified_at   timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE gymrank_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE gymrank_enrollments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_gymrank_enrollments ON gymrank_enrollments
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

CREATE TABLE gymrank_periods (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_type       text NOT NULL CHECK (period_type IN ('daily', 'weekly', 'monthly', 'yearly')),
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  scoring_version   text, -- Placeholder until D-018 approved
  is_finalized      boolean NOT NULL DEFAULT false
);

-- Stores approved aggregate scores ONLY (zero PII, zero financial fields — R30).
CREATE TABLE gymrank_scores (
  period_id         uuid NOT NULL REFERENCES gymrank_periods(id),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  unique_visitors   integer NOT NULL DEFAULT 0,
  valid_sessions    integer NOT NULL DEFAULT 0,
  computed_score    numeric(12, 4), -- Populated only after formula approved (D-018)
  rank_position     integer,
  computed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period_id, organization_id)
);
ALTER TABLE gymrank_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE gymrank_scores FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_gymrank_scores ON gymrank_scores
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- ============================================================================
-- 9. LEAST-PRIVILEGE GRANT NOTES (APPLY DURING BOOTSTRAP)
-- ============================================================================
-- REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
-- GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO gympulse_app;
-- REVOKE UPDATE, DELETE ON audit_logs, attendance_corrections, member_refunds, financial_adjustments FROM gympulse_app;
-- REVOKE DELETE ON member_payments, operating_expenses, attendance_sessions, members FROM gympulse_app;
