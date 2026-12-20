-- ============================================================================
-- GYMPULSE — MIGRATION 0006: M2 & M3 LEAST-PRIVILEGE GRANTS FOR `gympulse_app`
-- ============================================================================

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      stored_files,
      members,
      member_qr_tokens,
      membership_plans,
      membership_plan_branches,
      member_memberships,
      member_membership_branches,
      membership_freezes,
      attendance_sessions,
      attendance_corrections,
      member_payments,
      member_refunds,
      operating_expenses,
      financial_adjustments,
      notification_logs
    TO gympulse_app;

    -- Join tables allow branch reassignment deletes
    GRANT DELETE ON membership_plan_branches, member_membership_branches TO gympulse_app;

    -- Strictly append-only audit/correction/refund/adjustment ledgers (R16, R24, R39)
    REVOKE UPDATE, DELETE ON attendance_corrections, member_refunds, financial_adjustments FROM gympulse_app;

    -- Never allow destructive DELETE of core operational/financial history from app role
    REVOKE DELETE ON
      stored_files,
      members,
      member_qr_tokens,
      membership_plans,
      member_memberships,
      membership_freezes,
      attendance_sessions,
      member_payments,
      operating_expenses,
      notification_logs
    FROM gympulse_app;
  END IF;
END
$$;
