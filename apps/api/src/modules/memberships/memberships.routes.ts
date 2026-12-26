import {
  addCalendarDays,
  assignMembershipSchema,
  computePlanEndDate,
  createFreezeSchema,
  createPlanSchema,
  diffCalendarDays,
  getLocalDateInTimezone,
  unfreezeSchema,
  updatePlanSchema,
  type MemberMembershipDto,
  type MembershipFreezeDto,
  type MembershipPlanDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';

export const plansRoutes = new Hono<AppEnv>();
export const membershipsRoutes = new Hono<AppEnv>();
export const freezesRoutes = new Hono<AppEnv>();

plansRoutes.use('*', requireAuth, rejectClientTenantOverride);
membershipsRoutes.use('*', requireAuth, rejectClientTenantOverride);
freezesRoutes.use('*', requireAuth, rejectClientTenantOverride);

interface FreezePolicy {
  min_days: number;
  max_days_per_term: number;
  max_freezes_per_term: number;
  fee_centavos: number;
  allow_monthly_plus: boolean;
}

const DEFAULT_FREEZE_POLICY: FreezePolicy = {
  min_days: 7,
  max_days_per_term: 30,
  max_freezes_per_term: 2,
  fee_centavos: 0,
  allow_monthly_plus: true,
};

plansRoutes.get('/', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      id: string;
      organization_id: string;
      name: string;
      duration_type: MembershipPlanDto['durationType'];
      duration_days: number | null;
      price_centavos: string;
      currency_code: string;
      grace_days: number;
      branch_access_scope: MembershipPlanDto['branchAccessScope'];
      freeze_allowed: boolean;
      status: MembershipPlanDto['status'];
      created_at: Date;
    }>(
      `SELECT id, organization_id, name, duration_type, duration_days, price_centavos,
              currency_code, grace_days, branch_access_scope, freeze_allowed, status, created_at
         FROM membership_plans WHERE organization_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    const pbRes = await tx.query<{ plan_id: string; branch_id: string }>(
      'SELECT plan_id, branch_id FROM membership_plan_branches WHERE organization_id = $1',
      [orgId],
    );
    const pbMap = new Map<string, string[]>();
    for (const row of pbRes.rows) {
      const list = pbMap.get(row.plan_id) ?? [];
      list.push(row.branch_id);
      pbMap.set(row.plan_id, list);
    }
    return res.rows.map(
      (r): MembershipPlanDto => ({
        id: r.id,
        organizationId: r.organization_id,
        name: r.name,
        durationType: r.duration_type,
        durationDays: r.duration_days,
        priceCentavos: Number(r.price_centavos),
        currencyCode: r.currency_code.trim(),
        graceDays: r.grace_days,
        branchAccessScope: r.branch_access_scope,
        branchIds: pbMap.get(r.id) ?? [],
        freezeAllowed: r.freeze_allowed,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    );
  });

  return c.json({ data }, 200);
});

plansRoutes.post('/', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createPlanSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const plan = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    if (input.branchAccessScope === 'selected' && input.branchIds.length === 0) {
      throw new AppError(400, 'BRANCHES_REQUIRED', 'Select at least one branch for selected-branch plans');
    }
    const res = await tx.query<{ id: string; created_at: Date }>(
      `INSERT INTO membership_plans (
         organization_id, name, duration_type, duration_days, price_centavos,
         currency_code, grace_days, branch_access_scope, freeze_allowed
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      [
        orgId,
        input.name,
        input.durationType,
        input.durationDays ?? null,
        input.priceCentavos,
        input.currencyCode,
        input.graceDays,
        input.branchAccessScope,
        input.freezeAllowed,
      ],
    );
    const planId = res.rows[0]!.id;
    for (const branchId of new Set(input.branchIds)) {
      await tx.query(
        'INSERT INTO membership_plan_branches (organization_id, plan_id, branch_id) VALUES ($1, $2, $3)',
        [orgId, planId, branchId],
      );
    }
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'plan.created',
      entityType: 'membership_plan',
      entityId: planId,
      afterJson: { name: input.name, durationType: input.durationType, priceCentavos: input.priceCentavos },
      requestId,
    });
    const dto: MembershipPlanDto = {
      id: planId,
      organizationId: orgId,
      name: input.name,
      durationType: input.durationType,
      durationDays: input.durationDays ?? null,
      priceCentavos: input.priceCentavos,
      currencyCode: input.currencyCode,
      graceDays: input.graceDays,
      branchAccessScope: input.branchAccessScope,
      branchIds: [...new Set(input.branchIds)],
      freezeAllowed: input.freezeAllowed,
      status: 'active',
      createdAt: new Date(res.rows[0]!.created_at).toISOString(),
    };
    return dto;
  });

  return c.json({ data: plan }, 201);
});

