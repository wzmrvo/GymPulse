-- ============================================================================
-- Migration 0026: Least-privilege DELETE grant on non-financial membership
-- history tables for owner cleanup (duplicate/obsolete records).
-- Financial tables (member_payments, member_refunds, audit_logs) remain
-- strictly non-deletable by gympulse_app per V5 Stage A integrity rules.
-- Applied to dev-v5 ONLY during dev; apply to production at merge time.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT DELETE ON
      member_memberships,
      membership_lifecycle_events,
      scheduled_membership_reminders,
      membership_freezes
    TO gympulse_app;
  END IF;
END
$$;
