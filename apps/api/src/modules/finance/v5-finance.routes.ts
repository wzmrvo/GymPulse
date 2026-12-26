import {
  allocatePaymentOldestFirst,
  computeInstallmentStatus,
  generateInstallmentSchedule,
  getLocalDateInTimezone,
  reconcilePaymentLists,
  reverseAllocationsForRefund,
} from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { recordOpsFailure } from '../../lib/ops-counters.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { FixtureQrPhProvider } from '../../providers/payment-gateway.js';
import { writeAuditEvent } from '../administration/index.js';
import { assertFeatureEntitlement } from '../subscriptions/index.js';

export const v5FinanceRoutes = new Hono<AppEnv>();
export const paymentWebhookRoutes = new Hono<AppEnv>();

const ONLINE_METHODS = new Set(['gcash']);

const createInstallmentPlanSchema = z.object({
  branchId: z.string().uuid(),
  memberId: z.string().uuid(),
  memberMembershipId: z.string().uuid().optional().nullable(),
  totalCentavos: z.number().int().positive().max(100_000_000),
  downPaymentCentavos: z.number().int().min(0).max(100_000_000).default(0),
  currencyCode: z.string().length(3).default('PHP'),
  scheduleType: z.enum(['weekly', 'biweekly', 'monthly', 'custom']),
  installmentCount: z.number().int().min(1).max(60),
  firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  customDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  notes: z.string().max(400).optional(),
});

const payInstallmentSchema = z.object({
  paymentMethod: z.enum(['cash', 'gcash', 'bank_transfer', 'other_manual']),
  amountCentavos: z.number().int().positive().max(100_000_000),
  externalReference: z.string().max(120).optional().nullable(),
  idempotencyKey: z.string().min(4).max(120).optional(),
  notes: z.string().max(400).optional(),
});

const refundAllocationSchema = z.object({
  amountCentavos: z.number().int().positive(),
  reason: z.string().min(5).max(300),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const reconcileInputSchema = z.object({
  provider: z.string().min(2).max(40).default('qrph_fixture'),
  providerRecords: z
    .array(
      z.object({
        externalReference: z.string().min(1).max(120),
        amountCentavos: z.number().int().min(0),
        status: z.enum(['pending', 'confirmed', 'failed', 'refunded', 'voided']),
      }),
    )
    .max(500),
});

v5FinanceRoutes.use('*', requireAuth, rejectClientTenantOverride);

v5FinanceRoutes.get('/installments', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const branchId = c.req.query('branchId');
  if (branchId) assertBranchScope(auth, branchId);
  const db = c.get('db');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `
      SELECT ip.id, ip.organization_id, ip.branch_id, ip.member_id, m.full_name AS member_name,
             ip.total_centavos::text, ip.down_payment_centavos::text, ip.currency_code,
             ip.schedule_type, ip.installment_count, ip.late_fee_centavos::text,
             ip.status, ip.notes, ip.created_at
        FROM installment_plans ip
        JOIN members m ON m.organization_id = ip.organization_id AND m.id = ip.member_id
       WHERE ip.organization_id = $1`;
    if (branchId) {
      params.push(branchId);
      sql += ` AND ip.branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND ip.branch_id = ANY($${params.length}::uuid[])`;
    }
    sql += ` ORDER BY ip.created_at DESC LIMIT 100`;

    const planRes = await tx.query<{
      id: string;
      organization_id: string;
      branch_id: string;
      member_id: string;
      member_name: string;
      total_centavos: string;
      down_payment_centavos: string;
      currency_code: string;
      schedule_type: string;
      installment_count: number;
      late_fee_centavos: string;
      status: string;
      notes: string | null;
      created_at: Date;
    }>(sql, params);

    const planIds = planRes.rows.map((p) => p.id);
    const itemsByPlan = new Map<string, Array<{
      id: string;
      seqNumber: number;
      dueDate: string;
      amountDueCentavos: number;
      amountPaidCentavos: number;
      status: string;
    }>>();

    if (planIds.length > 0) {
      const itemsRes = await tx.query<{
        id: string;
        plan_id: string;
        seq_number: number;
        due_date: string;
        amount_due_centavos: string;
        amount_paid_centavos: string;
        status: string;
      }>(
        `SELECT id, plan_id, seq_number, due_date::text, amount_due_centavos::text,
                amount_paid_centavos::text, status
           FROM installment_items
          WHERE organization_id = $1 AND plan_id = ANY($2::uuid[])
          ORDER BY seq_number ASC`,
        [orgId, planIds],
      );
      for (const it of itemsRes.rows) {
        const list = itemsByPlan.get(it.plan_id) ?? [];
        const dueDate = String(it.due_date).slice(0, 10);
        const amountDueCentavos = Number(it.amount_due_centavos);
        const amountPaidCentavos = Number(it.amount_paid_centavos);
        list.push({
          id: it.id,
          seqNumber: it.seq_number,
          dueDate,
          amountDueCentavos,
          amountPaidCentavos,
          status: computeInstallmentStatus({
            amountDueCentavos,
            amountPaidCentavos,
            dueDate,
            todayManilaIso: todayManila,
            isVoid: it.status === 'void',
          }),
        });
        itemsByPlan.set(it.plan_id, list);
      }
    }

    return planRes.rows.map((p) => {
      const items = itemsByPlan.get(p.id) ?? [];
      const paidCentavos = items.reduce((s, x) => s + x.amountPaidCentavos, 0);
      const outstandingCentavos = Math.max(0, Number(p.total_centavos) - paidCentavos);
      const overdueCentavos = items
        .filter((x) => x.status === 'overdue')
        .reduce((s, x) => s + Math.max(0, x.amountDueCentavos - x.amountPaidCentavos), 0);
      return {
        id: p.id,
        organizationId: p.organization_id,
        branchId: p.branch_id,
        memberId: p.member_id,
        memberName: p.member_name,
        totalCentavos: Number(p.total_centavos),
        downPaymentCentavos: Number(p.down_payment_centavos),
        paidCentavos,
        outstandingCentavos,
        overdueCentavos,
        currencyCode: p.currency_code.trim(),
        scheduleType: p.schedule_type,
        installmentCount: p.installment_count,
        lateFeeCentavos: Number(p.late_fee_centavos),
        status: p.status,
        notes: p.notes,
        createdAt: new Date(p.created_at).toISOString(),
        items,
      };
    });
  });

  return c.json({ data }, 200);
});

