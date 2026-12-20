-- ============================================================================
-- GYMPULSE — MIGRATION 0001: M1 FOUNDATION
-- Standard PostgreSQL 16+ DDL (portable: Neon SG / Local PG16 / AWS RDS).
-- Every tenant table has organization_id UUID NOT NULL + UNIQUE(organization_id, id),
-- ENABLE + FORCE ROW LEVEL SECURITY, and explicit fail-closed CREATE POLICY.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- Session context helpers (transaction-scoped via SET LOCAL / set_config(..., true))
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

-- Enums (M1 scope)
CREATE TYPE user_role_enum AS ENUM (
  'owner',
  'branch_manager',
  'staff',
  'super_admin'
);

CREATE TYPE record_status_enum AS ENUM ('active', 'archived', 'suspended');
CREATE TYPE branch_request_status_enum AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

-- Platform / Global tables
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

-- Root tenant table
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
  policy_config_json    jsonb NOT NULL DEFAULT '{
    "freeze": {"min_days": 7, "max_days_per_term": 30, "max_freezes_per_term": 2, "fee_centavos": 0, "allow_monthly_plus": true},
    "offline": {"clock_drift_review_minutes": 15, "max_age_review_hours": 24},
    "attendance": {"stale_session_hours": 12},
    "sms": {"enabled": false, "steps_days_before": [7, 3, 0], "send_window_local": "09:00-18:00"}
  }'::jsonb,
  feature_flags_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  status                record_status_enum NOT NULL DEFAULT 'active',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_organizations ON organizations
  USING (id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (id = app_current_org_id() OR app_is_super_admin());

-- Server-side opaque sessions bound to verified user_id and organization_id
CREATE TABLE sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id   uuid REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash        text NOT NULL UNIQUE,
  csrf_token_hash   text NOT NULL,
  ip_address        inet,
  user_agent        text,
  expires_at        timestamptz NOT NULL,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions_expires ON sessions(expires_at) WHERE revoked_at IS NULL;

-- Branches owned by an organization (R1, R3, R4)
CREATE TABLE branches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  name              text NOT NULL,
  code              text NOT NULL,
  is_main           boolean NOT NULL DEFAULT false,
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
CREATE UNIQUE INDEX idx_branches_one_main_per_org
  ON branches(organization_id) WHERE is_main = true;

ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_branches ON branches
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Verified branch addition request workflow (R10, ASM-16)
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

-- Staff & Owner memberships inside an organization (4 launch roles — D-006)
CREATE TABLE organization_memberships (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  user_id           uuid NOT NULL REFERENCES users(id),
  role              user_role_enum NOT NULL CHECK (role <> 'super_admin'),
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

-- Branch-scoped assignments with composite foreign keys (prevents cross-tenant link)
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

-- Append-only audit log for sensitive actions & Super Admin break-glass (R34, R39)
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
  reason              text,
  before_json         jsonb,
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
