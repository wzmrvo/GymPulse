import {
  addCalendarDays,
  computePlanEndDate,
  getLocalDateInTimezone,
  kioskCheckInSchema,
  kioskCheckOutSchema,
  normalizeMemberName,
  type BranchAccessScope,
  type KioskBranchInfoDto,
  type KioskCheckInResultDto,
  type KioskCheckOutResultDto,
  type KioskPlanOptionDto,
  type OrganizationBrandingDto,
  type PaymentMethod,
  type PlanDurationType,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { rateLimit } from '../../middleware/rbac.js';
import { writeAuditEvent } from '../administration/index.js';
import { resolveMemberByQrOrGymId } from '../members/index.js';
import { evaluateMemberCheckInEligibility } from '../memberships/index.js';

export const kioskRoutes = new Hono<AppEnv>();

async function resolveKioskBranchOrThrow(
  db: AppEnv['Variables']['db'],
  token: string,
): Promise<{ orgId: string; branchId: string }> {
  if (!token || token.length < 16 || token.length > 128) {
    throw new AppError(404, 'KIOSK_NOT_FOUND', 'Branch check-in QR link is invalid or expired');
  }
  const resolved = await db.withPlatformTx(async (tx) => {
    const res = await tx.query<{ organization_id: string; branch_id: string }>(
      `SELECT organization_id, branch_id FROM kiosk_resolve_branch($1)`,
      [token],
    );
    return res.rows[0] ?? null;
  });
  if (!resolved) {
    throw new AppError(404, 'KIOSK_NOT_FOUND', 'Branch check-in QR link is invalid or inactive');
  }
  return { orgId: resolved.organization_id, branchId: resolved.branch_id };
}

async function loadBranchTimezone(tx: DbQueryClient, orgId: string, branchId: string): Promise<string> {
  const res = await tx.query<{ timezone: string }>(
    `SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2 LIMIT 1`,
    [orgId, branchId],
  );
  return res.rows[0]?.timezone ?? 'Asia/Manila';
}

/**
 * Public self-service kiosk info for a branch entrance QR link.
 * Exposes ONLY gym branding, branch display info, walk-in rate, and active eligible plans.
 */
kioskRoutes.get('/:token', rateLimit('read', 120), async (c) => {
  const token = c.req.param('token');
  const db = c.get('db');
  const { orgId, branchId } = await resolveKioskBranchOrThrow(db, token);

  const info = await db.withTenantTx({ orgId, userId: '' }, async (tx) => {
    const orgRes = await tx.query<{
      id: string;
      name: string;
      slug: string;
      currency_code: string;
      walk_in_rate_centavos: string | null;
      payment_methods_json: PaymentMethod[] | null;
      branding_json: OrganizationBrandingDto | null;
      logo_file_id: string | null;
    }>(
      `SELECT id, name, slug, currency_code, walk_in_rate_centavos,
              payment_methods_json, branding_json, logo_file_id
         FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const org = orgRes.rows[0];
    if (!org) throw new AppError(404, 'NOT_FOUND', 'Organization not found');

    const branchRes = await tx.query<{ id: string; name: string; code: string }>(
      `SELECT id, name, code FROM branches WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, branchId],
    );
    const branch = branchRes.rows[0];
    if (!branch) throw new AppError(404, 'NOT_FOUND', 'Branch not found');

    const plansRes = await tx.query<{
      id: string;
      name: string;
      duration_type: PlanDurationType;
      duration_days: number | null;
      price_centavos: string;
      currency_code: string;
      grace_days: number;
      branch_access_scope: BranchAccessScope;
    }>(
      `SELECT p.id, p.name, p.duration_type, p.duration_days, p.price_centavos::text,
              p.currency_code, p.grace_days, p.branch_access_scope
         FROM membership_plans p
        WHERE p.organization_id = $1
          AND p.status = 'active'
          AND (
            p.branch_access_scope IN ('all', 'single')
            OR EXISTS (
              SELECT 1 FROM membership_plan_branches pb
               WHERE pb.organization_id = p.organization_id
                 AND pb.plan_id = p.id
                 AND pb.branch_id = $2
            )
          )
        ORDER BY p.price_centavos ASC, p.name ASC`,
      [orgId, branchId],
    );

    const plans: KioskPlanOptionDto[] = plansRes.rows.map((p) => ({
      id: p.id,
      name: p.name,
      durationType: p.duration_type,
      durationDays: p.duration_days,
      priceCentavos: Number(p.price_centavos),
      currencyCode: p.currency_code.trim(),
      graceDays: p.grace_days,
      branchAccessScope: p.branch_access_scope,
    }));

    const out: KioskBranchInfoDto = {
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
      branchId: branch.id,
      branchName: branch.name,
      branchCode: branch.code,
      currencyCode: org.currency_code.trim(),
      walkInRateCentavos: org.walk_in_rate_centavos !== null ? Number(org.walk_in_rate_centavos) : null,
      paymentMethods: org.payment_methods_json ?? ['cash'],
      branding: org.branding_json ?? {},
      logoUrl: org.logo_file_id ? `/api/v1/gymrank/logo/${org.id}` : null,
      plans,
    };
    return out;
  });

  return c.json({ data: info }, 200);
});

