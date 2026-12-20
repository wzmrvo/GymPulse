-- ============================================================================
-- GYMPULSE — MIGRATION 0002: M1 LEAST-PRIVILEGE GRANTS FOR `gympulse_app`
-- Safe/idempotent if `gympulse_app` does not exist yet during initial migrate.
-- `bootstrap-role.ts` creates the role (NOBYPASSRLS) and re-applies grants.
-- ============================================================================

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT USAGE ON SCHEMA public TO gympulse_app;
    GRANT SELECT, INSERT, UPDATE ON
      brands,
      users,
      sessions,
      organizations,
      branches,
      branch_addition_requests,
      organization_memberships,
      staff_branch_assignments,
      audit_logs
    TO gympulse_app;
    -- sessions & staff_branch_assignments support cleanup/reassignment deletes
    GRANT DELETE ON sessions, staff_branch_assignments TO gympulse_app;
    -- Append-only audit logs (R39)
    REVOKE UPDATE, DELETE ON audit_logs FROM gympulse_app;
    -- Never allow deleting core tenant/identity history from app role
    REVOKE DELETE ON organizations, branches, organization_memberships FROM gympulse_app;
    GRANT EXECUTE ON FUNCTION app_current_org_id(), app_current_user_id(), app_is_super_admin() TO gympulse_app;
  END IF;
END
$$;
