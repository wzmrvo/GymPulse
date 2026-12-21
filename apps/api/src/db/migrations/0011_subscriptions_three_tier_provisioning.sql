-- ============================================================================
-- GYMPULSE — MIGRATION 0011: M8 THREE-TIER SUBSCRIPTIONS, PRICING & PROVISIONING
-- Official 3 primary tiers: Solo Gym, Multi-Branch, Enterprise (Chain & Franchise
-- consolidated into Enterprise). Legacy tiers archived with zero data loss.
-- Provisional pricing seeded cleanly so Super Admin can edit/add/archive plans.
-- ============================================================================

-- 1. Extend subscription_plans
ALTER TABLE subscription_plans
  ADD COLUMN IF NOT EXISTS included_branches integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS additional_branch_annual_centavos bigint,
  ADD COLUMN IF NOT EXISTS pricing_status text NOT NULL DEFAULT 'provisional'
    CHECK (pricing_status IN ('provisional', 'approved')),
  ADD COLUMN IF NOT EXISTS badge_label text,
  ADD COLUMN IF NOT EXISTS badge_color text,
  ADD COLUMN IF NOT EXISTS badge_public_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sms_monthly_allowance integer,
  ADD COLUMN IF NOT EXISTS max_custom_roles integer,
  ADD COLUMN IF NOT EXISTS max_active_promo_codes integer,
  ADD COLUMN IF NOT EXISTS max_winback_automations integer,
  ADD COLUMN IF NOT EXISTS audit_log_retention_days integer,
  ADD COLUMN IF NOT EXISTS support_sla_label text,
  ADD COLUMN IF NOT EXISTS display_order integer NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS is_primary_tier boolean NOT NULL DEFAULT false;

