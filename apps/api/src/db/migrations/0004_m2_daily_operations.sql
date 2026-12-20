-- ============================================================================
-- GYMPULSE — MIGRATION 0004: M2 DAILY OPERATIONS
-- Members, QR Tokens, Stored Files, Plans, Memberships, Freezes, Attendance.
-- Every tenant table carries organization_id + UNIQUE(organization_id, id),
-- ENABLE + FORCE ROW LEVEL SECURITY, and fail-closed CREATE POLICY.
-- ============================================================================

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS gym_id_prefix text NOT NULL DEFAULT 'GYM',
  ADD COLUMN IF NOT EXISTS gym_id_next_seq bigint NOT NULL DEFAULT 1;

CREATE TYPE qr_token_status_enum AS ENUM ('active', 'revoked', 'expired');
CREATE TYPE plan_duration_enum AS ENUM ('daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom');
CREATE TYPE branch_access_scope_enum AS ENUM ('single', 'selected', 'all');
CREATE TYPE membership_status_enum AS ENUM ('pending', 'active', 'frozen', 'grace', 'expired', 'cancelled');
CREATE TYPE freeze_status_enum AS ENUM ('scheduled', 'active', 'ended', 'cancelled');
CREATE TYPE attendance_status_enum AS ENUM ('checked_in', 'checked_out', 'unfinished', 'cancelled');
CREATE TYPE sync_status_enum AS ENUM ('accepted', 'rejected', 'needs_review');
CREATE TYPE retention_class_enum AS ENUM ('safe_temp', 'conditional', 'protected');
CREATE TYPE malware_scan_enum AS ENUM ('pending', 'clean', 'quarantined', 'skipped_dev');

-- Storage metadata (private object storage, tenant-scoped keys)
CREATE TABLE stored_files (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  branch_id           uuid,
  object_key          text NOT NULL UNIQUE,
  entity_type         text NOT NULL,
  entity_id           uuid,
  mime_type           text NOT NULL,
  size_bytes          bigint NOT NULL CHECK (size_bytes >= 0),
  sha256_hex          char(64) NOT NULL,
  retention_class     retention_class_enum NOT NULL DEFAULT 'conditional',
  malware_scan_status malware_scan_enum NOT NULL DEFAULT 'skipped_dev',
  uploaded_by         uuid REFERENCES users(id),
  expires_at          timestamptz,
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

-- Members (NO login/password columns — R11; org-unique stable gym_id — R12, R14)
CREATE TABLE members (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id),
  home_branch_id      uuid NOT NULL,
  gym_id              text NOT NULL,
  full_name           text NOT NULL,
  normalized_name     text NOT NULL,
  phone_e164          text,
  photo_file_id       uuid,
  sms_consent         boolean NOT NULL DEFAULT false,
  sms_consent_at      timestamptz,
  sms_consent_source  text,
  sms_opted_out_at    timestamptz,
  registered_at       timestamptz NOT NULL DEFAULT now(),
  notes               text,
  status              record_status_enum NOT NULL DEFAULT 'active',
  created_by          uuid REFERENCES users(id),
  updated_by          uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, gym_id),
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

-- Random CSPRNG QR tokens stored hashed ONLY; 1 active token per member (R15, ASM-12)
CREATE TABLE member_qr_tokens (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  member_id         uuid NOT NULL,
  token_hash        char(64) NOT NULL UNIQUE,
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
CREATE UNIQUE INDEX idx_qr_one_active_per_member
  ON member_qr_tokens(organization_id, member_id) WHERE status = 'active';

ALTER TABLE member_qr_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_qr_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_qr_tokens ON member_qr_tokens
  USING (organization_id = app_current_org_id() OR app_is_super_admin())
  WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());

-- Membership Plans (R21)
CREATE TABLE membership_plans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  name                  text NOT NULL,
  duration_type         plan_duration_enum NOT NULL,
  duration_days         integer CHECK (duration_days IS NULL OR duration_days > 0),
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

-- Member Memberships (R21, R22)
CREATE TABLE member_memberships (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  member_id             uuid NOT NULL,
  plan_id               uuid NOT NULL,
  branch_access_scope   branch_access_scope_enum NOT NULL,
  start_date            date NOT NULL,
  original_end_date     date NOT NULL,
  current_end_date      date NOT NULL,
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

-- Membership Freezes / Holds (R22)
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
  is_backdated          boolean NOT NULL DEFAULT false,
  reason                text NOT NULL,
  status                freeze_status_enum NOT NULL DEFAULT 'active',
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

-- Attendance Sessions (R16–R19, R28–R29)
CREATE TABLE attendance_sessions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  member_id             uuid NOT NULL,
  member_membership_id  uuid,
  qr_token_id           uuid,
  entry_method          text NOT NULL CHECK (entry_method IN ('qr', 'manual_gym_id', 'walk_in')),
  status                attendance_status_enum NOT NULL DEFAULT 'checked_in',
  is_test_record        boolean NOT NULL DEFAULT false,
  check_in_at           timestamptz NOT NULL,
  check_out_at          timestamptz,
  device_captured_at    timestamptz,
  server_received_at    timestamptz NOT NULL DEFAULT now(),
  is_offline            boolean NOT NULL DEFAULT false,
  clock_drift_seconds   integer,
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

-- Append-only attendance correction history (R16)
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
