-- ============================================================================
-- Migration 0022: v5 Phase 3.3/3.4 & Phase 4 (dev-v5 ONLY — apply to production
-- at merge time). ALL new tenant tables have organization_id, ENABLE + FORCE
-- ROW LEVEL SECURITY, isolation policies, and gympulse_app grants.
-- ============================================================================

-- 1. Single Notification Queue (idempotent per org, member, event, Manila day)
CREATE TABLE IF NOT EXISTS notification_queue (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  branch_id           uuid REFERENCES branches(id),
  member_id           uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  event_type          text NOT NULL CHECK (event_type IN ('payment_due', 'payment_overdue', 'membership_expiring', 'payment_received', 'inactive_member')),
  event_date          date NOT NULL,
  channel             text NOT NULL CHECK (channel IN ('sms', 'in_app', 'email')) DEFAULT 'sms',
  status              text NOT NULL CHECK (status IN ('queued', 'queued_quiet_hours', 'sent', 'failed', 'suppressed', 'insufficient_credits')) DEFAULT 'queued',
  body_preview        text NOT NULL,
  provider_name       text NOT NULL DEFAULT 'console',
  provider_msg_id     text,
  is_simulated        boolean NOT NULL DEFAULT true,
  suppressed_reason   text,
  error_code          text,
  created_by_user_id  uuid REFERENCES users(id),
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, member_id, event_type, event_date)
);
CREATE INDEX IF NOT EXISTS idx_notif_queue_org_created
  ON notification_queue(organization_id, created_at DESC);

ALTER TABLE notification_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_queue FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'notification_queue' AND policyname = 'org_isolation_notification_queue') THEN
    CREATE POLICY org_isolation_notification_queue ON notification_queue
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 2. Semaphore delivery webhook idempotency log
CREATE TABLE IF NOT EXISTS sms_delivery_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider        text NOT NULL DEFAULT 'semaphore',
  provider_msg_id text NOT NULL,
  delivery_status text NOT NULL CHECK (delivery_status IN ('queued', 'sent', 'delivered', 'failed')),
  is_simulated    boolean NOT NULL DEFAULT true,
  payload_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_msg_id, delivery_status)
);
CREATE INDEX IF NOT EXISTS idx_sms_delivery_org_received
  ON sms_delivery_events(organization_id, received_at DESC);

ALTER TABLE sms_delivery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sms_delivery_events FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'sms_delivery_events' AND policyname = 'org_isolation_sms_delivery_events') THEN
    CREATE POLICY org_isolation_sms_delivery_events ON sms_delivery_events
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 3. Per-organization retention thresholds (ASSUMED defaults: 14d gap, 7d expiring)
CREATE TABLE IF NOT EXISTS organization_retention_settings (
  organization_id      uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  attendance_gap_days  integer NOT NULL DEFAULT 14 CHECK (attendance_gap_days BETWEEN 3 AND 180),
  expiring_window_days integer NOT NULL DEFAULT 7 CHECK (expiring_window_days BETWEEN 1 AND 60),
  quiet_hours_start    integer NOT NULL DEFAULT 21 CHECK (quiet_hours_start BETWEEN 0 AND 23),
  quiet_hours_end      integer NOT NULL DEFAULT 7 CHECK (quiet_hours_end BETWEEN 0 AND 23),
  updated_by_user_id   uuid REFERENCES users(id),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE organization_retention_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_retention_settings FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'organization_retention_settings' AND policyname = 'org_isolation_organization_retention_settings') THEN
    CREATE POLICY org_isolation_organization_retention_settings ON organization_retention_settings
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      notification_queue,
      sms_delivery_events,
      organization_retention_settings
    TO gympulse_app;
  END IF;
END
$$;
