-- ============================================================================
-- Migration 0025: Phase 4 Extension — Member Subscription Monitoring &
-- Automated SMS (dev-v5 ONLY during dev; apply to production at merge time).
-- Strictly additive. Zero edits to 0001..0024. Every new tenant table has
-- organization_id, ENABLE + FORCE ROW LEVEL SECURITY, isolation policy,
-- and least-privilege gympulse_app grants.
-- ============================================================================

-- 1. Extend plan_duration_enum with 'semiannual' (additive)
ALTER TYPE plan_duration_enum ADD VALUE IF NOT EXISTS 'semiannual';

-- 2. Extend membership_plans with rich owner-configurable fields
ALTER TABLE membership_plans
  ADD COLUMN IF NOT EXISTS description            text,
  ADD COLUMN IF NOT EXISTS benefits_json          jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS included_services_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS renewal_eligible       boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cancellation_policy    text,
  ADD COLUMN IF NOT EXISTS payment_requirements   text;

-- 3. Extend member_memberships with lifecycle state, payment arrangement & snapshots
--    (keeps original membership_status_enum column intact for backward compatibility)
ALTER TABLE member_memberships
  ADD COLUMN IF NOT EXISTS lifecycle_state        text NOT NULL DEFAULT 'active'
    CHECK (lifecycle_state IN ('pending_activation','active','expiring_soon','expired','renewal_pending','frozen','suspended','cancelled')),
  ADD COLUMN IF NOT EXISTS payment_arrangement    text NOT NULL DEFAULT 'prepaid'
    CHECK (payment_arrangement IN ('prepaid','recurring','installment','partial','custom_agreement')),
  ADD COLUMN IF NOT EXISTS price_snapshot_centavos bigint CHECK (price_snapshot_centavos IS NULL OR price_snapshot_centavos >= 0),
  ADD COLUMN IF NOT EXISTS discount_centavos      bigint NOT NULL DEFAULT 0 CHECK (discount_centavos >= 0),
  ADD COLUMN IF NOT EXISTS next_billing_date      date,
  ADD COLUMN IF NOT EXISTS renewal_of_id          uuid REFERENCES member_memberships(id),
  ADD COLUMN IF NOT EXISTS previous_plan_id       uuid REFERENCES membership_plans(id),
  ADD COLUMN IF NOT EXISTS agreement_notes        text,
  ADD COLUMN IF NOT EXISTS agreement_staff_id     uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS cancellation_reason    text,
  ADD COLUMN IF NOT EXISTS cancelled_at           timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id   uuid REFERENCES users(id);

CREATE INDEX IF NOT EXISTS idx_mm_org_lifecycle_end
  ON member_memberships(organization_id, lifecycle_state, current_end_date);

-- 4. Extend members with phone normalization & separate transactional/marketing consent
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS phone_normalized              text,
  ADD COLUMN IF NOT EXISTS phone_verified_at             timestamptz,
  ADD COLUMN IF NOT EXISTS transactional_sms_enabled     boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS marketing_sms_consent         boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_sms_consent_at      timestamptz,
  ADD COLUMN IF NOT EXISTS marketing_sms_consent_source  text,
  ADD COLUMN IF NOT EXISTS last_sms_activity_at          timestamptz;

-- 5. Tenant-RLS Table: membership_lifecycle_events (append-only complete history)
CREATE TABLE IF NOT EXISTS membership_lifecycle_events (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id            uuid REFERENCES branches(id),
  member_id            uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  member_membership_id uuid NOT NULL REFERENCES member_memberships(id) ON DELETE CASCADE,
  event_type           text NOT NULL CHECK (event_type IN (
    'created','activated','renewed_early','renewed','upgraded','downgraded',
    'extended','frozen','reactivated','suspended','cancelled','expiry_adjusted','payment_agreement_updated'
  )),
  from_state           text,
  to_state             text NOT NULL,
  previous_plan_id     uuid REFERENCES membership_plans(id),
  new_plan_id          uuid REFERENCES membership_plans(id),
  previous_end_date    date,
  new_end_date         date,
  price_centavos       bigint,
  discount_centavos    bigint NOT NULL DEFAULT 0,
  payment_arrangement  text,
  reason               text,
  metadata_json        jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id        uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mle_org_member
  ON membership_lifecycle_events(organization_id, member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mle_org_mm
  ON membership_lifecycle_events(organization_id, member_membership_id, created_at DESC);

ALTER TABLE membership_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_lifecycle_events FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'membership_lifecycle_events' AND policyname = 'org_isolation_membership_lifecycle_events') THEN
    CREATE POLICY org_isolation_membership_lifecycle_events ON membership_lifecycle_events
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 6. Tenant-RLS Table: sms_message_templates (versioned per org & event)
CREATE TABLE IF NOT EXISTS sms_message_templates (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_type         text NOT NULL,
  version            integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  category           text NOT NULL DEFAULT 'transactional' CHECK (category IN ('transactional','marketing')),
  body_template      text NOT NULL,
  enabled            boolean NOT NULL DEFAULT true,
  is_current         boolean NOT NULL DEFAULT true,
  char_count         integer NOT NULL DEFAULT 0,
  estimated_segments integer NOT NULL DEFAULT 1,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, event_type, version)
);
CREATE INDEX IF NOT EXISTS idx_sms_templates_org_current
  ON sms_message_templates(organization_id, event_type) WHERE is_current = true;

