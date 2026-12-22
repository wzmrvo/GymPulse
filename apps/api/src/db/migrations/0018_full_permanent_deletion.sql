-- ============================================================================
-- Migration 0018: Full DB-Connected Permanent Deletion Functions
-- Covers:
--   1. Members + ALL child rows (check-in/out, corrections, freezes, memberships,
--      payments, refunds, QR tokens, notifications, access decisions, photo rows)
--   2. Stored files (reclaims DB row + returns object_key for physical delete)
--   3. Attendance sessions (+ corrections)
--   4. Updated super_admin_delete_organization returning objectKeys[] for disk cleanup
-- All SECURITY DEFINER so normal tenant code paths never hold raw DELETE grants.
-- ============================================================================

-- 1. Permanent member + all associated data deletion
CREATE OR REPLACE FUNCTION public.purge_member_permanently(
  p_org_id uuid,
  p_member_id uuid,
  p_actor_user_id uuid,
  p_actor_role text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_member RECORD;
  v_hold_exists boolean := false;
  v_session_cnt bigint := 0;
  v_membership_cnt bigint := 0;
  v_payment_cnt bigint := 0;
  v_refund_cnt bigint := 0;
  v_notif_cnt bigint := 0;
  v_file_cnt bigint := 0;
  v_reclaimed_bytes bigint := 0;
  v_object_keys jsonb := '[]'::jsonb;
  v_file_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'Audit reason must be at least 10 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT id, gym_id, full_name, photo_file_id, home_branch_id
    INTO v_member
    FROM public.members
   WHERE organization_id = p_org_id AND id = p_member_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.legal_holds
     WHERE (organization_id = p_org_id OR organization_id IS NULL)
       AND status = 'active'
  ) INTO v_hold_exists;

  IF v_hold_exists THEN
    RAISE EXCEPTION 'Permanent deletion blocked by an active legal hold.' USING ERRCODE = '23514';
  END IF;

  -- Gather linked photo/document files belonging to this member
  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[]),
         COALESCE(jsonb_agg(object_key), '[]'::jsonb),
         COALESCE(sum(size_bytes), 0),
         count(*)
    INTO v_file_ids, v_object_keys, v_reclaimed_bytes, v_file_cnt
    FROM public.stored_files
   WHERE organization_id = p_org_id
     AND (
       (v_member.photo_file_id IS NOT NULL AND id = v_member.photo_file_id)
       OR (entity_type IN ('member_photo', 'member_document') AND entity_id = p_member_id)
     );

  -- Delete dependent leaf rows in safe FK order
  DELETE FROM public.attendance_corrections
   WHERE organization_id = p_org_id
     AND attendance_session_id IN (
       SELECT id FROM public.attendance_sessions
        WHERE organization_id = p_org_id AND member_id = p_member_id
     );

  DELETE FROM public.attendance_sessions
   WHERE organization_id = p_org_id AND member_id = p_member_id;
  GET DIAGNOSTICS v_session_cnt = ROW_COUNT;

  DELETE FROM public.membership_freezes
   WHERE organization_id = p_org_id
     AND member_membership_id IN (
       SELECT id FROM public.member_memberships
        WHERE organization_id = p_org_id AND member_id = p_member_id
     );

  DELETE FROM public.member_membership_branches
   WHERE organization_id = p_org_id
     AND member_membership_id IN (
       SELECT id FROM public.member_memberships
        WHERE organization_id = p_org_id AND member_id = p_member_id
     );

  DELETE FROM public.member_refunds
   WHERE organization_id = p_org_id
     AND original_payment_id IN (
       SELECT id FROM public.member_payments
        WHERE organization_id = p_org_id AND member_id = p_member_id
     );
  GET DIAGNOSTICS v_refund_cnt = ROW_COUNT;

  DELETE FROM public.member_payments
   WHERE organization_id = p_org_id AND member_id = p_member_id;
  GET DIAGNOSTICS v_payment_cnt = ROW_COUNT;

  DELETE FROM public.notification_logs
   WHERE organization_id = p_org_id AND member_id = p_member_id;
  GET DIAGNOSTICS v_notif_cnt = ROW_COUNT;

  DELETE FROM public.member_memberships
   WHERE organization_id = p_org_id AND member_id = p_member_id;
  GET DIAGNOSTICS v_membership_cnt = ROW_COUNT;

  DELETE FROM public.member_qr_tokens
   WHERE organization_id = p_org_id AND member_id = p_member_id;

  DELETE FROM public.access_decisions
   WHERE organization_id = p_org_id AND member_id = p_member_id;

  DELETE FROM public.member_erasure_requests
   WHERE organization_id = p_org_id AND member_id = p_member_id;

  -- Unlink photo_file_id before deleting stored_files
  UPDATE public.members
     SET photo_file_id = NULL
   WHERE organization_id = p_org_id AND id = p_member_id;

  IF array_length(v_file_ids, 1) IS NOT NULL THEN
    DELETE FROM public.stored_files
     WHERE organization_id = p_org_id AND id = ANY(v_file_ids);
  END IF;

  -- Finally delete member row
  DELETE FROM public.members
   WHERE organization_id = p_org_id AND id = p_member_id;

  -- Write immutable audit event (never stores full member PII beyond gym_id)
  INSERT INTO public.audit_logs (
    organization_id, branch_id, actor_user_id, actor_role, action,
    entity_type, entity_id, reason, before_json, after_json, is_platform_event
  ) VALUES (
    p_org_id, v_member.home_branch_id, p_actor_user_id, p_actor_role,
    'governance.member_permanently_deleted',
    'member', p_member_id::text, trim(p_reason),
    jsonb_build_object(
      'gymId', v_member.gym_id,
      'attendanceSessionsDeleted', v_session_cnt,
      'membershipsDeleted', v_membership_cnt,
      'paymentsDeleted', v_payment_cnt,
      'refundsDeleted', v_refund_cnt,
      'notificationsDeleted', v_notif_cnt,
      'filesDeleted', v_file_cnt,
      'reclaimedBytes', v_reclaimed_bytes
    ),
    jsonb_build_object('permanentlyDeleted', true),
    false
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'memberId', p_member_id,
    'gymId', v_member.gym_id,
    'attendanceSessionsDeleted', v_session_cnt,
    'membershipsDeleted', v_membership_cnt,
    'paymentsDeleted', v_payment_cnt,
    'refundsDeleted', v_refund_cnt,
    'notificationsDeleted', v_notif_cnt,
    'filesDeleted', v_file_cnt,
    'reclaimedBytes', v_reclaimed_bytes,
    'objectKeys', v_object_keys
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_member_permanently(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_member_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;

-- 2. Permanent single file deletion (reclaims DB row + returns object_key for physical delete)
CREATE OR REPLACE FUNCTION public.purge_file_permanently(
  p_org_id uuid,
  p_file_id uuid,
  p_actor_user_id uuid,
  p_actor_role text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_file RECORD;
  v_hold_exists boolean := false;
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'Audit reason must be at least 10 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT id, branch_id, object_key, entity_type, size_bytes
    INTO v_file
    FROM public.stored_files
   WHERE organization_id = p_org_id AND id = p_file_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.legal_holds
     WHERE (organization_id = p_org_id OR organization_id IS NULL)
       AND status = 'active'
  ) INTO v_hold_exists;

  IF v_hold_exists THEN
    RAISE EXCEPTION 'Permanent deletion blocked by an active legal hold.' USING ERRCODE = '23514';
  END IF;

  UPDATE public.members            SET photo_file_id = NULL   WHERE organization_id = p_org_id AND photo_file_id = p_file_id;
  UPDATE public.operating_expenses SET receipt_file_id = NULL WHERE organization_id = p_org_id AND receipt_file_id = p_file_id;
  UPDATE public.organizations      SET logo_file_id = NULL    WHERE id = p_org_id              AND logo_file_id = p_file_id;

  DELETE FROM public.stored_files WHERE organization_id = p_org_id AND id = p_file_id;

  INSERT INTO public.audit_logs (
    organization_id, branch_id, actor_user_id, actor_role, action,
    entity_type, entity_id, reason, before_json, after_json, is_platform_event
  ) VALUES (
    p_org_id, v_file.branch_id, p_actor_user_id, p_actor_role,
    'governance.file_permanently_deleted',
    'stored_file', p_file_id::text, trim(p_reason),
    jsonb_build_object('entityType', v_file.entity_type, 'sizeBytes', v_file.size_bytes),
    jsonb_build_object('permanentlyDeleted', true),
    false
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'fileId', p_file_id,
    'objectKey', v_file.object_key,
    'reclaimedBytes', v_file.size_bytes
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_file_permanently(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_file_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;

-- 3. Permanent single attendance session (+ corrections) deletion
CREATE OR REPLACE FUNCTION public.purge_attendance_permanently(
  p_org_id uuid,
  p_session_id uuid,
  p_actor_user_id uuid,
  p_actor_role text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session RECORD;
  v_hold_exists boolean := false;
BEGIN
  IF p_reason IS NULL OR length(trim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'Audit reason must be at least 10 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT id, branch_id, member_id, check_in_at
    INTO v_session
    FROM public.attendance_sessions
   WHERE organization_id = p_org_id AND id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance session not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.legal_holds
     WHERE (organization_id = p_org_id OR organization_id IS NULL)
       AND status = 'active'
  ) INTO v_hold_exists;

  IF v_hold_exists THEN
    RAISE EXCEPTION 'Permanent deletion blocked by an active legal hold.' USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.attendance_corrections WHERE organization_id = p_org_id AND attendance_session_id = p_session_id;
  DELETE FROM public.attendance_sessions    WHERE organization_id = p_org_id AND id = p_session_id;

  INSERT INTO public.audit_logs (
    organization_id, branch_id, actor_user_id, actor_role, action,
    entity_type, entity_id, reason, before_json, after_json, is_platform_event
  ) VALUES (
    p_org_id, v_session.branch_id, p_actor_user_id, p_actor_role,
    'governance.attendance_permanently_deleted',
    'attendance_session', p_session_id::text, trim(p_reason),
    jsonb_build_object('checkInAt', v_session.check_in_at),
    jsonb_build_object('permanentlyDeleted', true),
    false
  );

  RETURN jsonb_build_object('deleted', true, 'sessionId', p_session_id);
END;
$$;

REVOKE ALL ON FUNCTION public.purge_attendance_permanently(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_attendance_permanently(uuid, uuid, uuid, text, text) TO gympulse_app;

-- 4. Update super_admin_delete_organization to also return objectKeys[] for physical disk cleanup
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
  v_reclaimed_bytes bigint := 0;
  v_object_keys jsonb := '[]'::jsonb;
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
  SELECT COALESCE(jsonb_agg(object_key), '[]'::jsonb), COALESCE(sum(size_bytes), 0)
    INTO v_object_keys, v_reclaimed_bytes
    FROM public.stored_files WHERE organization_id = p_org_id;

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
      'paymentCount', v_payment_count,
      'reclaimedBytes', v_reclaimed_bytes
    ),
    jsonb_build_object('permanentlyDeleted', true),
    true
  );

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
  DELETE FROM public.organizations                   WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'organizationId', p_org_id,
    'name', v_org.name,
    'slug', v_org.slug,
    'branchCount', v_branch_count,
    'memberCount', v_member_count,
    'paymentCount', v_payment_count,
    'reclaimedBytes', v_reclaimed_bytes,
    'objectKeys', v_object_keys
  );
END;
$$;

REVOKE ALL ON FUNCTION public.super_admin_delete_organization(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.super_admin_delete_organization(uuid, uuid, text) TO gympulse_app;