v5FinanceRoutes.post('/installments', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createInstallmentPlanSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const schedule = generateInstallmentSchedule({
    totalCentavos: input.totalCentavos,
    downPaymentCentavos: input.downPaymentCentavos,
    scheduleType: input.scheduleType,
    installmentCount: input.installmentCount,
    firstDueDate: input.firstDueDate,
    customDates: input.customDates,
  });

  const created = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mCheck = await tx.query<{ id: string }>(
      `SELECT id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
      [orgId, input.memberId],
    );
    if (!mCheck.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');

    const pRes = await tx.query<{ id: string }>(
      `INSERT INTO installment_plans (
         organization_id, branch_id, member_id, member_membership_id,
         total_centavos, down_payment_centavos, currency_code,
         schedule_type, installment_count, late_fee_centavos, status, notes, created_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 'active', $10, $11)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        input.memberId,
        input.memberMembershipId ?? null,
        input.totalCentavos,
        input.downPaymentCentavos,
        input.currencyCode.toUpperCase(),
        input.scheduleType,
        input.installmentCount,
        input.notes ?? null,
        auth.userId,
      ],
    );
    const planId = pRes.rows[0]!.id;

    for (const row of schedule) {
      await tx.query(
        `INSERT INTO installment_items (
           organization_id, branch_id, plan_id, seq_number, due_date, amount_due_centavos, amount_paid_centavos, status
         ) VALUES ($1, $2, $3, $4, $5::date, $6, 0, 'pending')`,
        [orgId, input.branchId, planId, row.seqNumber, row.dueDate, row.amountDueCentavos],
      );
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'installment_plan.created',
      entityType: 'installment_plan',
      entityId: planId,
      afterJson: {
        memberId: input.memberId,
        totalCentavos: input.totalCentavos,
        scheduleType: input.scheduleType,
        installmentCount: input.installmentCount,
      },
      requestId,
    });

    return { id: planId, schedule };
  });

  return c.json({ data: created }, 201);
});

