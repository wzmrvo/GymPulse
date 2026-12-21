-- ============================================================================
-- GYMPULSE — MIGRATION 0010: M7 UNIFIED BRANDS, PROFILES & VERIFICATION
-- Strictly separates: Ownership, Brand Identity, Organization, Branch, Verification.
-- Zero duplicate tables; zero brand-based tenant access bypass.
-- ============================================================================

-- 1. Extend existing brands table (reusable brand identity & ownership metadata)
ALTER TABLE brands
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS website_url text,
  ADD COLUMN IF NOT EXISTS brand_scope text NOT NULL DEFAULT 'independent'
    CHECK (brand_scope IN ('independent', 'local', 'national', 'international')),
  ADD COLUMN IF NOT EXISTS verified_owner_org_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_verified_brand boolean NOT NULL DEFAULT false;

-- 2. Extend existing organizations table (5-concept separation)
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS ownership_type text NOT NULL DEFAULT 'locally_owned'
    CHECK (ownership_type IN ('locally_owned', 'company_owned')),
  ADD COLUMN IF NOT EXISTS public_profile_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS profile_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'info_required', 'verified', 'rejected', 'suspended', 'revoked')),
  ADD COLUMN IF NOT EXISTS verification_badge_type text
    CHECK (verification_badge_type IS NULL OR verification_badge_type IN (
      'verified_independent_gym',
      'verified_branded_gym',
      'verified_franchise_location',
      'verified_corporate_location'
    ));

-- 3. Extend existing branches table (public operating info)
ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS contact_phone text,
  ADD COLUMN IF NOT EXISTS operating_hours_json jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 4. Organization Brand Affiliations (Tenant-RLS Table #30)
-- Brand affiliation NEVER grants cross-organization access or analytics permissions.
CREATE TABLE IF NOT EXISTS organization_brand_affiliations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL REFERENCES organizations(id),
  brand_id          uuid NOT NULL REFERENCES brands(id),
  affiliation_type  text NOT NULL CHECK (affiliation_type IN (
    'independent', 'local_brand', 'franchise', 'licensed', 'corporate_owned'
  )),
  status            text NOT NULL DEFAULT 'pending_review' CHECK (status IN (
    'claimed', 'pending_review', 'verified', 'rejected', 'revoked'
  )),
  evidence_note     text,
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id)
);
CREATE INDEX IF NOT EXISTS idx_brand_affiliations_brand ON organization_brand_affiliations(brand_id, status);