/**
 * Public member-side self-check-in via branch entrance QR.
 * Interconnected directly with owner dashboard Members, Plans, Pending Payments, and Attendance.
 * Returns ONLY minimal confirmation (zero phone, notes, or private profile info).
 */
kioskRoutes.post('/:token/check-in', rateLimit('qr_scan', 60), async (c) => {
  const token = c.req.param('token');
  const input = kioskCheckInSchema.parse(await c.req.json());
  if (input.mode === 'new_walk_in' && input.selectionType === 'active_membership') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'New walk-ins must select a daily walk-in pass or membership plan',
    );
  }

  const db = c.get('db');
  const requestId = c.get('requestId');
  const { orgId, branchId } = await resolveKioskBranchOrThrow(db, token);

  const result = await db.withTenantTx({ orgId, userId: '' }, async (tx) => {
    const orgRes = await tx.query<{
      currency_code: string;
      walk_in_rate_centavos: string | null;
      gym_id_prefix: string;
    }>(
      `SELECT currency_code, walk_in_rate_centavos, gym_id_prefix
         FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const org = orgRes.rows[0];
    if (!org) throw new AppError(404, 'NOT_FOUND', 'Organization not found');
    const orgCurrency = org.currency_code.trim();

    const branchRes = await tx.query<{ name: string }>(
      `SELECT name FROM branches WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, branchId],
    );
    const branchName = branchRes.rows[0]?.name ?? 'Main Branch';

    const tz = await loadBranchTimezone(tx, orgId, branchId);
    const serverNow = new Date();
    const localDate = getLocalDateInTimezone(serverNow, tz);

    let memberId: string;
    let gymId: string;
    let memberFullName: string;

    if (input.mode === 'new_walk_in') {
      const fullName = input.fullName!.trim();
      const seqRes = await tx.query<{ gym_id_prefix: string; next_seq: string }>(
        `UPDATE organizations
            SET gym_id_next_seq = gym_id_next_seq + 1, updated_at = now()
          WHERE id = $1
          RETURNING gym_id_prefix, (gym_id_next_seq - 1)::text AS next_seq`,
        [orgId],
      );
      const prefix = (seqRes.rows[0]?.gym_id_prefix || 'GYM').toUpperCase();
      const seqNum = String(seqRes.rows[0]?.next_seq ?? '1').padStart(6, '0');
      gymId = `${prefix}-${seqNum}`;

      const insMember = await tx.query<{ id: string }>(
        `INSERT INTO members (
           organization_id, home_branch_id, gym_id, full_name, normalized_name,
           phone_e164, sms_consent, notes, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, false, 'Registered via branch entrance QR kiosk', NULL, NULL)
         RETURNING id`,
        [orgId, branchId, gymId, fullName, normalizeMemberName(fullName), input.phoneE164 ?? null],
      );
      memberId = insMember.rows[0]!.id;
      memberFullName = fullName;

      await writeAuditEvent(tx, {
        organizationId: orgId,
        branchId,
        actorUserId: null,
        actorRole: 'member_kiosk',
        action: 'member.created',
        entityType: 'member',
        entityId: memberId,
        afterJson: { gymId, fullName, via: 'kiosk_qr', hasPhone: Boolean(input.phoneE164) },
        requestId,
      });
    } else {
      const resolved = await resolveMemberByQrOrGymId(tx, orgId, { gymId: input.gymId });
      if (resolved.status !== 'found' || !resolved.memberId) {
        throw new AppError(
          404,
          resolved.status === 'member_archived' ? 'MEMBER_ARCHIVED' : 'MEMBER_NOT_FOUND',
          resolved.status === 'member_archived'
            ? 'Your member profile is archived. Please check with the front desk.'
            : 'Gym ID not found. Please check your ID or register as a new walk-in.',
        );
      }
      memberId = resolved.memberId;
      // Lock member row to prevent concurrent kiosk double-tap duplicate sessions/payments.
      const mRes = await tx.query<{ gym_id: string; full_name: string; status: string; deleted_at: Date | null }>(
        `SELECT gym_id, full_name, status, deleted_at
           FROM members
          WHERE organization_id = $1 AND id = $2
          LIMIT 1 FOR UPDATE`,
        [orgId, memberId],
      );
      const lockedMember = mRes.rows[0];
      if (!lockedMember || lockedMember.deleted_at !== null || lockedMember.status === 'archived') {
        throw new AppError(
          404,
          'MEMBER_ARCHIVED',
          'Your member profile is unavailable. Please check with the front desk.',
        );
      }
      gymId = lockedMember.gym_id;
      memberFullName = lockedMember.full_name;
    }

    // Ensure no active checked-in session already exists
    const openRes = await tx.query<{ id: string }>(
      `SELECT id FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2
          AND status = 'checked_in' AND sync_status = 'accepted'
        LIMIT 1`,
      [orgId, memberId],
    );
    if (openRes.rows[0]) {
      throw new AppError(
        409,
        'ALREADY_CHECKED_IN',
        'You already have an active check-in session. Please switch to Check Out when leaving.',
      );
    }

    let memberMembershipId: string | null = null;
    let planLabel = 'Walk-In Day Pass';
    let paymentPending = false;
    let paymentDueCentavos: number | null = null;
    let entryMethod: 'qr' | 'walk_in' = 'qr';

    if (input.selectionType === 'active_membership') {
      const elig = await evaluateMemberCheckInEligibility(tx, orgId, memberId, branchId, localDate);
      if (!elig.eligible) {
        throw new AppError(
          422,
          elig.reasonCode ?? 'CHECKIN_DENIED',
          elig.reasonCode === 'MEMBERSHIP_FROZEN'
            ? 'Your membership is currently frozen. Please see the front desk.'
            : elig.reasonCode === 'MEMBERSHIP_EXPIRED'
              ? 'Your membership has expired. Select a renewal plan or daily walk-in pass below.'
              : elig.reasonCode === 'BRANCH_ACCESS_NOT_IN_PLAN'
                ? 'Your current plan does not include this branch. Please check with the front desk.'
                : 'No active membership found. Select a plan or daily walk-in pass to check in.',
        );
      }
      memberMembershipId = elig.membershipId;
      planLabel = 'Active Membership';
      entryMethod = 'qr';
    } else if (input.selectionType === 'plan') {
      const planRes = await tx.query<{
        id: string;
        name: string;
        duration_type: PlanDurationType;
        duration_days: number | null;
        price_centavos: string;
        currency_code: string;
        grace_days: number;
        branch_access_scope: BranchAccessScope;
        plan_branch_ids: string[] | null;
      }>(
        `SELECT p.id, p.name, p.duration_type, p.duration_days, p.price_centavos::text,
                p.currency_code, p.grace_days, p.branch_access_scope,
                (SELECT array_agg(pb.branch_id) FROM membership_plan_branches pb
                  WHERE pb.organization_id = p.organization_id AND pb.plan_id = p.id) AS plan_branch_ids
           FROM membership_plans p
          WHERE p.organization_id = $1
            AND p.id = $2
            AND p.status = 'active'
            AND (
              p.branch_access_scope IN ('all', 'single')
              OR EXISTS (
                SELECT 1 FROM membership_plan_branches pb
                 WHERE pb.organization_id = p.organization_id
                   AND pb.plan_id = p.id
                   AND pb.branch_id = $3
              )
            )
          LIMIT 1`,
        [orgId, input.planId, branchId],
      );
      const plan = planRes.rows[0];
      if (!plan) {
        throw new AppError(404, 'PLAN_NOT_FOUND', 'Selected membership plan is unavailable for this branch');
      }

      const endDate = computePlanEndDate(localDate, plan.duration_type, plan.duration_days);
      const graceEndDate = addCalendarDays(endDate, plan.grace_days);
      const mmIns = await tx.query<{ id: string }>(
        `INSERT INTO member_memberships (
           organization_id, branch_id, member_id, plan_id, branch_access_scope,
           start_date, original_end_date, current_end_date, grace_end_date, status, assigned_by
         ) VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $7::date, $8::date, 'active', NULL)
         RETURNING id`,
        [orgId, branchId, memberId, plan.id, plan.branch_access_scope, localDate, endDate, graceEndDate],
      );
      memberMembershipId = mmIns.rows[0]!.id;

      if (plan.branch_access_scope === 'selected') {
        const branchIdsToLink =
          plan.plan_branch_ids && plan.plan_branch_ids.length > 0 ? plan.plan_branch_ids : [branchId];
        for (const bid of branchIdsToLink) {
          await tx.query(
            `INSERT INTO member_membership_branches (organization_id, member_membership_id, branch_id)
             VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING`,
            [orgId, memberMembershipId, bid],
          );
        }
      }

      planLabel = plan.name;
      entryMethod = 'qr';
      const priceCentavos = Number(plan.price_centavos);
      if (priceCentavos > 0) {
        await tx.query(
          `INSERT INTO member_payments (
             organization_id, branch_id, member_id, member_membership_id,
             purpose, payment_method, amount_centavos, currency_code,
             status, idempotency_key, notes, recorded_by_user_id
           ) VALUES ($1, $2, $3, $4, 'membership', $5, $6, $7, 'pending', $8, $9, NULL)`,
          [
            orgId,
            branchId,
            memberId,
            memberMembershipId,
            input.paymentMethod,
            priceCentavos,
            plan.currency_code.trim(),
            `kiosk_pay_${crypto.randomUUID()}`,
            `Self-service kiosk plan selection: ${plan.name}`,
          ],
        );
        paymentPending = true;
        paymentDueCentavos = priceCentavos;
      }
    } else {
      // walk_in_day
      planLabel = 'Walk-In Day Pass';
      entryMethod = 'walk_in';
      const walkInCentavos = org.walk_in_rate_centavos !== null ? Number(org.walk_in_rate_centavos) : 0;
      if (walkInCentavos > 0) {
        await tx.query(
          `INSERT INTO member_payments (
             organization_id, branch_id, member_id, member_membership_id,
             purpose, payment_method, amount_centavos, currency_code,
             status, idempotency_key, notes, recorded_by_user_id
           ) VALUES ($1, $2, $3, NULL, 'walk_in', $4, $5, $6, 'pending', $7, 'Self-service kiosk walk-in day pass', NULL)`,
          [
            orgId,
            branchId,
            memberId,
            input.paymentMethod,
            walkInCentavos,
            orgCurrency,
            `kiosk_pay_${crypto.randomUUID()}`,
          ],
        );
        paymentPending = true;
        paymentDueCentavos = walkInCentavos;
      }
    }

    await tx.query(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, member_membership_id, qr_token_id,
         entry_method, status, is_self_service, check_in_at, server_received_at,
         is_offline, idempotency_key, sync_status, recorded_by_user_id
       ) VALUES ($1, $2, $3, $4, NULL, $5, 'checked_in', true, $6, $6, false, $7, 'accepted', NULL)`,
      [
        orgId,
        branchId,
        memberId,
        memberMembershipId,
        entryMethod,
        serverNow,
        `kiosk_att_${crypto.randomUUID()}`,
      ],
    );

    const firstName = memberFullName.trim().split(/\s+/)[0] || 'Member';
    const out: KioskCheckInResultDto = {
      gymId,
      firstName,
      branchName,
      planLabel,
      checkInAt: serverNow.toISOString(),
      paymentPending,
      paymentDueCentavos,
      currencyCode: orgCurrency,
    };
    return out;
  });

  return c.json({ data: result }, 201);
});

/**
 * Public member-side self-check-out via branch entrance QR.
 */
kioskRoutes.post('/:token/check-out', rateLimit('qr_scan', 60), async (c) => {
  const token = c.req.param('token');
  const input = kioskCheckOutSchema.parse(await c.req.json());
  const db = c.get('db');
  const { orgId, branchId } = await resolveKioskBranchOrThrow(db, token);

  const result = await db.withTenantTx({ orgId, userId: '' }, async (tx) => {
    const resolved = await resolveMemberByQrOrGymId(tx, orgId, { gymId: input.gymId });
    if (resolved.status !== 'found' || !resolved.memberId) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Gym ID not found for this gym');
    }

    const memberRes = await tx.query<{ gym_id: string; full_name: string; deleted_at: Date | null }>(
      `SELECT gym_id, full_name, deleted_at FROM members WHERE organization_id = $1 AND id = $2 LIMIT 1 FOR UPDATE`,
      [orgId, resolved.memberId],
    );
    if (!memberRes.rows[0] || memberRes.rows[0].deleted_at !== null) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Gym ID not found for this gym');
    }
    const branchRes = await tx.query<{ name: string }>(
      `SELECT name FROM branches WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, branchId],
    );

    const activeRes = await tx.query<{ id: string; check_in_at: Date }>(
      `SELECT id, check_in_at FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2
          AND status = 'checked_in' AND sync_status = 'accepted'
        LIMIT 1 FOR UPDATE`,
      [orgId, resolved.memberId],
    );
    const active = activeRes.rows[0];
    if (!active) {
      throw new AppError(422, 'NO_ACTIVE_SESSION', 'No active check-in session found for this Gym ID');
    }

    const updRes = await tx.query<{ check_out_at: Date; duration_minutes: number | null }>(
      `UPDATE attendance_sessions
          SET status = 'checked_out', check_out_at = now(), updated_at = now()
        WHERE organization_id = $1 AND id = $2
        RETURNING check_out_at, duration_minutes`,
      [orgId, active.id],
    );

    const firstName = memberRes.rows[0]!.full_name.trim().split(/\s+/)[0] || 'Member';
    const out: KioskCheckOutResultDto = {
      gymId: memberRes.rows[0]!.gym_id,
      firstName,
      branchName: branchRes.rows[0]?.name ?? 'Main Branch',
      checkInAt: new Date(active.check_in_at).toISOString(),
      checkOutAt: new Date(updRes.rows[0]!.check_out_at).toISOString(),
      durationMinutes: updRes.rows[0]!.duration_minutes,
    };
    return out;
  });

  return c.json({ data: result }, 200);
});