v5FinanceRoutes.post('/installments/:id/pay', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_record_payment) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_record_payment capability');
  }
  const planId = c.req.param('id');
  const input = payInstallmentSchema.parse(await c.req.json());
  const idempotencyKey = c.req.header('idempotency-key') ?? input.idempotencyKey ?? `inst_pay_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    if (ONLINE_METHODS.has(input.paymentMethod)) {
      await assertFeatureEntitlement(tx, orgId, 'online_payments');
    }

    // Lock installment plan first to serialize concurrent payments.
    const planRes = await tx.query<{
      id: string;
      branch_id: string;
      member_id: string;
      member_membership_id: string | null;
      currency_code: string;
      status: string;
    }>(
      `SELECT id, branch_id, member_id, member_membership_id, currency_code, status
         FROM installment_plans
        WHERE organization_id = $1 AND id = $2
        FOR UPDATE`,
      [orgId, planId],
    );
    const plan = planRes.rows[0];
    if (!plan) throw new AppError(404, 'NOT_FOUND', 'Installment plan not found');
    assertBranchScope(auth, plan.branch_id);
    if (plan.status === 'cancelled') {
      throw new AppError(409, 'PLAN_CANCELLED', 'Cannot apply payment to a cancelled installment plan');
    }

    // Idempotent replay check
    const replay = await tx.query<{ id: string }>(
      `SELECT id FROM member_payments WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (replay.rows[0]) {
      return { paymentId: replay.rows[0].id, replayed: true, allocations: [], unappliedCentavos: 0 };
    }

    const itemsRes = await tx.query<{
      id: string;
      seq_number: number;
      due_date: string;
      amount_due_centavos: string;
      amount_paid_centavos: string;
      status: string;
    }>(
      `SELECT id, seq_number, due_date::text, amount_due_centavos::text, amount_paid_centavos::text, status
         FROM installment_items
        WHERE organization_id = $1 AND plan_id = $2 AND status <> 'void'
        ORDER BY due_date ASC, seq_number ASC
        FOR UPDATE`,
      [orgId, planId],
    );

    const balances = itemsRes.rows.map((it) => ({
      id: it.id,
      seqNumber: it.seq_number,
      dueDate: String(it.due_date).slice(0, 10),
      amountDueCentavos: Number(it.amount_due_centavos),
      amountPaidCentavos: Number(it.amount_paid_centavos),
    }));

    const alloc = allocatePaymentOldestFirst(balances, input.amountCentavos);
    if (alloc.allocations.length === 0) {
      throw new AppError(409, 'ALREADY_SETTLED', 'This installment plan has no remaining balance');
    }
    const appliedTotal = alloc.allocations.reduce((s, a) => s + a.amountCentavos, 0);

    // Issue Payment Record sequence number for confirmed payment
    const seqRes = await tx.query<{ seq: string }>(
      `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
        WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
      [orgId],
    );
    const receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;

    const payRes = await tx.query<{ id: string }>(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, member_membership_id, purpose,
         payment_method, external_reference, amount_centavos, currency_code,
         status, receipt_number, idempotency_key, notes,
         recorded_by_user_id, confirmed_by_user_id, paid_at, provider_name,
         provider_fee_centavos, net_settlement_centavos
       ) VALUES ($1, $2, $3, $4, 'membership', $5, $6, $7, $8, 'confirmed', $9, $10, $11, $12, $12, now(), 'manual', 0, $7)
       RETURNING id`,
      [
        orgId,
        plan.branch_id,
        plan.member_id,
        plan.member_membership_id,
        input.paymentMethod,
        input.externalReference ?? null,
        appliedTotal,
        plan.currency_code.trim(),
        receiptNumber,
        idempotencyKey,
        input.notes ?? 'Installment payment',
        auth.userId,
      ],
    );
    const paymentId = payRes.rows[0]!.id;

    for (const a of alloc.allocations) {
      await tx.query(
        `INSERT INTO payment_allocations (
           organization_id, branch_id, payment_id, installment_item_id, amount_centavos, entry_kind
         ) VALUES ($1, $2, $3, $4, $5, 'payment')`,
        [orgId, plan.branch_id, paymentId, a.installmentItemId, a.amountCentavos],
      );
      const item = balances.find((b) => b.id === a.installmentItemId)!;
      const newPaid = item.amountPaidCentavos + a.amountCentavos;
      const newStatus = computeInstallmentStatus({
        amountDueCentavos: item.amountDueCentavos,
        amountPaidCentavos: newPaid,
        dueDate: item.dueDate,
        todayManilaIso: todayManila,
      });
      await tx.query(
        `UPDATE installment_items SET amount_paid_centavos = $3, status = $4, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [orgId, item.id, newPaid, newStatus],
      );
    }

    const remCheck = await tx.query<{ owed: string }>(
      `SELECT COALESCE(sum(amount_due_centavos - amount_paid_centavos), 0)::text AS owed
         FROM installment_items
        WHERE organization_id = $1 AND plan_id = $2 AND status <> 'void'`,
      [orgId, planId],
    );
    if (Number(remCheck.rows[0]?.owed ?? '0') === 0) {
      await tx.query(
        `UPDATE installment_plans SET status = 'settled', updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [orgId, planId],
      );
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: plan.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'installment_payment.recorded',
      entityType: 'member_payment',
      entityId: paymentId,
      afterJson: { planId, appliedTotal, unappliedCentavos: alloc.unappliedCentavos, receiptNumber },
      requestId,
    });

    return { paymentId, receiptNumber, replayed: false, allocations: alloc.allocations, appliedTotal, unappliedCentavos: alloc.unappliedCentavos };
  });

  return c.json({ data: result }, result.replayed ? 200 : 201);
});