ALTER TABLE organization_brand_affiliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_brand_affiliations FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'organization_brand_affiliations'
      AND policyname = 'org_isolation_brand_affiliations'
  ) THEN
    CREATE POLICY org_isolation_brand_affiliations ON organization_brand_affiliations
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 5. GYMPULSE Verified Applications (Tenant-RLS Table #31)
-- Evidence documents remain private in stored_files and are never exposed on public endpoints.
CREATE TABLE IF NOT EXISTS verification_applications (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           uuid NOT NULL REFERENCES organizations(id),
  claimed_ownership_type    text NOT NULL CHECK (claimed_ownership_type IN ('locally_owned', 'company_owned')),
  claimed_brand_id          uuid REFERENCES brands(id) ON DELETE SET NULL,
  claimed_affiliation_type  text NOT NULL CHECK (claimed_affiliation_type IN (
    'independent', 'local_brand', 'franchise', 'licensed', 'corporate_owned'
  )),
  requested_badge_type      text NOT NULL CHECK (requested_badge_type IN (
    'verified_independent_gym',
    'verified_branded_gym',
    'verified_franchise_location',
    'verified_corporate_location'
  )),
  business_legal_name       text NOT NULL,
  business_address          text NOT NULL,
  evidence_summary          text NOT NULL,
  evidence_file_ids_json    jsonb NOT NULL DEFAULT '[]'::jsonb,
  status                    text NOT NULL DEFAULT 'pending_review' CHECK (status IN (
    'pending_review', 'info_required', 'verified', 'rejected', 'suspended', 'revoked'
  )),
  reviewer_user_id          uuid REFERENCES users(id),
  reviewer_notes            text,
  decision_reason           text,
  submitted_by              uuid REFERENCES users(id),
  reviewed_at               timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_verification_apps_org_created
  ON verification_applications(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verification_apps_status
  ON verification_applications(status, created_at DESC);

ALTER TABLE verification_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_applications FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'verification_applications'
      AND policyname = 'org_isolation_verification_apps'
  ) THEN
    CREATE POLICY org_isolation_verification_apps ON verification_applications
      USING (organization_id = app_current_org_id() OR app_is_super_admin())
      WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin());
  END IF;
END $$;

-- 6. Zero-PII Public Gym Directory & Profile Functions (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public_gym_directory_list(
  p_q text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_verified_only boolean DEFAULT false
)
RETURNS TABLE (
  organization_id uuid,
  name text,
  slug text,
  ownership_type text,
  branding_json jsonb,
  profile_json jsonb,
  logo_file_id uuid,
  verification_status text,
  verification_badge_type text,
  brand_name text,
  brand_affiliation_type text,
  brand_verified boolean,
  active_branch_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    o.id AS organization_id,
    o.name,
    o.slug::text AS slug,
    o.ownership_type,
    o.branding_json,
    o.profile_json,
    o.logo_file_id,
    o.verification_status,
    o.verification_badge_type,
    b.name AS brand_name,
    oba.affiliation_type AS brand_affiliation_type,
    COALESCE(oba.status = 'verified', false) AS brand_verified,
    (SELECT count(*) FROM branches br WHERE br.organization_id = o.id AND br.status = 'active') AS active_branch_count
  FROM organizations o
  LEFT JOIN organization_brand_affiliations oba ON oba.organization_id = o.id
  LEFT JOIN brands b ON b.id = oba.brand_id
  WHERE o.status = 'active'
    AND o.public_profile_enabled = true
    AND (NOT p_verified_only OR o.verification_status = 'verified')
    AND (
      p_q IS NULL OR btrim(p_q) = ''
      OR o.name ILIKE '%' || btrim(p_q) || '%'
      OR COALESCE(o.profile_json->>'category', '') ILIKE '%' || btrim(p_q) || '%'
      OR COALESCE(b.name, '') ILIKE '%' || btrim(p_q) || '%'
    )
    AND (
      p_city IS NULL OR btrim(p_city) = ''
      OR COALESCE(o.branding_json->>'city', '') ILIKE '%' || btrim(p_city) || '%'
      OR COALESCE(o.address_text, '') ILIKE '%' || btrim(p_city) || '%'
    )
  ORDER BY (o.verification_status = 'verified') DESC, o.name ASC
  LIMIT 100;
$$;

CREATE OR REPLACE FUNCTION public_gym_profile_get(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'organizationId', o.id,
    'name', o.name,
    'slug', o.slug::text,
    'ownershipType', o.ownership_type,
    'currencyCode', btrim(o.currency_code),
    'addressText', o.address_text,
    'branding', o.branding_json,
    'profile', o.profile_json,
    'logoUrl', CASE WHEN o.logo_file_id IS NOT NULL THEN '/api/v1/gymrank/logo/' || o.id::text ELSE NULL END,
    'verificationStatus', o.verification_status,
    'verificationBadgeType', o.verification_badge_type,
    'brand', CASE
      WHEN b.id IS NOT NULL THEN jsonb_build_object(
        'name', b.name,
        'scope', b.brand_scope,
        'websiteUrl', b.website_url,
        'affiliationType', oba.affiliation_type,
        'status', oba.status,
        'isVerifiedBrand', b.is_verified_brand
      )
      ELSE NULL
    END,
    'branches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', br.id,
        'name', br.name,
        'code', br.code,
        'addressText', br.address_text,
        'contactPhone', br.contact_phone,
        'operatingHours', COALESCE(NULLIF(br.operating_hours::text, '{}'), br.operating_hours_json::text)::jsonb,
        'isMain', br.is_main
      ) ORDER BY br.is_main DESC, br.name ASC)
      FROM branches br
      WHERE br.organization_id = o.id AND br.status = 'active'
    ), '[]'::jsonb),
    'publicPlans', CASE
      WHEN COALESCE((o.profile_json->>'showPublicPlans')::boolean, false) = true THEN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', p.name,
          'durationType', p.duration_type,
          'durationDays', p.duration_days,
          'priceCentavos', p.price_centavos,
          'currencyCode', btrim(p.currency_code),
          'branchAccessScope', p.branch_access_scope
        ) ORDER BY p.price_centavos ASC)
        FROM membership_plans p
        WHERE p.organization_id = o.id AND p.status = 'active'
      ), '[]'::jsonb)
      ELSE NULL
    END
  )
  FROM organizations o
  LEFT JOIN organization_brand_affiliations oba ON oba.organization_id = o.id
  LEFT JOIN brands b ON b.id = oba.brand_id
  WHERE lower(o.slug::text) = lower(btrim(p_slug))
    AND o.status = 'active'
    AND o.public_profile_enabled = true
  LIMIT 1;
$$;

-- 7. Least-Privilege Grants for gympulse_app (no DELETE on verification_applications)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gympulse_app') THEN
    GRANT SELECT, INSERT, UPDATE ON
      brands,
      organization_brand_affiliations,
      verification_applications
    TO gympulse_app;
    GRANT EXECUTE ON FUNCTION public_gym_directory_list(text, text, boolean) TO gympulse_app;
    GRANT EXECUTE ON FUNCTION public_gym_profile_get(text) TO gympulse_app;
  END IF;
END $$;
