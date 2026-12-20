-- ============================================================================
-- GYMPULSE — MIGRATION 0003: LEAST-PRIVILEGE LOGIN ORG LOOKUP
-- Preserves strict fail-closed FORCE RLS on `organization_memberships` while
-- allowing `/auth/login` (after password verification) to discover the active
-- organization_id for the authenticated user_id ONLY.
-- ============================================================================

CREATE OR REPLACE FUNCTION auth_lookup_active_org_for_login(p_user_id uuid)
RETURNS TABLE (organization_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT om.organization_id
    FROM public.organization_memberships om
   WHERE om.user_id = p_user_id
     AND om.status = 'active'
   ORDER BY om.created_at ASC
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION auth_lookup_active_org_for_login(uuid) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT EXECUTE ON FUNCTION auth_lookup_active_org_for_login(uuid) TO gympulse_app;
  END IF;
END
$$;
