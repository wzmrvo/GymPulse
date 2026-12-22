-- Narrow SECURITY DEFINER lookup returning only public-safe plan badge metadata
-- (plan code, display name, badge color) for GymRank leaderboard seals.
-- Zero pricing, billing, member PII, or financial data exposed.

CREATE OR REPLACE FUNCTION gymrank_get_plan_badges()
RETURNS TABLE(
  organization_id uuid,
  plan_code text,
  plan_name text,
  badge_color text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    os.organization_id,
    sp.code::text AS plan_code,
    sp.name::text AS plan_name,
    COALESCE(sp.badge_color, '#111827')::text AS badge_color
  FROM organization_subscriptions os
  JOIN subscription_plans sp ON sp.id = os.plan_id;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT EXECUTE ON FUNCTION gymrank_get_plan_badges() TO gympulse_app;
  END IF;
END
$$;
