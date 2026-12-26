-- ============================================================================
-- Migration 0024: Least-privilege SELECT grant on schema_migrations for
-- gympulse_app (used by GET /api/v1/ready and Super Admin v5-health).
-- Applied to dev-v5 ONLY during development. Apply to production at merge time.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app')
     AND EXISTS (
       SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'schema_migrations'
     )
  THEN
    GRANT SELECT ON TABLE public.schema_migrations TO gympulse_app;
  END IF;
END
$$;

-- Tighten portal_lookup_* functions: revoke PUBLIC execute, allow gympulse_app only.
DO $$
BEGIN
  IF to_regprocedure('public.portal_lookup_member_for_code(text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.portal_lookup_member_for_code(text, text) FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
      GRANT EXECUTE ON FUNCTION public.portal_lookup_member_for_code(text, text) TO gympulse_app;
    END IF;
  END IF;
  IF to_regprocedure('public.portal_lookup_session(text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.portal_lookup_session(text) FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
      GRANT EXECUTE ON FUNCTION public.portal_lookup_session(text) TO gympulse_app;
    END IF;
  END IF;
END
$$;