v5FinanceRoutes.post('/installments/payments/:paymentId/refund', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'branch_manager' && !auth.capabilities.can_refund) {
    throw new AppError(403, 'FORBIDDEN', 'Branch Manager requires explicit can_refund permission');
  }
  const paymentId = c.req.param('paymentId');
  const input = refundAllocationSchema.parse(await c.req.json());
  const idempotencyKey = c.req.header('idempotency-key') ?? input.idempotencyKey ?? `inst_rf_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');
  const todayManila = getLocalDateInTimezone(new Date(), 'Asia/Manila');

  const out = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const payRes = await tx.query<{
      id: string;
      branch_id: string;
      amount_centavos: string;
      currency_code: string;
      status: string;
    }>(
      `SELECT id, branch_id, amount_centavos::text, currency_code, status
         FROM member_payments WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, paymentId],
    );
    const p = payRes.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    assertBranchScope(auth, p.branch_id);
    if (p.status !== 'confirmed') {
      throw new AppError(422, 'INVALID_PAYMENT_STATUS', 'Only confirmed payments can be refunded');
    }

    const rfDup = await tx.query<{ id: string }>(
      `SELECT id FROM member_refunds WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (rfDup.rows[0]) return { refundId: rfDup.rows[0].id, replayed: true };

    const priorRfRes = await tx.query<{ total: string }>(
      `SELECT COALESCE(sum(amount_centavos), 0)::text AS total
         FROM member_refunds WHERE organization_id = $1 AND original_payment_id = $2`,
      [orgId, paymentId],
    );
    const priorRefunded = Number(priorRfRes.rows[0]?.total ?? '0');
    const paid = Number(p.amount_centavos);
    if (priorRefunded + input.amountCentavos > paid) {
      throw new AppError(409, 'REFUND_EXCEEDS_PAID', 'Refund amount exceeds remaining refundable balance');
    }

    const allocRes = await tx.query<{ installment_item_id: string; amount_centavos: string }>(
      `SELECT installment_item_id, sum(amount_centavos)::text AS amount_centavos
         FROM payment_allocations
        WHERE organization_id = $1 AND payment_id = $2
        GROUP BY installment_item_id
       HAVING sum(amount_centavos) > 0
        ORDER BY min(created_at) ASC`,
      [orgId, paymentId],
    );

    const reversals = reverseAllocationsForRefund(
      allocRes.rows.map((r) => ({ installmentItemId: r.installment_item_id, amountCentavos: Number(r.amount_centavos) })),
      input.amountCentavos,
    );

    const insRf = await tx.query<{ id: string }>(
      `INSERT INTO member_refunds (
         organization_id, branch_id, original_payment_id, amount_centavos,
         currency_code, reason, idempotency_key, approved_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [orgId, p.branch_id, paymentId, input.amountCentavos, p.currency_code.trim(), input.reason, idempotencyKey, auth.userId],
    );

    const affectedPlanIds = new Set<string>();
    for (const rev of reversals) {
      await tx.query(
        `INSERT INTO payment_allocations (
           organization_id, branch_id, payment_id, installment_item_id, amount_centavos, entry_kind, notes
         ) VALUES ($1, $2, $3, $4, $5, 'refund_reversal', $6)`,
        [orgId, p.branch_id, paymentId, rev.installmentItemId, rev.amountCentavos, input.reason],
      );
      const itRes = await tx.query<{ plan_id: string; due_date: string; amount_due_centavos: string; amount_paid_centavos: string }>(
        `SELECT plan_id, due_date::text, amount_due_centavos::text, amount_paid_centavos::text
           FROM installment_items WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
        [orgId, rev.installmentItemId],
      );
      const it = itRes.rows[0]!;
      affectedPlanIds.add(it.plan_id);
      const newPaid = Math.max(0, Number(it.amount_paid_centavos) + rev.amountCentavos);
      const newStatus = computeInstallmentStatus({
        amountDueCentavos: Number(it.amount_due_centavos),
        amountPaidCentavos: newPaid,
        dueDate: String(it.due_date).slice(0, 10),
        todayManilaIso: todayManila,
      });
      await tx.query(
        `UPDATE installment_items SET amount_paid_centavos = $3, status = $4, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [orgId, rev.installmentItemId, newPaid, newStatus],
      );
    }

    for (const pid of affectedPlanIds) {
      await tx.query(
        `UPDATE installment_plans SET status = 'active', updated_at = now()
          WHERE organization_id = $1 AND id = $2 AND status = 'settled'`,
        [orgId, pid],
      );
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: p.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'installment_payment.refunded',
      entityType: 'member_refund',
      entityId: insRf.rows[0]!.id,
      reason: input.reason,
      afterJson: { paymentId, amountCentavos: input.amountCentavos, reversals },
      requestId,
    });

    return { refundId: insRf.rows[0]!.id, replayed: false, reversals };
  });

  return c.json({ data: out }, out.replayed ? 200 : 201);
});