-- 2. Upsert the 3 official primary tiers (all editable via Super Admin)
INSERT INTO subscription_plans (
  code, name, description,
  monthly_price_centavos, annual_price_centavos, currency_code,
  included_branches, max_branches,
  additional_branch_price_centavos, additional_branch_annual_centavos,
  max_staff, max_storage_mb, max_members,
  analytics_tier, support_level, support_sla_label,
  max_custom_roles, max_active_promo_codes, max_winback_automations, audit_log_retention_days,
  badge_label, badge_color, badge_public_visible,
  display_order, is_primary_tier, pricing_status, is_proposed_default,
  grandfather_existing, trial_days, status,
  entitlements_json
)
VALUES
  (
    'solo_gym',
    'Solo Gym',
    'For independent gyms operating a single location.',
    129000, 1290000, 'PHP',
    1, 1,
    NULL, NULL,
    NULL, NULL, NULL,
    'basic', 'standard', 'Email support (2 business days)',
    0, 0, 0, 0,
    'Solo Gym', '#475569', false,
    1, true, 'provisional', true,
    true, 30, 'active',
    '{"core_operations":true,"csv_export":true,"public_profile":true,"learning_center":true,"value_report_one_number":true,"multi_branch_dashboard":false,"branch_member_transfers":false,"online_payments":false,"promo_codes":false,"winback_automations":false,"basic_insights":false,"advanced_analytics":false,"standard_audit_log":false,"custom_roles":false,"api_access":false,"brand_governance":false,"cross_branch_memberships":false}'::jsonb
  ),
  (
    'multi_branch',
    'Multi-Branch',
    'For growing gym businesses managing multiple locations under one ownership and organization.',
    249000, 2490000, 'PHP',
    1, NULL,
    49500, 495000,
    NULL, NULL, NULL,
    'standard', 'standard', 'Email support (1 business day)',
    3, 3, 1, 30,
    'Multi-Branch', '#0066FF', false,
    2, true, 'provisional', true,
    true, 30, 'active',
    '{"core_operations":true,"csv_export":true,"public_profile":true,"learning_center":true,"value_report_one_number":true,"value_report_full":true,"multi_branch_dashboard":true,"branch_member_transfers":true,"online_payments":true,"promo_codes":true,"winback_automations":true,"basic_insights":true,"advanced_analytics":false,"standard_audit_log":true,"custom_roles":true,"api_access":false,"brand_governance":false,"cross_branch_memberships":false}'::jsonb
  ),
  (
    'enterprise',
    'Enterprise',
    'For large gym networks, chains, corporate-owned organizations, franchise operators, and brand organizations.',
    799000, 7990000, 'PHP',
    1, NULL,
    59000, 590000,
    NULL, NULL, NULL,
    'enterprise', 'dedicated', 'Named priority support & onboarding',
    NULL, NULL, NULL, NULL,
    'Enterprise', '#0B132B', false,
    3, true, 'provisional', true,
    true, 30, 'active',
    '{"core_operations":true,"csv_export":true,"public_profile":true,"learning_center":true,"value_report_one_number":true,"value_report_full":true,"multi_branch_dashboard":true,"branch_member_transfers":true,"online_payments":true,"promo_codes":true,"winback_automations":true,"basic_insights":true,"advanced_analytics":true,"standard_audit_log":true,"custom_roles":true,"api_access":true,"brand_governance":true,"cross_branch_memberships":true,"scheduled_reports":true,"approval_workflows":true}'::jsonb
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  monthly_price_centavos = COALESCE(subscription_plans.monthly_price_centavos, EXCLUDED.monthly_price_centavos),
  annual_price_centavos = COALESCE(subscription_plans.annual_price_centavos, EXCLUDED.annual_price_centavos),
  included_branches = EXCLUDED.included_branches,
  max_branches = EXCLUDED.max_branches,
  additional_branch_price_centavos = COALESCE(subscription_plans.additional_branch_price_centavos, EXCLUDED.additional_branch_price_centavos),
  additional_branch_annual_centavos = COALESCE(subscription_plans.additional_branch_annual_centavos, EXCLUDED.additional_branch_annual_centavos),
  analytics_tier = EXCLUDED.analytics_tier,
  support_level = EXCLUDED.support_level,
  support_sla_label = EXCLUDED.support_sla_label,
  max_custom_roles = EXCLUDED.max_custom_roles,
  max_active_promo_codes = EXCLUDED.max_active_promo_codes,
  max_winback_automations = EXCLUDED.max_winback_automations,
  audit_log_retention_days = EXCLUDED.audit_log_retention_days,
  badge_label = EXCLUDED.badge_label,
  badge_color = EXCLUDED.badge_color,
  display_order = EXCLUDED.display_order,
  is_primary_tier = true,
  entitlements_json = EXCLUDED.entitlements_json,
  status = 'active',
  updated_at = now();

-- 3. Safely migrate existing subscriptions from legacy tiers & archive legacy plans
UPDATE organization_subscriptions os
   SET plan_id = (SELECT id FROM subscription_plans WHERE code = 'solo_gym' LIMIT 1)
 WHERE os.plan_id IN (SELECT id FROM subscription_plans WHERE code = 'local');

UPDATE organization_subscriptions os
   SET plan_id = (SELECT id FROM subscription_plans WHERE code = 'multi_branch' LIMIT 1)
 WHERE os.plan_id IN (SELECT id FROM subscription_plans WHERE code = 'growth');

UPDATE organization_subscriptions os
   SET plan_id = (SELECT id FROM subscription_plans WHERE code = 'enterprise' LIMIT 1)
 WHERE os.plan_id IN (SELECT id FROM subscription_plans WHERE code IN ('network', 'global'));

UPDATE subscription_plans
   SET status = 'archived', is_primary_tier = false, updated_at = now()
 WHERE code IN ('local', 'growth', 'network', 'global');

-- 4. Extend organization_subscriptions statuses & snapshot fields
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'organization_subscriptions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE organization_subscriptions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE organization_subscriptions
  ADD CONSTRAINT organization_subscriptions_status_check
  CHECK (status IN ('preview', 'pending_payment', 'trialing', 'active', 'grace', 'past_due', 'suspended', 'expired', 'cancelled'));

ALTER TABLE organization_subscriptions
  ADD COLUMN IF NOT EXISTS selected_branch_count integer NOT NULL DEFAULT 1 CHECK (selected_branch_count >= 1),
  ADD COLUMN IF NOT EXISTS pricing_snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS price_locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS activated_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_subs_idempotency
  ON organization_subscriptions(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 5. Extend subscription_addons & seed proposed operational add-ons
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'subscription_addons'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%addon_type%'
  LOOP
    EXECUTE format('ALTER TABLE subscription_addons DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE subscription_addons
  ADD CONSTRAINT subscription_addons_addon_type_check
  CHECK (addon_type IN ('extra_branch', 'extra_storage_mb', 'extra_staff', 'sms_credits', 'integration', 'support'));

ALTER TABLE subscription_addons
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS billing_frequency text NOT NULL DEFAULT 'monthly'
    CHECK (billing_frequency IN ('monthly', 'one_time', 'usage')),
  ADD COLUMN IF NOT EXISTS eligible_plan_codes_json jsonb NOT NULL DEFAULT '["solo_gym","multi_branch","enterprise"]'::jsonb,
  ADD COLUMN IF NOT EXISTS annual_discount_eligible boolean NOT NULL DEFAULT false;

INSERT INTO subscription_addons (
  code, name, description, addon_type, unit_quantity, monthly_price_centavos,
  currency_code, billing_frequency, eligible_plan_codes_json, annual_discount_eligible,
  is_proposed_default, status
)
VALUES
  (
    'sms_pack_500',
    'SMS Credits Pack (500)',
    'Additional SMS reminder credits. Direct operational cost — excluded from annual discounts.',
    'sms_credits', 500, NULL, 'PHP', 'one_time',
    '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'
  ),
  (
    'extra_storage_5gb',
    'Extra Storage (+5 GB)',
    'Additional organization-wide object storage allowance.',
    'extra_storage_mb', 5120, NULL, 'PHP', 'monthly',
    '["solo_gym","multi_branch","enterprise"]'::jsonb, false, true, 'active'
  )
ON CONFLICT (code) DO NOTHING;

-- 6. Append-only Subscription History (Tenant-RLS Table #32)
CREATE TABLE IF NOT EXISTS subscription_history (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id       uuid NOT NULL REFERENCES organization_subscriptions(id) ON DELETE CASCADE,
  event_type            text NOT NULL,
  from_plan_code        text,
  to_plan_code          text,
  from_status           text,
  to_status             text,
  billing_period        text,
  branch_count          integer,
  pricing_snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason                text,
  actor_user_id         uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sub_history_org_created
  ON subscription_history(organization_id, created_at DESC);

ALTER TABLE subscription_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_history FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'subscription_history'
      AND policyname = 'org_isolation_subscription_history'
  ) THEN
    CREATE POLICY org_isolation_subscription_history ON subscription_history
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 7. Public Subscription Catalog (zero private tenant data)
CREATE OR REPLACE FUNCTION public_subscription_catalog_get()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'plans', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'code', p.code,
        'name', p.name,
        'description', p.description,
        'monthlyPriceCentavos', p.monthly_price_centavos,
        'annualPriceCentavos', p.annual_price_centavos,
        'currencyCode', btrim(p.currency_code),
        'includedBranches', p.included_branches,
        'maxBranches', p.max_branches,
        'additionalBranchPriceCentavos', p.additional_branch_price_centavos,
        'additionalBranchAnnualCentavos', p.additional_branch_annual_centavos,
        'maxStaff', p.max_staff,
        'maxStorageMb', p.max_storage_mb,
        'maxMembers', p.max_members,
        'analyticsTier', p.analytics_tier,
        'supportLevel', p.support_level,
        'supportSlaLabel', p.support_sla_label,
        'smsMonthlyAllowance', p.sms_monthly_allowance,
        'maxCustomRoles', p.max_custom_roles,
        'maxActivePromoCodes', p.max_active_promo_codes,
        'maxWinbackAutomations', p.max_winback_automations,
        'auditLogRetentionDays', p.audit_log_retention_days,
        'badgeLabel', p.badge_label,
        'badgeColor', p.badge_color,
        'badgePublicVisible', p.badge_public_visible,
        'displayOrder', p.display_order,
        'isPrimaryTier', p.is_primary_tier,
        'pricingStatus', p.pricing_status,
        'isProposedDefault', p.is_proposed_default,
        'entitlements', p.entitlements_json,
        'trialDays', p.trial_days
      ) ORDER BY p.display_order ASC, p.name ASC)
      FROM subscription_plans p
      WHERE p.status = 'active' AND p.is_primary_tier = true
    ), '[]'::jsonb),
    'addons', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', a.id,
        'code', a.code,
        'name', a.name,
        'description', a.description,
        'addonType', a.addon_type,
        'unitQuantity', a.unit_quantity,
        'monthlyPriceCentavos', a.monthly_price_centavos,
        'currencyCode', btrim(a.currency_code),
        'billingFrequency', a.billing_frequency,
        'eligiblePlanCodes', a.eligible_plan_codes_json,
        'annualDiscountEligible', a.annual_discount_eligible,
        'isProposedDefault', a.is_proposed_default
      ) ORDER BY a.code ASC)
      FROM subscription_addons a
      WHERE a.status = 'active'
    ), '[]'::jsonb)
  );
$$;

-- 8. Least-Privilege Grants for gympulse_app (subscription_history is append-only)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT ON subscription_history TO gympulse_app;
    GRANT EXECUTE ON FUNCTION public_subscription_catalog_get() TO gympulse_app;
  END IF;
END $$;
