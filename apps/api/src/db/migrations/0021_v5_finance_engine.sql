-- ============================================================================
-- Migration 0021: v5 Phase 2 — Finance Engine (Installments, Webhooks,
-- Settlements, Reconciliation) — ALL integer centavos, ALL FORCE RLS.
-- ============================================================================

ALTER TABLE member_payments
  ADD COLUMN IF NOT EXISTS provider_name text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS provider_fee_centavos bigint NOT NULL DEFAULT 0 CHECK (provider_fee_centavos >= 0),
  ADD COLUMN IF NOT EXISTS net_settlement_centavos bigint;

-- 1. Webhook idempotency & verification log
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  provider        text NOT NULL,
  event_id        text NOT NULL,
  event_type      text NOT NULL,
  payload_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  signature_valid boolean NOT NULL DEFAULT false,
  processed_at    timestamptz,
  status          text NOT NULL CHECK (status IN ('received', 'processed', 'ignored', 'failed')) DEFAULT 'received',
  error_message   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_org_created
  ON payment_webhook_events(organization_id, created_at DESC);

ALTER TABLE payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_webhook_events FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payment_webhook_events' AND policyname = 'org_isolation_payment_webhook_events') THEN
    CREATE POLICY org_isolation_payment_webhook_events ON payment_webhook_events
      USING (app_is_super_admin() OR (organization_id IS NOT NULL AND organization_id = app_current_org_id()))
      WITH CHECK (app_is_super_admin() OR (organization_id IS NOT NULL AND organization_id = app_current_org_id()));
  END IF;
END $$;

-- 2. Installment Plans (ASSUMED: no late fees; remainder on last installment)
CREATE TABLE IF NOT EXISTS installment_plans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id             uuid NOT NULL REFERENCES branches(id),
  member_id             uuid NOT NULL REFERENCES members(id),
  member_membership_id  uuid REFERENCES member_memberships(id),
  total_centavos        bigint NOT NULL CHECK (total_centavos > 0),
  down_payment_centavos bigint NOT NULL DEFAULT 0 CHECK (down_payment_centavos >= 0),
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  schedule_type         text NOT NULL CHECK (schedule_type IN ('weekly', 'biweekly', 'monthly', 'custom')),
  installment_count     integer NOT NULL CHECK (installment_count BETWEEN 1 AND 60),
  late_fee_centavos     bigint NOT NULL DEFAULT 0 CHECK (late_fee_centavos = 0),
  status                text NOT NULL CHECK (status IN ('active', 'settled', 'cancelled')) DEFAULT 'active',
  notes                 text,
  created_by_user_id    uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (down_payment_centavos <= total_centavos)
);
CREATE INDEX IF NOT EXISTS idx_installment_plans_org_member
  ON installment_plans(organization_id, member_id, created_at DESC);

ALTER TABLE installment_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE installment_plans FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'installment_plans' AND policyname = 'org_isolation_installment_plans') THEN
    CREATE POLICY org_isolation_installment_plans ON installment_plans
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 3. Installment Items (individual scheduled due rows)
CREATE TABLE IF NOT EXISTS installment_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id           uuid NOT NULL REFERENCES branches(id),
  plan_id             uuid NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
  seq_number          integer NOT NULL CHECK (seq_number >= 0),
  due_date            date NOT NULL,
  amount_due_centavos bigint NOT NULL CHECK (amount_due_centavos > 0),
  amount_paid_centavos bigint NOT NULL DEFAULT 0 CHECK (amount_paid_centavos >= 0),
  status              text NOT NULL CHECK (status IN ('pending', 'partial', 'paid', 'overdue', 'void')) DEFAULT 'pending',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, seq_number),
  CHECK (amount_paid_centavos <= amount_due_centavos)
);
CREATE INDEX IF NOT EXISTS idx_installment_items_org_due
  ON installment_items(organization_id, status, due_date);

ALTER TABLE installment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE installment_items FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'installment_items' AND policyname = 'org_isolation_installment_items') THEN
    CREATE POLICY org_isolation_installment_items ON installment_items
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 4. Payment Allocations (append-only; refunds insert negative reversing rows)
CREATE TABLE IF NOT EXISTS payment_allocations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id           uuid NOT NULL REFERENCES branches(id),
  payment_id          uuid NOT NULL REFERENCES member_payments(id),
  installment_item_id uuid NOT NULL REFERENCES installment_items(id),
  amount_centavos     bigint NOT NULL CHECK (amount_centavos <> 0),
  entry_kind          text NOT NULL CHECK (entry_kind IN ('payment', 'refund_reversal')) DEFAULT 'payment',
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_org_payment
  ON payment_allocations(organization_id, payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_alloc_org_item
  ON payment_allocations(organization_id, installment_item_id);

ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payment_allocations' AND policyname = 'org_isolation_payment_allocations') THEN
    CREATE POLICY org_isolation_payment_allocations ON payment_allocations
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 5. Minimal Settlement Ledger
CREATE TABLE IF NOT EXISTS payment_settlements (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id             uuid NOT NULL REFERENCES branches(id),
  provider              text NOT NULL,
  reference             text NOT NULL,
  gross_centavos        bigint NOT NULL CHECK (gross_centavos >= 0),
  provider_fee_centavos bigint NOT NULL DEFAULT 0 CHECK (provider_fee_centavos >= 0),
  net_centavos          bigint NOT NULL,
  currency_code         char(3) NOT NULL DEFAULT 'PHP',
  status                text NOT NULL CHECK (status IN ('pending', 'settled', 'failed')) DEFAULT 'pending',
  settled_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, provider, reference)
);

ALTER TABLE payment_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_settlements FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'payment_settlements' AND policyname = 'org_isolation_payment_settlements') THEN
    CREATE POLICY org_isolation_payment_settlements ON payment_settlements
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 6. Reconciliation Exceptions
CREATE TABLE IF NOT EXISTS reconciliation_exceptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider              text NOT NULL,
  external_reference    text NOT NULL,
  local_payment_id      uuid REFERENCES member_payments(id),
  reason_code           text NOT NULL CHECK (reason_code IN ('missing_local', 'missing_provider', 'amount_mismatch', 'status_mismatch')),
  expected_centavos     bigint,
  actual_centavos       bigint,
  status                text NOT NULL CHECK (status IN ('open', 'resolved', 'ignored')) DEFAULT 'open',
  notes                 text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  resolved_at           timestamptz
);
CREATE INDEX IF NOT EXISTS idx_recon_exc_org_status
  ON reconciliation_exceptions(organization_id, status, created_at DESC);

ALTER TABLE reconciliation_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliation_exceptions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'reconciliation_exceptions' AND policyname = 'org_isolation_reconciliation_exceptions') THEN
    CREATE POLICY org_isolation_reconciliation_exceptions ON reconciliation_exceptions
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- Grants for runtime app role (append-only allocations: no DELETE granted on financial tables)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      payment_webhook_events,
      installment_plans,
      installment_items,
      payment_allocations,
      payment_settlements,
      reconciliation_exceptions
    TO gympulse_app;
  END IF;
END
$$;
