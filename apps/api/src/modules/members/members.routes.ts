import {
  createMemberSchema,
  maskPhone,
  memberQuerySchema,
  normalizeMemberName,
  qrReasonSchema,
  smsConsentSchema,
  updateMemberSchema,
  type AttendanceSessionDto,
  type AuditLogDto,
  type CursorPage,
  type DuplicateMemberWarning,
  type MemberDto,
  type MemberMembershipDto,
  type MemberPaymentDto,
  type MemberProfileDto,
  type QrTokenIssuedDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { generateOpaqueToken, sha256Hex } from '../../lib/tokens.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { assertMemberQuota, assertStorageQuota } from '../subscriptions/index.js';

export const membersRoutes = new Hono<AppEnv>();
export const filesRoutes = new Hono<AppEnv>();

membersRoutes.use('*', requireAuth, rejectClientTenantOverride);
filesRoutes.use('*', requireAuth, rejectClientTenantOverride);

function detectImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;

interface MemberRow {
  id: string;
  organization_id: string;
  home_branch_id: string;
  gym_id: string;
  full_name: string;
  phone_e164: string | null;
  photo_file_id: string | null;
  sms_consent: boolean;
  sms_consent_at: Date | null;
  sms_consent_source: string | null;
  sms_opted_out_at: Date | null;
  registered_at: Date;
  notes: string | null;
  status: MemberDto['status'];
  has_active_qr: boolean;
  active_membership_status: MemberDto['activeMembershipStatus'];
  active_membership_end_date: string | null;
  created_at: Date;
  updated_at: Date;
}

function mapMember(r: MemberRow): MemberDto {
  return {
    id: r.id,
    organizationId: r.organization_id,
    homeBranchId: r.home_branch_id,
    gymId: r.gym_id,
    fullName: r.full_name,
    phoneMasked: maskPhone(r.phone_e164),
    hasPhone: Boolean(r.phone_e164),
    photoFileId: r.photo_file_id,
    smsConsent: r.sms_consent,
    smsConsentAt: r.sms_consent_at ? new Date(r.sms_consent_at).toISOString() : null,
    smsConsentSource: r.sms_consent_source,
    smsOptedOutAt: r.sms_opted_out_at ? new Date(r.sms_opted_out_at).toISOString() : null,
    registeredAt: new Date(r.registered_at).toISOString(),
    notes: r.notes,
    status: r.status,
    hasActiveQr: r.has_active_qr,
    activeMembershipStatus: r.active_membership_status,
    activeMembershipEndDate: r.active_membership_end_date
      ? String(r.active_membership_end_date).slice(0, 10)
      : null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

const MEMBER_SELECT = `
  SELECT m.id, m.organization_id, m.home_branch_id, m.gym_id, m.full_name, m.phone_e164,
         m.photo_file_id, m.sms_consent, m.sms_consent_at, m.sms_consent_source,
         m.sms_opted_out_at, m.registered_at, m.notes, m.status, m.created_at, m.updated_at,
         EXISTS (
           SELECT 1 FROM member_qr_tokens q
            WHERE q.organization_id = m.organization_id AND q.member_id = m.id AND q.status = 'active'
         ) AS has_active_qr,
         lm.status AS active_membership_status,
         lm.current_end_date::text AS active_membership_end_date
    FROM members m
    LEFT JOIN LATERAL (
      SELECT mm.status, mm.current_end_date
        FROM member_memberships mm
       WHERE mm.organization_id = m.organization_id AND mm.member_id = m.id
       ORDER BY mm.created_at DESC LIMIT 1
    ) lm ON true
`;

membersRoutes.get('/', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = memberQuerySchema.parse(c.req.query());
  const db = c.get('db');

  if (query.branchId) assertBranchScope(auth, query.branchId);

  const page = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `${MEMBER_SELECT} WHERE m.organization_id = $1 AND m.deleted_at IS NULL`;

    if (query.status) {
      params.push(query.status);
      sql += ` AND m.status = $${params.length}`;
    }
    if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND m.home_branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND m.home_branch_id = ANY($${params.length}::uuid[])`;
    }
    if (query.q && query.q.length >= 2) {
      params.push(`%${query.q.toLowerCase()}%`);
      sql += ` AND (m.normalized_name LIKE $${params.length} OR lower(m.gym_id) LIKE $${params.length})`;
    }
    if (query.cursor) {
      params.push(query.cursor);
      sql += ` AND m.created_at < $${params.length}::timestamptz`;
    }

    params.push(query.limit + 1);
    sql += ` ORDER BY m.created_at DESC LIMIT $${params.length}`;

    const res = await tx.query<MemberRow>(sql, params);
    const hasMore = res.rows.length > query.limit;
    const data = res.rows.slice(0, query.limit).map(mapMember);

    const out: CursorPage<MemberDto> = {
      data,
      page: {
        has_more: hasMore,
        next_cursor: hasMore && data.length > 0 ? data[data.length - 1]!.createdAt : null,
      },
    };
    return out;
  });

  return c.json(page, 200);
});

membersRoutes.post('/', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_register_member) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_register_member capability');
  }
  const input = createMemberSchema.parse(await c.req.json());
  assertBranchScope(auth, input.homeBranchId);
  const db = c.get('db');
  const requestId = c.get('requestId');
  const normalizedName = normalizeMemberName(input.fullName);

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    // Check duplicate name warnings inside same org (R14 — NEVER auto-merge).
    const dupRes = await tx.query<{
      id: string;
      gym_id: string;
      full_name: string;
      home_branch_id: string;
      status: DuplicateMemberWarning['status'];
    }>(
      `SELECT id, gym_id, full_name, home_branch_id, status
         FROM members WHERE organization_id = $1 AND normalized_name = $2 LIMIT 5`,
      [orgId, normalizedName],
    );
    const duplicateWarnings: DuplicateMemberWarning[] = dupRes.rows.map((r) => ({
      id: r.id,
      gymId: r.gym_id,
      fullName: r.full_name,
      homeBranchId: r.home_branch_id,
      status: r.status,
    }));

    await assertMemberQuota(tx, orgId);
    // Atomically allocate stable org-unique human-readable Gym ID (R12, R14).
    const seqRes = await tx.query<{ gym_id_prefix: string; next_seq: string }>(
      `UPDATE organizations
          SET gym_id_next_seq = gym_id_next_seq + 1, updated_at = now()
        WHERE id = $1
        RETURNING gym_id_prefix, (gym_id_next_seq - 1)::text AS next_seq`,
      [orgId],
    );
    const prefix = (seqRes.rows[0]?.gym_id_prefix || 'GYM').toUpperCase();
    const seqNum = String(seqRes.rows[0]?.next_seq ?? '1').padStart(6, '0');
    const gymId = `${prefix}-${seqNum}`;

    const insRes = await tx.query<{ id: string }>(
      `INSERT INTO members (
         organization_id, home_branch_id, gym_id, full_name, normalized_name,
         phone_e164, sms_consent, sms_consent_at, sms_consent_source, notes, created_by, updated_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
       RETURNING id`,
      [
        orgId,
        input.homeBranchId,
        gymId,
        input.fullName,
        normalizedName,
        input.phoneE164 ?? null,
        input.smsConsent,
        input.smsConsent ? new Date() : null,
        input.smsConsentSource ?? null,
        input.notes ?? null,
        auth.userId,
      ],
    );
    const memberId = insRes.rows[0]!.id;

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.homeBranchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'member.created',
      entityType: 'member',
      entityId: memberId,
      afterJson: { gymId, fullName: input.fullName, smsConsent: input.smsConsent, hasPhone: Boolean(input.phoneE164) },
      requestId,
    });

    const fullRes = await tx.query<MemberRow>(`${MEMBER_SELECT} WHERE m.organization_id = $1 AND m.id = $2`, [
      orgId,
      memberId,
    ]);
    return { member: mapMember(fullRes.rows[0]!), duplicateWarnings };
  });

  return c.json({ data: result.member, duplicateWarnings: result.duplicateWarnings }, 201);
});

membersRoutes.get('/:id/profile', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const db = c.get('db');
  const canViewPayments =
    auth.role === 'owner' ||
    auth.role === 'branch_manager' ||
    Boolean(auth.capabilities.can_record_payment);

  const profile = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const memberRes = await tx.query<MemberRow>(
      `${MEMBER_SELECT} WHERE m.organization_id = $1 AND m.id = $2 AND m.deleted_at IS NULL LIMIT 1`,
      [orgId, memberId],
    );
    const memberRow = memberRes.rows[0];
    if (!memberRow) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, memberRow.home_branch_id);

    const member = mapMember(memberRow);

    const mmRes = await tx.query<{
      id: string;
      organization_id: string;
      branch_id: string;
      member_id: string;
      plan_id: string;
      plan_name: string;
      branch_access_scope: MemberMembershipDto['branchAccessScope'];
      start_date: string;
      original_end_date: string;
      current_end_date: string;
      grace_end_date: string;
      total_frozen_days: number;
      status: MemberMembershipDto['status'];
      active_freeze_id: string | null;
      created_at: Date;
      allowed_branch_ids: string[] | null;
    }>(
      `SELECT mm.id, mm.organization_id, mm.branch_id, mm.member_id, mm.plan_id,
              p.name AS plan_name, mm.branch_access_scope,
              mm.start_date::text, mm.original_end_date::text, mm.current_end_date::text,
              mm.grace_end_date::text, mm.total_frozen_days, mm.status, mm.created_at,
              (SELECT mf.id FROM membership_freezes mf
                WHERE mf.organization_id = mm.organization_id AND mf.member_membership_id = mm.id
                  AND mf.status = 'active' LIMIT 1) AS active_freeze_id,
              (SELECT array_agg(mmb.branch_id) FROM member_membership_branches mmb
                WHERE mmb.organization_id = mm.organization_id AND mmb.member_membership_id = mm.id) AS allowed_branch_ids
         FROM member_memberships mm
         JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
        WHERE mm.organization_id = $1 AND mm.member_id = $2
        ORDER BY mm.created_at DESC
        LIMIT 20`,
      [orgId, memberId],
    );

    const memberships: MemberMembershipDto[] = mmRes.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      branchId: r.branch_id,
      memberId: r.member_id,
      planId: r.plan_id,
      planName: r.plan_name,
      branchAccessScope: r.branch_access_scope,
      allowedBranchIds: r.allowed_branch_ids ?? [],
      startDate: String(r.start_date).slice(0, 10),
      originalEndDate: String(r.original_end_date).slice(0, 10),
      currentEndDate: String(r.current_end_date).slice(0, 10),
      graceEndDate: String(r.grace_end_date).slice(0, 10),
      totalFrozenDays: r.total_frozen_days,
      status: r.status,
      activeFreezeId: r.active_freeze_id,
      createdAt: new Date(r.created_at).toISOString(),
    }));

    const attRes = await tx.query<{
      id: string;
      organization_id: string;
      branch_id: string;
      member_id: string;
      member_name: string;
      member_gym_id: string;
      member_membership_id: string | null;
      entry_method: AttendanceSessionDto['entryMethod'];
      status: AttendanceSessionDto['status'];
      is_test_record: boolean;
      check_in_at: Date;
      check_out_at: Date | null;
      device_captured_at: Date | null;
      server_received_at: Date;
      is_offline: boolean;
      clock_drift_seconds: number | null;
      idempotency_key: string;
      sync_status: AttendanceSessionDto['syncStatus'];
      sync_reason_code: string | null;
      duration_minutes: number | null;
      created_at: Date;
    }>(
      `SELECT a.id, a.organization_id, a.branch_id, a.member_id, m.full_name AS member_name,
              m.gym_id AS member_gym_id, a.member_membership_id, a.entry_method, a.status,
              a.is_test_record, a.check_in_at, a.check_out_at, a.device_captured_at,
              a.server_received_at, a.is_offline, a.clock_drift_seconds, a.idempotency_key,
              a.sync_status, a.sync_reason_code, a.duration_minutes, a.created_at
         FROM attendance_sessions a
         JOIN members m ON m.organization_id = a.organization_id AND m.id = a.member_id
        WHERE a.organization_id = $1 AND a.member_id = $2
        ORDER BY a.check_in_at DESC
        LIMIT 20`,
      [orgId, memberId],
    );

    const recentAttendance: AttendanceSessionDto[] = attRes.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      branchId: r.branch_id,
      memberId: r.member_id,
      memberName: r.member_name,
      memberGymId: r.member_gym_id,
      memberMembershipId: r.member_membership_id,
      entryMethod: r.entry_method,
      status: r.status,
      isTestRecord: r.is_test_record,
      checkInAt: new Date(r.check_in_at).toISOString(),
      checkOutAt: r.check_out_at ? new Date(r.check_out_at).toISOString() : null,
      deviceCapturedAt: r.device_captured_at ? new Date(r.device_captured_at).toISOString() : null,
      serverReceivedAt: new Date(r.server_received_at).toISOString(),
      isOffline: r.is_offline,
      clockDriftSeconds: r.clock_drift_seconds,
      idempotencyKey: r.idempotency_key,
      syncStatus: r.sync_status,
      syncReasonCode: r.sync_reason_code,
      durationMinutes: r.duration_minutes,
      createdAt: new Date(r.created_at).toISOString(),
    }));

    let recentPayments: MemberPaymentDto[] = [];
    if (canViewPayments) {
      const payRes = await tx.query<{
        id: string;
        organization_id: string;
        branch_id: string;
        member_id: string | null;
        member_name: string | null;
        member_gym_id: string | null;
        member_membership_id: string | null;
        purpose: MemberPaymentDto['purpose'];
        payment_method: MemberPaymentDto['paymentMethod'];
        external_reference: string | null;
        amount_centavos: string;
        refunded_centavos: string;
        currency_code: string;
        status: MemberPaymentDto['status'];
        receipt_number: string | null;
        notes: string | null;
        paid_at: Date | null;
        created_at: Date;
      }>(
        `SELECT p.id, p.organization_id, p.branch_id, p.member_id, m.full_name AS member_name,
                m.gym_id AS member_gym_id, p.member_membership_id, p.purpose, p.payment_method,
                p.external_reference, p.amount_centavos::text,
                COALESCE((SELECT sum(r.amount_centavos) FROM member_refunds r
                           WHERE r.organization_id = p.organization_id AND r.original_payment_id = p.id), 0)::text AS refunded_centavos,
                p.currency_code, p.status, p.receipt_number, p.notes, p.paid_at, p.created_at
           FROM member_payments p
           LEFT JOIN members m ON m.organization_id = p.organization_id AND m.id = p.member_id
          WHERE p.organization_id = $1 AND p.member_id = $2
          ORDER BY p.created_at DESC
          LIMIT 20`,
        [orgId, memberId],
      );
      recentPayments = payRes.rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        branchId: r.branch_id,
        memberId: r.member_id,
        memberName: r.member_name,
        memberGymId: r.member_gym_id,
        memberMembershipId: r.member_membership_id,
        purpose: r.purpose,
        paymentMethod: r.payment_method,
        externalReference: r.external_reference,
        amountCentavos: Number(r.amount_centavos),
        refundedCentavos: Number(r.refunded_centavos),
        currencyCode: r.currency_code.trim(),
        status: r.status,
        receiptNumber: r.receipt_number,
        notes: r.notes,
        paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    }

    const histRes = await tx.query<{
      id: string;
      organization_id: string | null;
      branch_id: string | null;
      is_platform_event: boolean;
      actor_user_id: string | null;
      actor_role: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      reason: string | null;
      before_json: Record<string, unknown> | null;
      after_json: Record<string, unknown> | null;
      request_id: string | null;
      created_at: Date;
    }>(
      `SELECT id, organization_id, branch_id, is_platform_event, actor_user_id, actor_role,
              action, entity_type, entity_id, reason, before_json, after_json, request_id, created_at
         FROM audit_logs
        WHERE organization_id = $1
          AND is_platform_event = false
          AND entity_type = 'member'
          AND entity_id = $2
        ORDER BY created_at DESC
        LIMIT 20`,
      [orgId, memberId],
    );

    const changeHistory: AuditLogDto[] = histRes.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      branchId: r.branch_id,
      isPlatformEvent: r.is_platform_event,
      actorUserId: r.actor_user_id,
      actorRole: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      reason: r.reason,
      beforeJson: r.before_json,
      afterJson: r.after_json,
      requestId: r.request_id,
      createdAt: new Date(r.created_at).toISOString(),
    }));

    const out: MemberProfileDto = {
      member,
      memberships,
      recentAttendance,
      recentPayments,
      changeHistory,
    };
    return out;
  });

  return c.json({ data: profile }, 200);
});

membersRoutes.get('/:id', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const db = c.get('db');

  const member = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<MemberRow>(`${MEMBER_SELECT} WHERE m.organization_id = $1 AND m.id = $2 LIMIT 1`, [
      orgId,
      memberId,
    ]);
    const row = res.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, row.home_branch_id);
    return mapMember(row);
  });

  return c.json({ data: member }, 200);
});

membersRoutes.patch('/:id', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_register_member) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_register_member capability');
  }
  const memberId = c.req.param('id');
  const input = updateMemberSchema.parse(await c.req.json());
  if (input.homeBranchId) assertBranchScope(auth, input.homeBranchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prevRes = await tx.query<{
      id: string;
      full_name: string;
      home_branch_id: string;
      phone_e164: string | null;
      notes: string | null;
      gym_id: string;
    }>(
      'SELECT id, full_name, home_branch_id, phone_e164, notes, gym_id FROM members WHERE organization_id = $1 AND id = $2 FOR UPDATE',
      [orgId, memberId],
    );
    const prev = prevRes.rows[0];
    if (!prev) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, prev.home_branch_id);

    const nextName = input.fullName ?? prev.full_name;
    await tx.query(
      `UPDATE members
          SET full_name = $3,
              normalized_name = $4,
              home_branch_id = $5,
              phone_e164 = $6,
              notes = $7,
              updated_by = $8,
              updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        orgId,
        memberId,
        nextName,
        normalizeMemberName(nextName),
        input.homeBranchId ?? prev.home_branch_id,
        input.phoneE164 !== undefined ? input.phoneE164 : prev.phone_e164,
        input.notes !== undefined ? input.notes : prev.notes,
        auth.userId,
      ],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.homeBranchId ?? prev.home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'member.updated',
      entityType: 'member',
      entityId: memberId,
      reason: input.changeReason ?? null,
      beforeJson: { fullName: prev.full_name, homeBranchId: prev.home_branch_id, phoneChanged: input.phoneE164 !== undefined },
      afterJson: { fullName: nextName, homeBranchId: input.homeBranchId ?? prev.home_branch_id, gymId: prev.gym_id },
      requestId,
    });

    const fullRes = await tx.query<MemberRow>(`${MEMBER_SELECT} WHERE m.organization_id = $1 AND m.id = $2`, [
      orgId,
      memberId,
    ]);
    return mapMember(fullRes.rows[0]!);
  });

  return c.json({ data: updated }, 200);
});

