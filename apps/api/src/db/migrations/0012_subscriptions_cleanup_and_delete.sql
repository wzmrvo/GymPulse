-- M8 Follow-up: Remove legacy archived tiers (local, growth, network, global)
-- so exactly the 3 official primary tiers (solo_gym, multi_branch, enterprise)
-- exist by default, and grant DELETE on subscription_plans to gympulse_app so
-- Super Admin can add, edit, and delete plans cleanly.

-- 1. Safety migration: reassign any organization_subscriptions still pointing to legacy plans.
UPDATE organization_subscriptions os
   SET plan_id = target.id,
       updated_at = now()
  FROM subscription_plans legacy
  JOIN subscription_plans target
    ON target.code = CASE legacy.code
      WHEN 'local' THEN 'solo_gym'
      WHEN 'growth' THEN 'multi_branch'
      WHEN 'network' THEN 'enterprise'
      WHEN 'global' THEN 'enterprise'
    END
 WHERE os.plan_id = legacy.id
   AND legacy.code IN ('local', 'growth', 'network', 'global');

-- 2. Delete legacy archived plans.
DELETE FROM subscription_plans
 WHERE code IN ('local', 'growth', 'network', 'global');

-- 3. Grant DELETE on subscription_plans to least-privilege app role for Super Admin CRUD.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT DELETE ON subscription_plans TO gympulse_app;
  END IF;
END
$$;
