-- ============================================================================
-- Migration 0023: v5 Phase 5 — Separate-Realm Member Portal (Staff-Issued Code)
-- Applied to dev-v5 ONLY during development. Apply to production at merge time.
-- ALL new tables have organization_id, ENABLE + FORCE ROW LEVEL SECURITY,
-- strict isolation policies, and least-privilege gympulse_app grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS member_portal_codes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id         uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  code_hash         text NOT NULL,
  issued_by_user_id uuid NOT NULL REFERENCES users(id),
  expires_at        timestamptz NOT NULL,
  attempt_count     integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  used_at           timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_codes_org_member
  ON member_portal_codes(organization_id, member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_portal_codes_active_lookup
  ON member_portal_codes(code_hash)
  WHERE used_at IS NULL AND revoked_at IS NULL;

ALTER TABLE member_portal_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_portal_codes FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'member_portal_codes' AND policyname = 'org_isolation_member_portal_codes') THEN
    CREATE POLICY org_isolation_member_portal_codes ON member_portal_codes
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS member_portal_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  member_id       uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token_hash      text NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_org_member
  ON member_portal_sessions(organization_id, member_id)
  WHERE revoked_at IS NULL;

ALTER TABLE member_portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_portal_sessions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'member_portal_sessions' AND policyname = 'org_isolation_member_portal_sessions') THEN
    CREATE POLICY org_isolation_member_portal_sessions ON member_portal_sessions
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- Minimal pre-tenant lookup functions (same pattern as auth_lookup_login_user in 0003).
-- Expose ONLY opaque IDs/timestamps required to bind the subsequent withTenantTx().
CREATE OR REPLACE FUNCTION portal_lookup_member_for_code(p_gym_slug text, p_gym_id text)
RETURNS TABLE (organization_id uuid, member_id uuid, org_name text, org_slug text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.id, m.id, o.name, o.slug::text
    FROM organizations o
    JOIN members m ON m.organization_id = o.id
   WHERE o.slug = p_gym_slug::citext
     AND m.gym_id = upper(trim(p_gym_id))
     AND m.deleted_at IS NULL
     AND m.status = 'active'
     AND o.status = 'active'
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION portal_lookup_session(p_token_hash text)
RETURNS TABLE (
  session_id uuid,
  organization_id uuid,
  member_id uuid,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, s.organization_id, s.member_id, s.expires_at, s.revoked_at
    FROM member_portal_sessions s
   WHERE s.token_hash = p_token_hash
   LIMIT 1;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON member_portal_codes, member_portal_sessions TO gympulse_app;
    GRANT EXECUTE ON FUNCTION portal_lookup_member_for_code(text, text) TO gympulse_app;
    GRANT EXECUTE ON FUNCTION portal_lookup_session(text) TO gympulse_app;
  END IF;
END
$$;
