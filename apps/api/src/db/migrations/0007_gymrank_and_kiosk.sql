-- ============================================================================
-- GYMPULSE — MIGRATION 0007: GYMRANK, PUBLIC ORG PROFILE & BRANCH KIOSK QR
-- Preserves ENABLE + FORCE ROW LEVEL SECURITY on every tenant table.
-- Exposes only 3 narrow SECURITY DEFINER helpers for public/aggregate lookups.
-- ============================================================================

-- 1. Customizable Gym Profile & GymRank flags on organizations
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS gymrank_opt_in boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS gymrank_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gymrank_disqualified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS logo_file_id uuid;

-- 2. Branch Entrance QR token for member self-service kiosk
ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS kiosk_token text;

UPDATE branches
   SET kiosk_token = encode(gen_random_bytes(16), 'hex')
 WHERE kiosk_token IS NULL;

ALTER TABLE branches
  ALTER COLUMN kiosk_token SET DEFAULT encode(gen_random_bytes(16), 'hex'),
  ALTER COLUMN kiosk_token SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_kiosk_token
  ON branches(kiosk_token);

-- 3. Allow self-service kiosk attendance & pending payments without forging a staff user ID
ALTER TABLE attendance_sessions
  ALTER COLUMN recorded_by_user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS is_self_service boolean NOT NULL DEFAULT false;

ALTER TABLE member_payments
  ALTER COLUMN recorded_by_user_id DROP NOT NULL;

-- 4. Narrow SECURITY DEFINER function: resolve active branch from kiosk token
CREATE OR REPLACE FUNCTION kiosk_resolve_branch(p_kiosk_token text)
RETURNS TABLE(organization_id uuid, branch_id uuid)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT b.organization_id, b.id AS branch_id
    FROM branches b
    JOIN organizations o ON o.id = b.organization_id
   WHERE b.kiosk_token = p_kiosk_token
     AND b.status = 'active'
     AND o.status = 'active'
   LIMIT 1;
$$;

-- 5. Narrow SECURITY DEFINER function: compute privacy-safe GymRank leaderboard aggregates
CREATE OR REPLACE FUNCTION gymrank_compute_leaderboard(p_since timestamptz)
RETURNS TABLE(
  organization_id uuid,
  name text,
  slug text,
  branding_json jsonb,
  logo_file_id uuid,
  gymrank_verified boolean,
  unique_visitors bigint,
  valid_visits bigint,
  active_memberships bigint
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    o.id AS organization_id,
    o.name,
    o.slug::text,
    COALESCE(o.branding_json, '{}'::jsonb) AS branding_json,
    o.logo_file_id,
    o.gymrank_verified,
    COALESCE(att.unique_visitors, 0)::bigint AS unique_visitors,
    COALESCE(att.valid_visits, 0)::bigint AS valid_visits,
    COALESCE(mem.active_memberships, 0)::bigint AS active_memberships
  FROM organizations o
  LEFT JOIN (
    SELECT
      a.organization_id,
      count(DISTINCT a.member_id) AS unique_visitors,
      count(*) AS valid_visits
    FROM attendance_sessions a
    WHERE a.sync_status = 'accepted'
      AND a.status <> 'cancelled'
      AND a.is_test_record = false
      AND a.check_in_at >= p_since
    GROUP BY a.organization_id
  ) att ON att.organization_id = o.id
  LEFT JOIN (
    SELECT
      mm.organization_id,
      count(*) AS active_memberships
    FROM member_memberships mm
    WHERE mm.status IN ('active', 'grace')
    GROUP BY mm.organization_id
  ) mem ON mem.organization_id = o.id
  WHERE o.status = 'active'
    AND o.gymrank_opt_in = true
    AND o.gymrank_disqualified = false;
$$;

-- 6. Narrow SECURITY DEFINER function: fetch public org logo metadata ONLY
CREATE OR REPLACE FUNCTION gymrank_get_logo_meta(p_org_id uuid)
RETURNS TABLE(organization_id uuid, object_key text, mime_type text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT f.organization_id, f.object_key, f.mime_type
    FROM organizations o
    JOIN stored_files f
      ON f.organization_id = o.id
     AND f.id = o.logo_file_id
   WHERE o.id = p_org_id
     AND o.status = 'active'
     AND f.deleted_at IS NULL
     AND f.malware_scan_status <> 'quarantined'
   LIMIT 1;
$$;

-- 7. Least-privilege EXECUTE grants for `gympulse_app`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT EXECUTE ON FUNCTION kiosk_resolve_branch(text) TO gympulse_app;
    GRANT EXECUTE ON FUNCTION gymrank_compute_leaderboard(timestamptz) TO gympulse_app;
    GRANT EXECUTE ON FUNCTION gymrank_get_logo_meta(uuid) TO gympulse_app;
  END IF;
END
$$;
