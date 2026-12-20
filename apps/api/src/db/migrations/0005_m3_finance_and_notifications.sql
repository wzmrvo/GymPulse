-- ============================================================================
-- GYMPULSE — MIGRATION 0005: M3 FINANCE (GYM-TO-MEMBER) & SMS NOTIFICATIONS
-- Strictly separate from SaaS billing domain (R23). Zero raw card columns (R24).
-- Append-only financial history with branch attribution (R8, R24, R25).
-- ============================================================================

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS receipt_next_seq bigint NOT NULL DEFAULT 1;

CREATE TYPE payment_method_enum AS ENUM ('cash', 'gcash', 'bank_transfer', 'other_manual');
CREATE TYPE payment_purpose_enum AS ENUM ('membership', 'walk_in', 'freeze_fee', 'other');
CREATE TYPE payment_status_enum AS ENUM ('pending', 'confirmed', 'voided');
CREATE TYPE notification_status_enum AS ENUM ('queued', 'sending', 'sent', 'failed', 'retrying', 'suppressed', 'cancelled');

CREATE TABLE member_payments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid NOT NULL,
  member_id             uuid,
  member_membership_id  uuid,
  purpose               payment_purpose_enum NOT NULL,
  payment_method        payment_method_enum NOT NULL,
  external_reference    text,
  amount_centavos       bigint NOT NULL CHECK (amount_centavos > 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  status                payment_status_enum NOT NULL DEFAULT 'pending',
  receipt_number        text,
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
  branch_id             uuid NOT NULL,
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
  related_entity_type   text NOT NULL,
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

CREATE TABLE notification_logs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id),
  branch_id             uuid,
  member_id             uuid NOT NULL,
  member_membership_id  uuid,
  channel               text NOT NULL DEFAULT 'sms' CHECK (channel = 'sms'),
  template_key          text NOT NULL,
  schedule_step_key     text NOT NULL,
  phone_masked          text NOT NULL,
  provider_name         text NOT NULL,
  provider_msg_id       text,
  status                notification_status_enum NOT NULL DEFAULT 'queued',
  attempts              integer NOT NULL DEFAULT 0,
  next_attempt_at       timestamptz,
  error_code            text,
  suppressed_reason     text,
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