ALTER TABLE sms_message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_message_templates FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_message_templates' AND policyname = 'org_isolation_sms_message_templates') THEN
    CREATE POLICY org_isolation_sms_message_templates ON sms_message_templates
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 7. Tenant-RLS Table: sms_automation_settings (1 row per org)
CREATE TABLE IF NOT EXISTS sms_automation_settings (
  organization_id                uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  automation_enabled             boolean NOT NULL DEFAULT true,
  expiry_reminder_days_json      jsonb NOT NULL DEFAULT '[7,3,1,0]'::jsonb,
  payment_reminder_enabled       boolean NOT NULL DEFAULT true,
  installment_reminder_enabled   boolean NOT NULL DEFAULT true,
  renewal_confirmation_enabled   boolean NOT NULL DEFAULT true,
  expiration_notice_enabled      boolean NOT NULL DEFAULT true,
  welcome_enabled                boolean NOT NULL DEFAULT true,
  freeze_notice_enabled          boolean NOT NULL DEFAULT true,
  reactivation_notice_enabled    boolean NOT NULL DEFAULT true,
  cancel_notice_enabled          boolean NOT NULL DEFAULT true,
  quiet_hours_start              integer NOT NULL DEFAULT 21 CHECK (quiet_hours_start BETWEEN 0 AND 23),
  quiet_hours_end                integer NOT NULL DEFAULT 7 CHECK (quiet_hours_end BETWEEN 0 AND 23),
  credits_per_segment            integer NOT NULL DEFAULT 1 CHECK (credits_per_segment BETWEEN 1 AND 10),
  default_channels_json          jsonb NOT NULL DEFAULT '["sms","in_app"]'::jsonb,
  timezone                       text NOT NULL DEFAULT 'Asia/Manila',
  updated_by_user_id             uuid REFERENCES users(id),
  updated_at                     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sms_automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_automation_settings FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_automation_settings' AND policyname = 'org_isolation_sms_automation_settings') THEN
    CREATE POLICY org_isolation_sms_automation_settings ON sms_automation_settings
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 8. Tenant-RLS Table: scheduled_membership_reminders (supports cancel-on-renew & reschedule!)
CREATE TABLE IF NOT EXISTS scheduled_membership_reminders (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id            uuid REFERENCES branches(id),
  member_id            uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  member_membership_id uuid NOT NULL REFERENCES member_memberships(id) ON DELETE CASCADE,
  event_type           text NOT NULL,
  category             text NOT NULL DEFAULT 'transactional' CHECK (category IN ('transactional','marketing')),
  offset_days          integer,
  scheduled_for_date   date NOT NULL,
  idempotency_key      text NOT NULL,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','queued_quiet_hours','sending','sent','delivered','failed',
    'blocked_credits','suppressed','cancelled_renewed','cancelled_ineligible','rescheduled'
  )),
  rendered_body        text,
  segments             integer NOT NULL DEFAULT 1,
  credit_cost          integer NOT NULL DEFAULT 1,
  provider_name        text NOT NULL DEFAULT 'console',
  provider_msg_id      text,
  is_simulated         boolean NOT NULL DEFAULT true,
  phone_masked         text,
  reason_code          text,
  sent_at              timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_smr_org_status_date
  ON scheduled_membership_reminders(organization_id, status, scheduled_for_date);
CREATE INDEX IF NOT EXISTS idx_smr_org_mm
  ON scheduled_membership_reminders(organization_id, member_membership_id);

ALTER TABLE scheduled_membership_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduled_membership_reminders FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'scheduled_membership_reminders' AND policyname = 'org_isolation_scheduled_membership_reminders') THEN
    CREATE POLICY org_isolation_scheduled_membership_reminders ON scheduled_membership_reminders
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      membership_lifecycle_events,
      sms_message_templates,
      sms_automation_settings,
      scheduled_membership_reminders
    TO gympulse_app;
  END IF;
END
$$;