membersRoutes.post('/:id/archive', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const checkRes = await tx.query<{ home_branch_id: string }>(
      `SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [orgId, memberId],
    );
    if (!checkRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, checkRes.rows[0].home_branch_id);

    const res = await tx.query<{ home_branch_id: string }>(
      `UPDATE members SET status = 'archived', updated_by = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING home_branch_id`,
      [orgId, memberId, auth.userId],
    );
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: res.rows[0].home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'member.archived',
      entityType: 'member',
      entityId: memberId,
      requestId,
    });
  });

  return c.json({ data: { archived: true } }, 200);
});

membersRoutes.post('/:id/sms-consent', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const input = smsConsentSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const checkRes = await tx.query<{ home_branch_id: string }>(
      `SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [orgId, memberId],
    );
    if (!checkRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, checkRes.rows[0].home_branch_id);

    const res = await tx.query<{ home_branch_id: string }>(
      `UPDATE members
          SET sms_consent = $3,
              sms_consent_at = CASE WHEN $3 THEN COALESCE(sms_consent_at, now()) ELSE sms_consent_at END,
              sms_consent_source = COALESCE($4, sms_consent_source),
              sms_opted_out_at = CASE WHEN $5 THEN now() WHEN $3 THEN NULL ELSE sms_opted_out_at END,
              updated_by = $6,
              updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING home_branch_id`,
      [orgId, memberId, input.consent, input.source ?? null, input.optOut === true, auth.userId],
    );
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: res.rows[0].home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'sms.consent_changed',
      entityType: 'member',
      entityId: memberId,
      afterJson: { consent: input.consent, optOut: input.optOut === true },
      requestId,
    });
  });

  return c.json({ data: { updated: true } }, 200);
});