plansRoutes.patch('/:id', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const planId = c.req.param('id');
  const input = updatePlanSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prev = await tx.query<{
      name: string;
      duration_type: MembershipPlanDto['durationType'];
      duration_days: number | null;
      price_centavos: string;
      grace_days: number;
      branch_access_scope: MembershipPlanDto['branchAccessScope'];
      freeze_allowed: boolean;
      status: MembershipPlanDto['status'];
    }>(
      `SELECT name, duration_type, duration_days, price_centavos, grace_days,
              branch_access_scope, freeze_allowed, status
         FROM membership_plans
        WHERE organization_id = $1 AND id = $2
        FOR UPDATE`,
      [orgId, planId],
    );
    const p = prev.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Plan not found');

    const nextDurationType = input.durationType ?? p.duration_type;
    const nextDurationDays =
      nextDurationType === 'custom'
        ? (input.durationDays !== undefined ? input.durationDays : p.duration_days)
        : null;
    if (nextDurationType === 'custom' && (!nextDurationDays || nextDurationDays < 1)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'durationDays is required for custom duration plans');
    }

    const nextScope = input.branchAccessScope ?? p.branch_access_scope;
    const shouldSyncBranches =
      input.branchAccessScope !== undefined || input.branchIds !== undefined;

    if (shouldSyncBranches) {
      if (nextScope === 'selected') {
        const nextBranchIds = input.branchIds
          ? [...new Set(input.branchIds)]
          : (
              await tx.query<{ branch_id: string }>(
                'SELECT branch_id FROM membership_plan_branches WHERE organization_id = $1 AND plan_id = $2',
                [orgId, planId],
              )
            ).rows.map((r) => r.branch_id);
        if (nextBranchIds.length === 0) {
          throw new AppError(
            400,
            'BRANCHES_REQUIRED',
            'Select at least one branch for selected-branch plans',
          );
        }
        await tx.query(
          'DELETE FROM membership_plan_branches WHERE organization_id = $1 AND plan_id = $2',
          [orgId, planId],
        );
        for (const branchId of nextBranchIds) {
          await tx.query(
            'INSERT INTO membership_plan_branches (organization_id, plan_id, branch_id) VALUES ($1, $2, $3)',
            [orgId, planId, branchId],
          );
        }
      } else {
        await tx.query(
          'DELETE FROM membership_plan_branches WHERE organization_id = $1 AND plan_id = $2',
          [orgId, planId],
        );
      }
    }

    const nextStatus = input.status ?? p.status;
    const nextName = input.name ?? p.name;
    const nextPrice = input.priceCentavos ?? Number(p.price_centavos);
    const nextGrace = input.graceDays ?? p.grace_days;
    const nextFreeze = input.freezeAllowed ?? p.freeze_allowed;

    await tx.query(
      `UPDATE membership_plans
          SET name = $3,
              duration_type = $4,
              duration_days = $5,
              price_centavos = $6,
              grace_days = $7,
              branch_access_scope = $8,
              freeze_allowed = $9,
              status = $10,
              updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        orgId,
        planId,
        nextName,
        nextDurationType,
        nextDurationDays,
        nextPrice,
        nextGrace,
        nextScope,
        nextFreeze,
        nextStatus,
      ],
    );

    const action =
      input.status && input.status !== p.status
        ? input.status === 'archived'
          ? 'plan.archived'
          : 'plan.restored'
        : 'plan.updated';

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action,
      entityType: 'membership_plan',
      entityId: planId,
      beforeJson: {
        name: p.name,
        durationType: p.duration_type,
        priceCentavos: Number(p.price_centavos),
        status: p.status,
      },
      afterJson: {
        name: nextName,
        durationType: nextDurationType,
        durationDays: nextDurationDays,
        priceCentavos: nextPrice,
        graceDays: nextGrace,
        branchAccessScope: nextScope,
        freezeAllowed: nextFreeze,
        status: nextStatus,
      },
      requestId,
    });
  });

  return c.json({ data: { updated: true } }, 200);
});

plansRoutes.delete('/:id', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const planId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prev = await tx.query<{ name: string; status: string }>(
      `SELECT name, status FROM membership_plans
        WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, planId],
    );
    const p = prev.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Plan not found');

    await tx.query(
      `UPDATE membership_plans SET status = 'archived', updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, planId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'plan.archived',
      entityType: 'membership_plan',
      entityId: planId,
      beforeJson: { name: p.name, status: p.status },
      afterJson: { name: p.name, status: 'archived' },
      requestId,
    });
  });

  return c.json({ data: { deleted: true, status: 'archived' } }, 200);
});

membershipsRoutes.get('/member/:memberId', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const memberId = c.req.param('memberId');
  const db = c.get('db');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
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
    }>(
      `SELECT mm.id, mm.organization_id, mm.branch_id, mm.member_id, mm.plan_id,
              p.name AS plan_name, mm.branch_access_scope,
              mm.start_date::text, mm.original_end_date::text, mm.current_end_date::text,
              mm.grace_end_date::text, mm.total_frozen_days, mm.status, mm.created_at,
              (SELECT f.id FROM membership_freezes f
                WHERE f.organization_id = mm.organization_id AND f.member_membership_id = mm.id
                  AND f.status = 'active' LIMIT 1) AS active_freeze_id
         FROM member_memberships mm
         JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
        WHERE mm.organization_id = $1 AND mm.member_id = $2
        ORDER BY mm.created_at DESC`,
      [orgId, memberId],
    );
    const brRes = await tx.query<{ member_membership_id: string; branch_id: string }>(
      `SELECT member_membership_id, branch_id FROM member_membership_branches
        WHERE organization_id = $1 AND member_membership_id = ANY($2::uuid[])`,
      [orgId, res.rows.map((r) => r.id)],
    );
    const brMap = new Map<string, string[]>();
    for (const row of brRes.rows) {
      const list = brMap.get(row.member_membership_id) ?? [];
      list.push(row.branch_id);
      brMap.set(row.member_membership_id, list);
    }

    return res.rows.map(
      (r): MemberMembershipDto => ({
        id: r.id,
        organizationId: r.organization_id,
        branchId: r.branch_id,
        memberId: r.member_id,
        planId: r.plan_id,
        planName: r.plan_name,
        branchAccessScope: r.branch_access_scope,
        allowedBranchIds: brMap.get(r.id) ?? (r.branch_access_scope === 'single' ? [r.branch_id] : []),
        startDate: r.start_date,
        originalEndDate: r.original_end_date,
        currentEndDate: r.current_end_date,
        graceEndDate: r.grace_end_date,
        totalFrozenDays: r.total_frozen_days,
        status: r.status,
        activeFreezeId: r.active_freeze_id,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    );
  });

  return c.json({ data }, 200);
});

membershipsRoutes.post('/member/:memberId', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_manage_membership) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_manage_membership capability');
  }
  const memberId = c.req.param('memberId');
  const input = assignMembershipSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const assigned = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const planRes = await tx.query<{
      id: string;
      name: string;
      duration_type: MembershipPlanDto['durationType'];
      duration_days: number | null;
      price_centavos: string;
      currency_code: string;
      grace_days: number;
      branch_access_scope: MemberMembershipDto['branchAccessScope'];
      status: string;
    }>(
      `SELECT id, name, duration_type, duration_days, price_centavos::text, currency_code, grace_days, branch_access_scope, status
         FROM membership_plans WHERE organization_id = $1 AND id = $2 LIMIT 1`,
      [orgId, input.planId],
    );
    const plan = planRes.rows[0];
    if (!plan || plan.status !== 'active') throw new AppError(404, 'NOT_FOUND', 'Active plan not found');

    const priorRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_memberships WHERE organization_id = $1 AND member_id = $2`,
      [orgId, memberId],
    );
    const isRenewal = Number(priorRes.rows[0]?.cnt ?? '0') > 0;
    const planPriceCentavos = Number(plan.price_centavos);
    const discountCentavos = input.discountCentavos ?? 0;
    const payableCentavos = Math.max(0, planPriceCentavos - discountCentavos);
    const shouldCreatePayment = input.createPaymentRecord !== false && payableCentavos > 0;
    const confirmNow = shouldCreatePayment && Boolean(input.confirmPaymentNow);
    const lifecycleState = shouldCreatePayment && !confirmNow
      ? (isRenewal ? 'renewal_pending' : 'pending_activation')
      : 'active';

    const brTzRes = await tx.query<{ timezone: string }>(
      'SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2',
      [orgId, input.branchId],
    );
    const tz = brTzRes.rows[0]?.timezone ?? auth.defaultTimezone ?? 'Asia/Manila';
    const todayIso = getLocalDateInTimezone(new Date(), tz);
    const startDate = input.startDate ?? todayIso;
    const endDate = computePlanEndDate(startDate, plan.duration_type, plan.duration_days);
    const graceEndDate = addCalendarDays(endDate, plan.grace_days);

    // Serialize concurrent assign clicks on this member & block duplicate overlapping active plans!
    const memberLock = await tx.query<{ id: string }>(
      `SELECT id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [orgId, memberId],
    );
    if (!memberLock.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');

    const activeDupRes = await tx.query<{
      id: string;
      plan_name: string;
      start_date: string;
      current_end_date: string;
      lifecycle_state: string;
    }>(
      `SELECT mm.id, p.name AS plan_name, mm.start_date::text, mm.current_end_date::text, mm.lifecycle_state
         FROM member_memberships mm
         JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
        WHERE mm.organization_id = $1
          AND mm.member_id = $2
          AND mm.status IN ('active', 'frozen', 'pending')
          AND mm.lifecycle_state NOT IN ('cancelled', 'expired')
          AND mm.current_end_date >= $3::date
        ORDER BY mm.current_end_date DESC
        LIMIT 1`,
      [orgId, memberId, todayIso],
    );
    const dup = activeDupRes.rows[0];
    if (dup) {
      const dupStart = String(dup.start_date).slice(0, 10);
      const dupEnd = String(dup.current_end_date).slice(0, 10);
      throw new AppError(
        409,
        'ACTIVE_MEMBERSHIP_EXISTS',
        `Member already has an active ${dup.plan_name} membership (${dupStart} to ${dupEnd}). Renew instead to extend after current expiry.`,
        [
          { field: 'existingMembershipId', issue: dup.id },
          { field: 'planName', issue: dup.plan_name },
          { field: 'startDate', issue: dupStart },
          { field: 'endDate', issue: dupEnd },
          { field: 'lifecycleState', issue: dup.lifecycle_state },
        ],
      );
    }

    const insRes = await tx.query<{ id: string; created_at: Date }>(
      `INSERT INTO member_memberships (
         organization_id, branch_id, member_id, plan_id, branch_access_scope,
         start_date, original_end_date, current_end_date, grace_end_date,
         status, lifecycle_state, price_snapshot_centavos, discount_centavos, assigned_by
       ) VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $7::date, $8::date, 'active', $9, $10, $11, $12)
       RETURNING id, created_at`,
      [
        orgId,
        input.branchId,
        memberId,
        plan.id,
        plan.branch_access_scope,
        startDate,
        endDate,
        graceEndDate,
        lifecycleState,
        planPriceCentavos,
        discountCentavos,
        auth.userId,
      ],
    );
    const mmId = insRes.rows[0]!.id;

    // Interconnect with Payments & Finance: create pending payment awaiting confirmation
    // (or confirmed with receipt when funds already received). Ready for future GCash/QR Ph/Bank webhooks.
    let paymentId: string | null = null;
    let paymentStatus: 'pending' | 'confirmed' | null = null;
    if (shouldCreatePayment) {
      const paymentMethod = input.paymentMethod ?? 'cash';
      const providerName =
        paymentMethod === 'gcash'
          ? 'gcash_manual'
          : paymentMethod === 'bank_transfer'
            ? 'bank_manual'
            : 'manual';
      let receiptNumber: string | null = null;
      if (confirmNow) {
        const seqRes = await tx.query<{ seq: string }>(
          `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
            WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
          [orgId],
        );
        receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;
      }
      const payRes = await tx.query<{ id: string }>(
        `INSERT INTO member_payments (
           organization_id, branch_id, member_id, member_membership_id, purpose,
           payment_method, external_reference, amount_centavos, currency_code,
           status, receipt_number, idempotency_key, notes,
           recorded_by_user_id, confirmed_by_user_id, paid_at,
           provider_name, provider_fee_centavos, net_settlement_centavos
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, $12, $13,
           $14, $15, $16,
           $17, 0, $8
         ) RETURNING id`,
        [
          orgId,
          input.branchId,
          memberId,
          mmId,
          isRenewal ? 'membership' : 'membership',
          paymentMethod,
          input.externalReference ?? null,
          payableCentavos,
          plan.currency_code.trim(),
          confirmNow ? 'confirmed' : 'pending',
          receiptNumber,
          `mm_pay:${mmId}`,
          `${isRenewal ? 'Renewal' : 'Membership'} for ${plan.name}`,
          auth.userId,
          confirmNow ? auth.userId : null,
          confirmNow ? new Date() : null,
          providerName,
        ],
      );
      paymentId = payRes.rows[0]!.id;
      paymentStatus = confirmNow ? 'confirmed' : 'pending';
    }

    let snapshotBranches: string[] = [];
    if (plan.branch_access_scope === 'selected') {
      if (input.branchIds && input.branchIds.length > 0) {
        snapshotBranches = [...new Set(input.branchIds)];
      } else {
        const pbRes = await tx.query<{ branch_id: string }>(
          'SELECT branch_id FROM membership_plan_branches WHERE organization_id = $1 AND plan_id = $2',
          [orgId, plan.id],
        );
        snapshotBranches = pbRes.rows.map((r) => r.branch_id);
      }
      for (const bid of snapshotBranches) {
        await tx.query(
          'INSERT INTO member_membership_branches (organization_id, member_membership_id, branch_id) VALUES ($1, $2, $3)',
          [orgId, mmId, bid],
        );
      }
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: isRenewal ? 'membership.renewed' : 'membership.assigned',
      entityType: 'member_membership',
      entityId: mmId,
      afterJson: {
        memberId,
        planId: plan.id,
        startDate,
        endDate,
        scope: plan.branch_access_scope,
        paymentId,
        paymentStatus,
      },
      requestId,
    });

    const dto: MemberMembershipDto & { paymentId?: string | null; paymentStatus?: 'pending' | 'confirmed' | null } = {
      id: mmId,
      organizationId: orgId,
      branchId: input.branchId,
      memberId,
      planId: plan.id,
      planName: plan.name,
      branchAccessScope: plan.branch_access_scope,
      allowedBranchIds: plan.branch_access_scope === 'single' ? [input.branchId] : snapshotBranches,
      startDate,
      originalEndDate: endDate,
      currentEndDate: endDate,
      graceEndDate,
      totalFrozenDays: 0,
      status: 'active',
      activeFreezeId: null,
      createdAt: new Date(insRes.rows[0]!.created_at).toISOString(),
      paymentId,
      paymentStatus,
    };
    return dto;
  });

  return c.json({ data: assigned }, 201);
});

