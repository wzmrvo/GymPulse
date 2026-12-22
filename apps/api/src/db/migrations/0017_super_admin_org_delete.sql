-- ============================================================================
-- Migration 0017: Super Admin Guarded Permanent Organization Deletion
-- Provides a SECURITY DEFINER function so gympulse_app NEVER holds raw DELETE
-- grants on audit_logs, member_payments, or organizations — while giving
-- Super Admin full atomic DB deletion authority for suspended, archived,
-- or pending_deletion organizations (with active legal-hold & audit protection).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.super_admin_delete_organization(
  p_org_id uuid,
  p_actor_user_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org RECORD;
  v_member_count bigint := 0;
  v_branch_count bigint := 0;
  v_payment_count bigint := 0;
  v_hold_exists boolean := false;
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'Audit reason must be at least 10 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT id, name, slug, status::text AS status, lifecycle_status
    INTO v_org
    FROM public.organizations
   WHERE id = p_org_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_org.status = 'active' AND v_org.lifecycle_status = 'active' THEN
    RAISE EXCEPTION 'Organization must be suspended, archived, or pending_deletion before permanent deletion.' USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.legal_holds
     WHERE (organization_id = p_org_id OR organization_id IS NULL)
       AND status = 'active'
  ) INTO v_hold_exists;

  IF v_hold_exists THEN
    RAISE EXCEPTION 'Permanent deletion blocked by an active legal hold.' USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_branch_count  FROM public.branches        WHERE organization_id = p_org_id;
  SELECT count(*) INTO v_member_count  FROM public.members         WHERE organization_id = p_org_id;
  SELECT count(*) INTO v_payment_count FROM public.member_payments WHERE organization_id = p_org_id;

  -- Record immutable platform audit event BEFORE deleting org rows
  INSERT INTO public.audit_logs (
    organization_id, branch_id, actor_user_id, actor_role, action,
    entity_type, entity_id, reason, before_json, after_json, is_platform_event
  ) VALUES (
    NULL, NULL, p_actor_user_id, 'super_admin', 'super_admin.org_permanently_deleted',
    'organization', p_org_id::text, trim(p_reason),
    jsonb_build_object(
      'name', v_org.name,
      'slug', v_org.slug,
      'status', v_org.status,
      'lifecycleStatus', v_org.lifecycle_status,
      'branchCount', v_branch_count,
      'memberCount', v_member_count,
      'paymentCount', v_payment_count
    ),
    jsonb_build_object('permanentlyDeleted', true),
    true
  );

  -- Delete all child rows referencing branches / members / organizations in safe FK order
  DELETE FROM public.access_decisions                WHERE organization_id = p_org_id;
  DELETE FROM public.member_import_jobs              WHERE organization_id = p_org_id;
  DELETE FROM public.attendance_corrections          WHERE organization_id = p_org_id;
  DELETE FROM public.attendance_sessions             WHERE organization_id = p_org_id;
  DELETE FROM public.membership_freezes              WHERE organization_id = p_org_id;
  DELETE FROM public.member_membership_branches      WHERE organization_id = p_org_id;
  DELETE FROM public.member_refunds                  WHERE organization_id = p_org_id;
  DELETE FROM public.member_payments                 WHERE organization_id = p_org_id;
  DELETE FROM public.member_memberships              WHERE organization_id = p_org_id;
  DELETE FROM public.member_qr_tokens                WHERE organization_id = p_org_id;
  DELETE FROM public.membership_plan_branches        WHERE organization_id = p_org_id;
  DELETE FROM public.membership_plans                WHERE organization_id = p_org_id;
  DELETE FROM public.financial_adjustments           WHERE organization_id = p_org_id;
  DELETE FROM public.operating_expenses              WHERE organization_id = p_org_id;
  DELETE FROM public.notification_logs               WHERE organization_id = p_org_id;
  DELETE FROM public.members                         WHERE organization_id = p_org_id;
  DELETE FROM public.stored_files                    WHERE organization_id = p_org_id;
  DELETE FROM public.staff_branch_assignments        WHERE organization_id = p_org_id;
  DELETE FROM public.branch_addition_requests        WHERE organization_id = p_org_id;
  DELETE FROM public.organization_memberships        WHERE organization_id = p_org_id;
  DELETE FROM public.subscription_billing_records    WHERE organization_id = p_org_id;
  DELETE FROM public.organization_addons             WHERE organization_id = p_org_id;
  DELETE FROM public.organization_subscriptions      WHERE organization_id = p_org_id;
  DELETE FROM public.reporting_permissions           WHERE parent_org_id = p_org_id OR child_org_id = p_org_id;
  DELETE FROM public.organization_relationships      WHERE parent_org_id = p_org_id OR child_org_id = p_org_id;
  DELETE FROM public.organization_brand_affiliations WHERE organization_id = p_org_id;
  DELETE FROM public.verification_applications       WHERE organization_id = p_org_id;
  DELETE FROM public.gymrank_disputes                WHERE organization_id = p_org_id;
  DELETE FROM public.legal_holds                     WHERE organization_id = p_org_id;
  DELETE FROM public.deletion_requests               WHERE organization_id = p_org_id;
  DELETE FROM public.support_tickets                 WHERE organization_id = p_org_id;
  DELETE FROM public.audit_logs                      WHERE organization_id = p_org_id;
  DELETE FROM public.branches                        WHERE organization_id = p_org_id;

  -- Delete organization itself (cascades sessions, sms_credit_ledger, billing_nudges,
  -- staff_access_profiles, member_erasure_requests, org_usage_*, onboarding_progress,
  -- subscription_history; sets brands.verified_owner_org_id = NULL)
  DELETE FROM public.organizations WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'organizationId', p_org_id,
    'name', v_org.name,
    'slug', v_org.slug,
    'branchCount', v_branch_count,
    'memberCount', v_member_count,
    'paymentCount', v_payment_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.super_admin_delete_organization(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.super_admin_delete_organization(uuid, uuid, text) TO gympulse_app;