async function issueQrTokenInTx(
  tx: Parameters<Parameters<AppEnv['Variables']['db']['withTenantTx']>[1]>[0],
  orgId: string,
  memberId: string,
  actorUserId: string,
): Promise<QrTokenIssuedDto> {
  const rawToken = generateOpaqueToken(32); // 256-bit CSPRNG, zero PII (R15)
  const tokenHash = await sha256Hex(rawToken);
  const res = await tx.query<{ id: string; issued_at: Date }>(
    `INSERT INTO member_qr_tokens (organization_id, member_id, token_hash, status, issued_by)
     VALUES ($1, $2, $3, 'active', $4)
     RETURNING id, issued_at`,
    [orgId, memberId, tokenHash, actorUserId],
  );
  return {
    tokenId: res.rows[0]!.id,
    memberId,
    rawToken,
    status: 'active',
    issuedAt: new Date(res.rows[0]!.issued_at).toISOString(),
  };
}

membersRoutes.post('/:id/qr/issue', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_generate_id) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_generate_id capability');
  }
  const memberId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const issued = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mRes = await tx.query<{ home_branch_id: string }>(
      'SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL',
      [orgId, memberId],
    );
    if (!mRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, mRes.rows[0].home_branch_id);

    const activeRes = await tx.query(
      `SELECT 1 FROM member_qr_tokens WHERE organization_id = $1 AND member_id = $2 AND status = 'active'`,
      [orgId, memberId],
    );
    if (activeRes.rowCount && activeRes.rowCount > 0) {
      throw new AppError(409, 'QR_ALREADY_ACTIVE', 'An active QR token exists; use regenerate instead');
    }

    const dto = await issueQrTokenInTx(tx, orgId, memberId, auth.userId);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: mRes.rows[0].home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'qr.issued',
      entityType: 'member_qr_token',
      entityId: dto.tokenId,
      afterJson: { memberId },
      requestId,
    });
    return dto;
  });

  return c.json({ data: issued }, 201);
});