// Freeze / Hold workflow reading configurable org policy placeholders (R22, ASM-06)
membershipsRoutes.post('/:id/freezes', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const mmId = c.req.param('id');
  const input = createFreezeSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const freeze = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const orgPolRes = await tx.query<{ policy_config_json: { freeze?: Partial<FreezePolicy> } }>(
      'SELECT policy_config_json FROM organizations WHERE id = $1',
      [orgId],
    );
    const policy: FreezePolicy = {
      ...DEFAULT_FREEZE_POLICY,
      ...(orgPolRes.rows[0]?.policy_config_json?.freeze ?? {}),
    };

    const brTzRes = await tx.query<{ timezone: string }>(
      'SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2',
      [orgId, input.branchId],
    );
    const todayIso = getLocalDateInTimezone(new Date(), brTzRes.rows[0]?.timezone ?? auth.defaultTimezone ?? 'Asia/Manila');

    const isBackdated = input.isBackdated || input.startDate < todayIso;
    if (isBackdated && auth.role !== 'owner') {
      throw new AppError(403, 'OWNER_REQUIRED_FOR_BACKDATE', 'Only the Organization Owner can approve a back-dated freeze');
    }

    const mmRes = await tx.query<{
      id: string;
      member_id: string;
      status: string;
      current_end_date: string;
      total_frozen_days: number;
      freeze_allowed: boolean;
      duration_type: string;
    }>(
      `SELECT mm.id, mm.member_id, mm.status, mm.current_end_date::text, mm.total_frozen_days,
              p.freeze_allowed, p.duration_type
         FROM member_memberships mm
         JOIN membership_plans p ON p.organization_id = mm.organization_id AND p.id = mm.plan_id
        WHERE mm.organization_id = $1 AND mm.id = $2
        FOR UPDATE`,
      [orgId, mmId],
    );
    const mm = mmRes.rows[0];
    if (!mm) throw new AppError(404, 'NOT_FOUND', 'Membership not found');
    if (mm.status !== 'active') {
      throw new AppError(409, 'INVALID_MEMBERSHIP_STATUS', `Cannot freeze a membership with status '${mm.status}'`);
    }
    if (!mm.freeze_allowed) {
      throw new AppError(422, 'FREEZE_NOT_ALLOWED_ON_PLAN', 'Freeze/hold is not enabled on this membership plan');
    }

    // Require active check-in to be closed before freezing (ASM-06).
    const activeCheckIn = await tx.query(
      `SELECT 1 FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2 AND status = 'checked_in' AND sync_status = 'accepted'`,
      [orgId, mm.member_id],
    );
    if (activeCheckIn.rowCount && activeCheckIn.rowCount > 0) {
      throw new AppError(409, 'ACTIVE_CHECKIN_EXISTS', 'Check out the member before freezing their membership');
    }

    const requestedDays = diffCalendarDays(input.startDate, input.plannedEndDate);
    if (requestedDays < policy.min_days) {
      throw new AppError(422, 'FREEZE_TOO_SHORT', `Minimum freeze length is ${policy.min_days} days`);
    }
    if (mm.total_frozen_days + requestedDays > policy.max_days_per_term) {
      throw new AppError(
        422,
        'FREEZE_LIMIT_EXCEEDED',
        `Total frozen days cannot exceed ${policy.max_days_per_term} days per term`,
      );
    }

    const freezeCountRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM membership_freezes
        WHERE organization_id = $1 AND member_membership_id = $2 AND status <> 'cancelled'`,
      [orgId, mmId],
    );
    if (Number(freezeCountRes.rows[0]?.cnt ?? '0') >= policy.max_freezes_per_term) {
      throw new AppError(
        422,
        'FREEZE_COUNT_EXCEEDED',
        `Maximum of ${policy.max_freezes_per_term} separate freezes per term reached`,
      );
    }

    const insRes = await tx.query<{ id: string; created_at: Date }>(
      `INSERT INTO membership_freezes (
         organization_id, branch_id, member_membership_id, start_date, planned_end_date,
         old_expiry_date, is_backdated, reason, status, approved_by
       ) VALUES ($1, $2, $3, $4::date, $5::date, $6::date, $7, $8, 'active', $9)
       RETURNING id, created_at`,
      [orgId, input.branchId, mmId, input.startDate, input.plannedEndDate, mm.current_end_date, isBackdated, input.reason, auth.userId],
    );
    const freezeId = insRes.rows[0]!.id;

    await tx.query(
      `UPDATE member_memberships SET status = 'frozen', updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, mmId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'membership.frozen',
      entityType: 'membership_freeze',
      entityId: freezeId,
      reason: input.reason,
      beforeJson: { expiryDate: mm.current_end_date, status: 'active' },
      afterJson: { startDate: input.startDate, plannedEndDate: input.plannedEndDate, isBackdated },
      requestId,
    });

    const dto: MembershipFreezeDto = {
      id: freezeId,
      organizationId: orgId,
      branchId: input.branchId,
      memberMembershipId: mmId,
      startDate: input.startDate,
      plannedEndDate: input.plannedEndDate,
      actualEndDate: null,
      actualFrozenDays: null,
      oldExpiryDate: mm.current_end_date,
      newExpiryDate: null,
      isBackdated,
      reason: input.reason,
      status: 'active',
      approvedBy: auth.userId,
      endedBy: null,
      createdAt: new Date(insRes.rows[0]!.created_at).toISOString(),
    };
    return dto;
  });

  return c.json({ data: freeze }, 201);
});