v5FinanceRoutes.get('/settlements', requireRoles('owner', 'branch_manager'), rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const rows = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query(
      `SELECT id, branch_id, provider, reference, gross_centavos::text, provider_fee_centavos::text,
              net_centavos::text, currency_code, status, settled_at, created_at
         FROM payment_settlements
        WHERE organization_id = $1
        ORDER BY created_at DESC LIMIT 100`,
      [orgId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      branchId: r.branch_id,
      provider: r.provider,
      reference: r.reference,
      grossCentavos: Number(r.gross_centavos),
      providerFeeCentavos: Number(r.provider_fee_centavos),
      netCentavos: Number(r.net_centavos),
      currencyCode: String(r.currency_code).trim(),
      status: r.status,
      settledAt: r.settled_at ? new Date(r.settled_at as Date).toISOString() : null,
      createdAt: new Date(r.created_at as Date).toISOString(),
    }));
  });
  return c.json({ data: rows }, 200);
});

v5FinanceRoutes.post('/reconcile', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = reconcileInputSchema.parse(await c.req.json());
  const db = c.get('db');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const localRes = await tx.query<{
      id: string;
      external_reference: string | null;
      amount_centavos: string;
      status: string;
    }>(
      `SELECT id, external_reference, amount_centavos::text, status
         FROM member_payments
        WHERE organization_id = $1 AND provider_name = $2`,
      [orgId, input.provider],
    );
    const exceptions = reconcilePaymentLists(
      localRes.rows.map((r) => ({
        id: r.id,
        externalReference: r.external_reference,
        amountCentavos: Number(r.amount_centavos),
        status: r.status,
      })),
      input.providerRecords,
    );
    for (const ex of exceptions) {
      await tx.query(
        `INSERT INTO reconciliation_exceptions (
           organization_id, provider, external_reference, local_payment_id,
           reason_code, expected_centavos, actual_centavos, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
        [orgId, input.provider, ex.externalReference, ex.localPaymentId, ex.reasonCode, ex.expectedCentavos, ex.actualCentavos],
      );
    }
    return { provider: input.provider, checkedLocal: localRes.rowCount ?? 0, checkedProvider: input.providerRecords.length, exceptions };
  });

  return c.json({ data: result }, 200);
});

/**
 * Verified provider webhook receiver (NO browser trust; HMAC signature + timestamp tolerance + idempotency).
 * Uses FixtureQrPhProvider behind WEBHOOK_SECRET_QRPH_FIXTURE env (no real money movement).
 */
paymentWebhookRoutes.post('/:provider', rateLimit('write', 120), async (c) => {
  const providerName = c.req.param('provider');
  if (providerName !== 'qrph_fixture') {
    throw new AppError(404, 'PROVIDER_NOT_ENABLED', 'Webhook provider is not enabled in this environment');
  }
  const secret = process.env.WEBHOOK_SECRET_QRPH_FIXTURE || '';
  if (!secret) {
    throw new AppError(503, 'WEBHOOK_SECRET_MISSING', 'Webhook secret is not configured');
  }
  const rawBody = await c.req.text();
  const provider = new FixtureQrPhProvider(secret);
  let verified;
  try {
    verified = await provider.verifyWebhook({
      rawBody,
      signatureHeader: c.req.header('x-webhook-signature'),
      timestampHeader: c.req.header('x-webhook-timestamp'),
    });
  } catch (err) {
    recordOpsFailure('payment_webhook_failures', 'WEBHOOK_INVALID');
    throw new AppError(401, 'WEBHOOK_INVALID', err instanceof Error ? err.message : 'Invalid webhook');
  }

  const db = c.get('db');
  if (!verified.organizationId || !/^[0-9a-fA-F-]{36}$/.test(verified.organizationId)) {
    throw new AppError(400, 'WEBHOOK_MISSING_ORG', 'Webhook event is missing a valid organizationId');
  }
  const orgId = verified.organizationId;
  const outcome = await db.withTenantTx({ orgId, userId: '' }, async (tx) => {
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO payment_webhook_events (
         organization_id, provider, event_id, event_type, payload_json, signature_valid, status
       ) VALUES ($1, $2, $3, $4, $5::jsonb, true, 'received')
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [orgId, providerName, verified.eventId, verified.eventType, JSON.stringify(verified.raw)],
    );
    if (!ins.rows[0]) {
      return { replayed: true, eventId: verified.eventId };
    }

    const payRes = await tx.query<{
      id: string;
      branch_id: string;
      member_membership_id: string | null;
      status: string;
      amount_centavos: string;
    }>(
      `SELECT id, branch_id, member_membership_id, status, amount_centavos::text FROM member_payments
        WHERE organization_id = $1 AND external_reference = $2 LIMIT 1 FOR UPDATE`,
      [orgId, verified.externalReference],
    );
    const pay = payRes.rows[0];
    if (pay && pay.status === 'pending' && verified.status === 'confirmed') {
      const net = Math.max(0, Number(pay.amount_centavos) - verified.providerFeeCentavos);
      const seqRes = await tx.query<{ seq: string }>(
        `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
          WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
        [orgId],
      );
      const receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;
      await tx.query(
        `UPDATE member_payments
            SET status = 'confirmed', paid_at = now(), receipt_number = $3,
                provider_name = $4, provider_fee_centavos = $5, net_settlement_centavos = $6
          WHERE organization_id = $1 AND id = $2`,
        [orgId, pay.id, receiptNumber, providerName, verified.providerFeeCentavos, net],
      );
      // Future GCash / QR Ph / Bank webhook confirmation automatically activates linked pending membership!
      if (pay.member_membership_id) {
        const activated = await tx.query<{ member_id: string }>(
          `UPDATE member_memberships
              SET lifecycle_state = 'active', status = 'active', updated_at = now()
            WHERE organization_id = $1 AND id = $2
              AND lifecycle_state IN ('pending_activation', 'renewal_pending')
            RETURNING member_id`,
          [orgId, pay.member_membership_id],
        );
        if (activated.rows[0]) {
          await tx.query(
            `INSERT INTO membership_lifecycle_events (
               organization_id, branch_id, member_id, member_membership_id,
               event_type, from_state, to_state, price_centavos, reason
             ) VALUES ($1, $2, $3, $4, 'activated', 'renewal_pending', 'active', $5, $6)`,
            [
              orgId,
              pay.branch_id,
              activated.rows[0].member_id,
              pay.member_membership_id,
              Number(pay.amount_centavos),
              `Activated by verified ${providerName} webhook (${receiptNumber})`,
            ],
          );
        }
      }
    }

    await tx.query(
      `UPDATE payment_webhook_events SET status = 'processed', processed_at = now() WHERE id = $1`,
      [ins.rows[0].id],
    );
    return { replayed: false, eventId: verified.eventId };
  });

  return c.json({ data: outcome }, 200);
});
