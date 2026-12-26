-- ============================================================================
-- Migration 0020: v5 Phase 1 — Enable & FORCE RLS on deletion_requests
-- `sessions` stays pre-tenant for token_hash lookup in requireAuth (documented
-- auth table). `deletion_requests` holds org-scoped governance records and
-- MUST enforce ENABLE + FORCE ROW LEVEL SECURITY.
-- ============================================================================

ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE deletion_requests FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE tablename = 'deletion_requests'
       AND policyname = 'org_isolation_deletion_requests'
  ) THEN
    CREATE POLICY org_isolation_deletion_requests ON deletion_requests
      USING (
        app_is_super_admin()
        OR (organization_id IS NOT NULL AND organization_id = app_current_org_id())
      )
      WITH CHECK (
        app_is_super_admin()
        OR (organization_id IS NOT NULL AND organization_id = app_current_org_id())
      );
  END IF;
END $$;