freezesRoutes.post('/:id/unfreeze', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const freezeId = c.req.param('id');
  const input = unfreezeSchema.parse(await c.req.json().catch(() => ({})));
  const db = c.get('db');
  const requestId = c.get('requestId');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const fRes = await tx.query<{
      id: string;
      branch_id: string;
      member_membership_id: string;
      start_date: string;
      planned_end_date: string;
      old_expiry_date: string;
      status: string;
    }>(
      `SELECT id, branch_id, member_membership_id, start_date::text, planned_end_date::text, old_expiry_date::text, status
         FROM membership_freezes WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, freezeId],
    );
    const f = fRes.rows[0];
    if (!f) throw new AppError(404, 'NOT_FOUND', 'Freeze record not found');
    assertBranchScope(auth, f.branch_id);
    if (f.status !== 'active') {
      throw new AppError(409, 'FREEZE_ALREADY_ENDED', `Freeze is already ${f.status}`);
    }

    const brTzRes = await tx.query<{ timezone: string }>(
      'SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2',
      [orgId, f.branch_id],
    );
    const actualEndDate =
      input.actualEndDate ??
      getLocalDateInTimezone(new Date(), brTzRes.rows[0]?.timezone ?? auth.defaultTimezone ?? 'Asia/Manila');

    const actualFrozenDays = diffCalendarDays(f.start_date, actualEndDate);
    const mmRes = await tx.query<{ grace_end_date: string; current_end_date: string }>(
      `SELECT current_end_date::text, grace_end_date::text FROM member_memberships
        WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, f.member_membership_id],
    );
    const graceGap = diffCalendarDays(mmRes.rows[0]!.current_end_date, mmRes.rows[0]!.grace_end_date);
    const newExpiryDate = addCalendarDays(f.old_expiry_date, actualFrozenDays);
    const newGraceEndDate = addCalendarDays(newExpiryDate, graceGap);

    await tx.query(
      `UPDATE membership_freezes
          SET actual_end_date = $3::date, actual_frozen_days = $4, new_expiry_date = $5::date,
              status = 'ended', ended_by = $6, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, freezeId, actualEndDate, actualFrozenDays, newExpiryDate, auth.userId],
    );

    await tx.query(
      `UPDATE member_memberships
          SET current_end_date = $3::date, grace_end_date = $4::date,
              total_frozen_days = total_frozen_days + $5, status = 'active', updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, f.member_membership_id, newExpiryDate, newGraceEndDate, actualFrozenDays],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: f.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'membership.unfrozen',
      entityType: 'membership_freeze',
      entityId: freezeId,
      reason: input.reason ?? 'unfrozen',
      beforeJson: { oldExpiryDate: f.old_expiry_date },
      afterJson: { actualEndDate, actualFrozenDays, newExpiryDate },
      requestId,
    });

    return { freezeId, actualEndDate, actualFrozenDays, oldExpiryDate: f.old_expiry_date, newExpiryDate };
  });

  return c.json({ data: result }, 200);
});