membersRoutes.post('/:id/qr/regenerate', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_generate_id) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_generate_id capability');
  }
  const memberId = c.req.param('id');
  const body = qrReasonSchema.parse(await c.req.json().catch(() => ({})));
  const db = c.get('db');
  const requestId = c.get('requestId');

  const issued = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mRes = await tx.query<{ home_branch_id: string }>(
      'SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL',
      [orgId, memberId],
    );
    if (!mRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, mRes.rows[0].home_branch_id);

    // Atomically revoke prior active token (ASM-12: 1 active QR per member)
    await tx.query(
      `UPDATE member_qr_tokens
          SET status = 'revoked', revoked_at = now(), revoked_by = $3, revoke_reason = $4
        WHERE organization_id = $1 AND member_id = $2 AND status = 'active'`,
      [orgId, memberId, auth.userId, body.reason],
    );

    const dto = await issueQrTokenInTx(tx, orgId, memberId, auth.userId);
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: mRes.rows[0].home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'qr.regenerated',
      entityType: 'member_qr_token',
      entityId: dto.tokenId,
      reason: body.reason,
      afterJson: { memberId },
      requestId,
    });
    return dto;
  });

  return c.json({ data: issued }, 201);
});

membersRoutes.post('/:id/qr/revoke', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const body = qrReasonSchema.parse(await c.req.json().catch(() => ({ reason: 'revoked_by_manager' })));
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mRes = await tx.query<{ home_branch_id: string }>(
      'SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL',
      [orgId, memberId],
    );
    if (!mRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, mRes.rows[0].home_branch_id);

    const revRes = await tx.query<{ id: string }>(
      `UPDATE member_qr_tokens
          SET status = 'revoked', revoked_at = now(), revoked_by = $3, revoke_reason = $4
        WHERE organization_id = $1 AND member_id = $2 AND status = 'active'
        RETURNING id`,
      [orgId, memberId, auth.userId, body.reason],
    );
    if (!revRes.rows[0]) {
      throw new AppError(404, 'QR_NOT_FOUND', 'No active QR token found for this member');
    }
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: mRes.rows[0].home_branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'qr.revoked',
      entityType: 'member_qr_token',
      entityId: revRes.rows[0].id,
      reason: body.reason,
      requestId,
    });
  });

  return c.json({ data: { revoked: true } }, 200);
});

membersRoutes.post('/:id/photo', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('id');
  const storage = c.get('storage');
  const db = c.get('db');

  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    throw new AppError(400, 'FILE_REQUIRED', 'Upload a PNG, JPEG, or WebP image file');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new AppError(400, 'FILE_TOO_LARGE', 'Member photo must be 2 MB or smaller');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectImageMime(bytes);
  if (!detectedMime) {
    throw new AppError(400, 'INVALID_FILE_TYPE', 'File content is not a valid PNG, JPEG, or WebP image');
  }

  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const fileId = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await assertStorageQuota(tx, orgId, bytes.byteLength);
    const mRes = await tx.query<{ home_branch_id: string }>(
      'SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL',
      [orgId, memberId],
    );
    const homeBranchId = mRes.rows[0]?.home_branch_id;
    if (!homeBranchId) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, homeBranchId);

    const objectKey = `tenants/${orgId}/branches/${homeBranchId}/member_photo/${memberId}/${crypto.randomUUID()}.${MIME_TO_EXT[detectedMime]}`;
    await storage.putObject({ organizationId: orgId, key: objectKey, bytes, contentType: detectedMime });

    const fRes = await tx.query<{ id: string }>(
      `INSERT INTO stored_files (
         organization_id, branch_id, object_key, entity_type, entity_id,
         mime_type, size_bytes, sha256_hex, retention_class, uploaded_by
       ) VALUES ($1, $2, $3, 'member_photo', $4, $5, $6, $7, 'conditional', $8)
       RETURNING id`,
      [orgId, homeBranchId, objectKey, memberId, detectedMime, bytes.byteLength, sha256, auth.userId],
    );
    const id = fRes.rows[0]!.id;
    await tx.query(
      'UPDATE members SET photo_file_id = $3, updated_at = now() WHERE organization_id = $1 AND id = $2',
      [orgId, memberId, id],
    );
    return id;
  });

  return c.json({ data: { fileId } }, 201);
});

filesRoutes.get('/:fileId', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const fileId = c.req.param('fileId');
  const db = c.get('db');
  const storage = c.get('storage');

  const fileMeta = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      object_key: string;
      mime_type: string;
      malware_scan_status: string;
      deleted_at: Date | null;
    }>(
      `SELECT object_key, mime_type, malware_scan_status, deleted_at
         FROM stored_files WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, fileId],
    );
    return res.rows[0] ?? null;
  });

  if (!fileMeta || fileMeta.deleted_at !== null || fileMeta.malware_scan_status === 'quarantined') {
    throw new AppError(404, 'NOT_FOUND', 'File not found');
  }

  const bytes = await storage.getObject(orgId, fileMeta.object_key);
  if (!bytes) {
    throw new AppError(404, 'NOT_FOUND', 'File object missing');
  }

  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': fileMeta.mime_type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    },
  });
});
