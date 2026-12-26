import {
  addCalendarDays,
  computeFinanceSummary,
  createAdjustmentSchema,
  createExpenseSchema,
  createPaymentSchema,
  createRefundSchema,
  financeQuerySchema,
  getLocalDateInTimezone,
  RECEIPT_DISCLAIMER,
  type CursorPage,
  type FinancePeriodReportDto,
  type FinanceSummaryDto,
  type MemberPaymentDto,
  type MemberRefundDto,
  type OperatingExpenseDto,
  type PaymentReceiptDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';

export const financeRoutes = new Hono<AppEnv>();

financeRoutes.use('*', requireAuth, rejectClientTenantOverride);

interface PaymentRow {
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
}

function mapPayment(r: PaymentRow): MemberPaymentDto {
  return {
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
    refundedCentavos: Number(r.refunded_centavos ?? '0'),
    currencyCode: r.currency_code.trim(),
    status: r.status,
    receiptNumber: r.receipt_number,
    notes: r.notes,
    paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

const PAYMENT_SELECT = `
  SELECT p.id, p.organization_id, p.branch_id, p.member_id,
         m.full_name AS member_name, m.gym_id AS member_gym_id,
         p.member_membership_id, p.purpose, p.payment_method, p.external_reference,
         p.amount_centavos,
         COALESCE((SELECT sum(rf.amount_centavos) FROM member_refunds rf
                    WHERE rf.organization_id = p.organization_id AND rf.original_payment_id = p.id), 0) AS refunded_centavos,
         p.currency_code, p.status, p.receipt_number, p.notes, p.paid_at, p.created_at
    FROM member_payments p
    LEFT JOIN members m ON m.organization_id = p.organization_id AND m.id = p.member_id
`;

export async function calculateFinanceSummary(
  tx: DbQueryClient,
  orgId: string,
  opts: {
    currencyCode: string;
    tz: string;
    branchId?: string;
    allowedBranchIds?: string[];
    fromDate?: string;
    toDate?: string;
  },
): Promise<FinanceSummaryDto> {
  const scopeBranch = (col: string, params: unknown[]): string => {
    if (opts.branchId) {
      params.push(opts.branchId);
      return ` AND ${col} = $${params.length}`;
    }
    if (opts.allowedBranchIds) {
      params.push(opts.allowedBranchIds);
      return ` AND ${col} = ANY($${params.length}::uuid[])`;
    }
    return '';
  };

  // Gross confirmed payments
  const payParams: unknown[] = [orgId];
  let paySql = `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
                  FROM member_payments WHERE organization_id = $1 AND status = 'confirmed'`;
  paySql += scopeBranch('branch_id', payParams);
  if (opts.fromDate) {
    payParams.push(opts.fromDate, opts.tz);
    paySql += ` AND (paid_at AT TIME ZONE $${payParams.length})::date >= $${payParams.length - 1}::date`;
  }
  if (opts.toDate) {
    payParams.push(opts.toDate, opts.tz);
    paySql += ` AND (paid_at AT TIME ZONE $${payParams.length})::date <= $${payParams.length - 1}::date`;
  }
  const payRes = await tx.query<{ total: string; cnt: string }>(paySql, payParams);

  // Refunds (attributed to original branch)
  const refParams: unknown[] = [orgId];
  let refSql = `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
                  FROM member_refunds WHERE organization_id = $1`;
  refSql += scopeBranch('branch_id', refParams);
  if (opts.fromDate) {
    refParams.push(opts.fromDate, opts.tz);
    refSql += ` AND (refunded_at AT TIME ZONE $${refParams.length})::date >= $${refParams.length - 1}::date`;
  }
  if (opts.toDate) {
    refParams.push(opts.toDate, opts.tz);
    refSql += ` AND (refunded_at AT TIME ZONE $${refParams.length})::date <= $${refParams.length - 1}::date`;
  }
  const refRes = await tx.query<{ total: string; cnt: string }>(refSql, refParams);

  // Operating expenses
  const expParams: unknown[] = [orgId];
  let expSql = `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
                  FROM operating_expenses WHERE organization_id = $1`;
  expSql += scopeBranch('branch_id', expParams);
  if (opts.fromDate) {
    expParams.push(opts.fromDate);
    expSql += ` AND expense_date >= $${expParams.length}::date`;
  }
  if (opts.toDate) {
    expParams.push(opts.toDate);
    expSql += ` AND expense_date <= $${expParams.length}::date`;
  }
  const expRes = await tx.query<{ total: string; cnt: string }>(expSql, expParams);

  // Financial adjustments
  const adjParams: unknown[] = [orgId];
  let adjSql = `SELECT COALESCE(sum(delta_centavos), 0)::text AS total
                  FROM financial_adjustments WHERE organization_id = $1`;
  adjSql += scopeBranch('branch_id', adjParams);
  if (opts.fromDate) {
    adjParams.push(opts.fromDate, opts.tz);
    adjSql += ` AND (effective_at AT TIME ZONE $${adjParams.length})::date >= $${adjParams.length - 1}::date`;
  }
  if (opts.toDate) {
    adjParams.push(opts.toDate, opts.tz);
    adjSql += ` AND (effective_at AT TIME ZONE $${adjParams.length})::date <= $${adjParams.length - 1}::date`;
  }
  const adjRes = await tx.query<{ total: string }>(adjSql, adjParams);

  return computeFinanceSummary({
    currencyCode: opts.currencyCode,
    grossRevenueCentavos: Number(payRes.rows[0]?.total ?? '0'),
    refundsCentavos: Number(refRes.rows[0]?.total ?? '0'),
    operatingExpensesCentavos: Number(expRes.rows[0]?.total ?? '0'),
    adjustmentsCentavos: Number(adjRes.rows[0]?.total ?? '0'),
    paymentCount: Number(payRes.rows[0]?.cnt ?? '0'),
    refundCount: Number(refRes.rows[0]?.cnt ?? '0'),
    expenseCount: Number(expRes.rows[0]?.cnt ?? '0'),
  });
}

export async function getTodayFinanceMetrics(
  tx: DbQueryClient,
  orgId: string,
  currencyCode: string,
  tz: string,
  branchId?: string,
  allowedBranchIds?: string[],
): Promise<{ summary: FinanceSummaryDto; hasFirstPayment: boolean }> {
  const todayIso = getLocalDateInTimezone(new Date(), tz);
  const summary = await calculateFinanceSummary(tx, orgId, {
    currencyCode,
    tz,
    branchId,
    allowedBranchIds,
    fromDate: todayIso,
    toDate: todayIso,
  });
  const anyPay = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM member_payments WHERE organization_id = $1 AND status = 'confirmed' LIMIT 1`,
    [orgId],
  );
  return { summary, hasFirstPayment: Number(anyPay.rows[0]?.cnt ?? '0') > 0 };
}

financeRoutes.get('/payments', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = financeQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const page = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `${PAYMENT_SELECT} WHERE p.organization_id = $1`;

    if (auth.role === 'staff') {
      params.push(auth.userId);
      sql += ` AND p.recorded_by_user_id = $${params.length}`;
    } else if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND p.branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND p.branch_id = ANY($${params.length}::uuid[])`;
    }

    if (query.status) {
      params.push(query.status);
      sql += ` AND p.status = $${params.length}`;
    }
    if (query.cursor) {
      params.push(query.cursor);
      sql += ` AND p.created_at < $${params.length}::timestamptz`;
    }
    params.push(query.limit + 1);
    sql += ` ORDER BY p.created_at DESC LIMIT $${params.length}`;

    const res = await tx.query<PaymentRow>(sql, params);
    const hasMore = res.rows.length > query.limit;
    const data = res.rows.slice(0, query.limit).map(mapPayment);
    const out: CursorPage<MemberPaymentDto> = {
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

financeRoutes.post('/payments', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_record_payment) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_record_payment capability');
  }
  const input = createPaymentSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const idempotencyKey =
    c.req.header('idempotency-key') ?? input.idempotencyKey ?? `pay_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const replay = await tx.query<PaymentRow>(
      `${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (replay.rows[0]) {
      return { dto: mapPayment(replay.rows[0]), replayed: true };
    }

    let receiptNumber: string | null = null;
    let status: 'pending' | 'confirmed' = 'pending';
    let confirmedBy: string | null = null;
    let paidAt: Date | null = null;

    if (input.confirmNow) {
      const seqRes = await tx.query<{ seq: string }>(
        `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
          WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
        [orgId],
      );
      receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;
      status = 'confirmed';
      confirmedBy = auth.userId;
      paidAt = new Date();
    }

    const insRes = await tx.query<{ id: string }>(
      `INSERT INTO member_payments (
         organization_id, branch_id, member_id, member_membership_id, purpose,
         payment_method, external_reference, amount_centavos, currency_code,
         status, receipt_number, idempotency_key, notes,
         recorded_by_user_id, confirmed_by_user_id, paid_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        input.memberId ?? null,
        input.memberMembershipId ?? null,
        input.purpose,
        input.paymentMethod,
        input.externalReference ?? null,
        input.amountCentavos,
        input.currencyCode,
        status,
        receiptNumber,
        idempotencyKey,
        input.notes ?? null,
        auth.userId,
        confirmedBy,
        paidAt,
      ],
    );
    const id = insRes.rows[0]!.id;

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: status === 'confirmed' ? 'payment.confirmed' : 'payment.recorded_pending',
      entityType: 'member_payment',
      entityId: id,
      afterJson: { purpose: input.purpose, method: input.paymentMethod, amountCentavos: input.amountCentavos, receiptNumber },
      requestId,
    });

    const full = await tx.query<PaymentRow>(`${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.id = $2`, [orgId, id]);
    return { dto: mapPayment(full.rows[0]!), replayed: false };
  });

  if (result.replayed) c.header('Idempotent-Replay', 'true');
  return c.json({ data: result.dto }, result.replayed ? 200 : 201);
});

financeRoutes.post('/payments/:id/confirm', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_record_payment) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_record_payment capability');
  }
  const paymentId = c.req.param('id');
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const pRes = await tx.query<{
      id: string;
      branch_id: string;
      member_id: string | null;
      member_membership_id: string | null;
      status: string;
      amount_centavos: string;
    }>(
      'SELECT id, branch_id, member_id, member_membership_id, status, amount_centavos FROM member_payments WHERE organization_id = $1 AND id = $2 FOR UPDATE',
      [orgId, paymentId],
    );
    const p = pRes.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    assertBranchScope(auth, p.branch_id);

    if (p.status === 'confirmed') {
      const full = await tx.query<PaymentRow>(`${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.id = $2`, [orgId, paymentId]);
      return mapPayment(full.rows[0]!);
    }
    if (p.status !== 'pending') {
      throw new AppError(409, 'INVALID_PAYMENT_STATUS', `Cannot confirm a ${p.status} payment`);
    }

    const seqRes = await tx.query<{ seq: string }>(
      `UPDATE organizations SET receipt_next_seq = receipt_next_seq + 1, updated_at = now()
        WHERE id = $1 RETURNING (receipt_next_seq - 1)::text AS seq`,
      [orgId],
    );
    const receiptNumber = `PR-${String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0')}`;

    await tx.query(
      `UPDATE member_payments
          SET status = 'confirmed', receipt_number = $3, confirmed_by_user_id = $4, paid_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, paymentId, receiptNumber, auth.userId],
    );

    // Interconnect: confirming a linked payment automatically activates its pending membership/renewal!
    if (p.member_membership_id) {
      const activated = await tx.query<{ id: string; member_id: string; lifecycle_state: string }>(
        `UPDATE member_memberships
            SET lifecycle_state = 'active', status = 'active', updated_at = now()
          WHERE organization_id = $1 AND id = $2
            AND lifecycle_state IN ('pending_activation', 'renewal_pending')
          RETURNING id, member_id, lifecycle_state`,
        [orgId, p.member_membership_id],
      );
      if (activated.rows[0]) {
        await tx.query(
          `INSERT INTO membership_lifecycle_events (
             organization_id, branch_id, member_id, member_membership_id,
             event_type, from_state, to_state, price_centavos, reason, actor_user_id
           ) VALUES ($1, $2, $3, $4, 'activated', 'renewal_pending', 'active', $5, $6, $7)`,
          [
            orgId,
            p.branch_id,
            activated.rows[0].member_id,
            p.member_membership_id,
            Number(p.amount_centavos),
            `Activated on payment confirmation (${receiptNumber})`,
            auth.userId,
          ],
        );
      }
    }

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: p.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'payment.confirmed',
      entityType: 'member_payment',
      entityId: paymentId,
      afterJson: { receiptNumber, amountCentavos: Number(p.amount_centavos) },
      requestId,
    });

    const full = await tx.query<PaymentRow>(`${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.id = $2`, [orgId, paymentId]);
    return mapPayment(full.rows[0]!);
  });

  return c.json({ data: updated }, 200);
});

// Printable Payment Record — NEVER labeled "Official Receipt" (ASM-15, T1)
financeRoutes.get('/payments/:id/receipt', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const paymentId = c.req.param('id');
  const db = c.get('db');

  const receipt = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{
      branch_id: string;
      status: string;
      receipt_number: string | null;
      purpose: PaymentReceiptDto['purpose'];
      payment_method: PaymentReceiptDto['paymentMethod'];
      external_reference: string | null;
      amount_centavos: string;
      currency_code: string;
      paid_at: Date | null;
      notes: string | null;
      org_name: string;
      org_address: string | null;
      branch_name: string;
      member_name: string | null;
      member_gym_id: string | null;
    }>(
      `SELECT p.branch_id, p.status, p.receipt_number, p.purpose, p.payment_method,
              p.external_reference, p.amount_centavos, p.currency_code, p.paid_at, p.notes,
              o.name AS org_name, o.address_text AS org_address,
              b.name AS branch_name, m.full_name AS member_name, m.gym_id AS member_gym_id
         FROM member_payments p
         JOIN organizations o ON o.id = p.organization_id
         JOIN branches b ON b.organization_id = p.organization_id AND b.id = p.branch_id
         LEFT JOIN members m ON m.organization_id = p.organization_id AND m.id = p.member_id
        WHERE p.organization_id = $1 AND p.id = $2 LIMIT 1`,
      [orgId, paymentId],
    );
    const r = res.rows[0];
    if (!r) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    assertBranchScope(auth, r.branch_id);
    if (r.status !== 'confirmed' || !r.receipt_number || !r.paid_at) {
      throw new AppError(422, 'PAYMENT_NOT_CONFIRMED', 'Only confirmed payments have a Payment Record');
    }

    const dto: PaymentReceiptDto = {
      disclaimer: RECEIPT_DISCLAIMER,
      receiptNumber: r.receipt_number,
      organizationName: r.org_name,
      organizationAddress: r.org_address,
      branchName: r.branch_name,
      memberName: r.member_name,
      memberGymId: r.member_gym_id,
      purpose: r.purpose,
      paymentMethod: r.payment_method,
      externalReference: r.external_reference,
      amountCentavos: Number(r.amount_centavos),
      currencyCode: r.currency_code.trim(),
      paidAt: new Date(r.paid_at).toISOString(),
      notes: r.notes,
    };
    return dto;
  });

  return c.json({ data: receipt }, 200);
});

// Refunds ALWAYS retain the original payment's branch_id (R8, R24)
financeRoutes.post('/payments/:id/refunds', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'branch_manager' && !auth.capabilities.can_refund) {
    throw new AppError(403, 'FORBIDDEN', 'Branch Manager requires explicit can_refund permission');
  }
  const paymentId = c.req.param('id');
  const input = createRefundSchema.parse(await c.req.json());
  const idempotencyKey =
    c.req.header('idempotency-key') ?? input.idempotencyKey ?? `ref_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const replay = await tx.query<{
      id: string;
      branch_id: string;
      original_payment_id: string;
      amount_centavos: string;
      currency_code: string;
      reason: string;
      approved_by_user_id: string;
      refunded_at: Date;
    }>(
      `SELECT id, branch_id, original_payment_id, amount_centavos, currency_code, reason, approved_by_user_id, refunded_at
         FROM member_refunds WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (replay.rows[0]) {
      const r = replay.rows[0];
      return {
        dto: {
          id: r.id,
          organizationId: orgId,
          branchId: r.branch_id,
          originalPaymentId: r.original_payment_id,
          amountCentavos: Number(r.amount_centavos),
          currencyCode: r.currency_code.trim(),
          reason: r.reason,
          approvedByUserId: r.approved_by_user_id,
          refundedAt: new Date(r.refunded_at).toISOString(),
        } satisfies MemberRefundDto,
        replayed: true,
      };
    }

    const pRes = await tx.query<{
      branch_id: string;
      status: string;
      amount_centavos: string;
      currency_code: string;
    }>(
      'SELECT branch_id, status, amount_centavos, currency_code FROM member_payments WHERE organization_id = $1 AND id = $2 FOR UPDATE',
      [orgId, paymentId],
    );
    const p = pRes.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Original payment not found');
    assertBranchScope(auth, p.branch_id);
    if (p.status !== 'confirmed') {
      throw new AppError(422, 'PAYMENT_NOT_CONFIRMED', 'Can only refund a confirmed payment');
    }

    const sumRes = await tx.query<{ total: string }>(
      `SELECT COALESCE(sum(amount_centavos), 0)::text AS total FROM member_refunds
        WHERE organization_id = $1 AND original_payment_id = $2`,
      [orgId, paymentId],
    );
    const alreadyRefunded = Number(sumRes.rows[0]?.total ?? '0');
    const maxAllowed = Number(p.amount_centavos) - alreadyRefunded;
    if (input.amountCentavos > maxAllowed) {
      throw new AppError(
        422,
        'REFUND_EXCEEDS_PAYMENT',
        `Refund exceeds remaining refundable balance (${maxAllowed} centavos)`,
      );
    }

    const ins = await tx.query<{ id: string; refunded_at: Date }>(
      `INSERT INTO member_refunds (
         organization_id, branch_id, original_payment_id, amount_centavos,
         currency_code, reason, idempotency_key, approved_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, refunded_at`,
      [orgId, p.branch_id, paymentId, input.amountCentavos, p.currency_code, input.reason, idempotencyKey, auth.userId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: p.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'refund.created',
      entityType: 'member_refund',
      entityId: ins.rows[0]!.id,
      reason: input.reason,
      afterJson: { originalPaymentId: paymentId, amountCentavos: input.amountCentavos },
      requestId,
    });

    return {
      dto: {
        id: ins.rows[0]!.id,
        organizationId: orgId,
        branchId: p.branch_id,
        originalPaymentId: paymentId,
        amountCentavos: input.amountCentavos,
        currencyCode: p.currency_code.trim(),
        reason: input.reason,
        approvedByUserId: auth.userId,
        refundedAt: new Date(ins.rows[0]!.refunded_at).toISOString(),
      } satisfies MemberRefundDto,
      replayed: false,
    };
  });

  if (result.replayed) c.header('Idempotent-Replay', 'true');
  return c.json({ data: result.dto }, result.replayed ? 200 : 201);
});

financeRoutes.get('/expenses', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = financeQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `SELECT id, organization_id, branch_id, category, description, amount_centavos,
                      currency_code, expense_date::text, created_at
                 FROM operating_expenses WHERE organization_id = $1`;
    if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND branch_id = ANY($${params.length}::uuid[])`;
    }
    params.push(query.limit);
    sql += ` ORDER BY expense_date DESC, created_at DESC LIMIT $${params.length}`;

    const res = await tx.query<{
      id: string;
      organization_id: string;
      branch_id: string;
      category: string;
      description: string;
      amount_centavos: string;
      currency_code: string;
      expense_date: string;
      created_at: Date;
    }>(sql, params);
    return res.rows.map(
      (r): OperatingExpenseDto => ({
        id: r.id,
        organizationId: r.organization_id,
        branchId: r.branch_id,
        category: r.category,
        description: r.description,
        amountCentavos: Number(r.amount_centavos),
        currencyCode: r.currency_code.trim(),
        expenseDate: r.expense_date,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    );
  });

  return c.json({ data }, 200);
});

financeRoutes.post('/expenses', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createExpenseSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');
  const requestId = c.get('requestId');

  const dto = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{ id: string; created_at: Date }>(
      `INSERT INTO operating_expenses (
         organization_id, branch_id, category, description, amount_centavos,
         currency_code, expense_date, recorded_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8)
       RETURNING id, created_at`,
      [orgId, input.branchId, input.category, input.description, input.amountCentavos, input.currencyCode, input.expenseDate, auth.userId],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'expense.recorded',
      entityType: 'operating_expense',
      entityId: res.rows[0]!.id,
      afterJson: { category: input.category, amountCentavos: input.amountCentavos, expenseDate: input.expenseDate },
      requestId,
    });
    return {
      id: res.rows[0]!.id,
      organizationId: orgId,
      branchId: input.branchId,
      category: input.category,
      description: input.description,
      amountCentavos: input.amountCentavos,
      currencyCode: input.currencyCode,
      expenseDate: input.expenseDate,
      createdAt: new Date(res.rows[0]!.created_at).toISOString(),
    } satisfies OperatingExpenseDto;
  });

  return c.json({ data: dto }, 201);
});

financeRoutes.post('/adjustments', requireRoles('owner'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = createAdjustmentSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const id = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{ id: string }>(
      `INSERT INTO financial_adjustments (
         organization_id, branch_id, related_entity_type, related_entity_id,
         delta_centavos, currency_code, reason, approved_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        input.relatedEntityType,
        input.relatedEntityId ?? null,
        input.deltaCentavos,
        auth.currencyCode ?? 'PHP',
        input.reason,
        auth.userId,
      ],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: input.branchId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'adjustment.created',
      entityType: 'financial_adjustment',
      entityId: res.rows[0]!.id,
      reason: input.reason,
      afterJson: { deltaCentavos: input.deltaCentavos },
      requestId,
    });
    return res.rows[0]!.id;
  });

  return c.json({ data: { id } }, 201);
});

financeRoutes.get('/summary', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = financeQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const summary = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    return calculateFinanceSummary(tx, orgId, {
      currencyCode: auth.currencyCode ?? 'PHP',
      tz: auth.defaultTimezone ?? 'Asia/Manila',
      branchId: query.branchId,
      allowedBranchIds: auth.allBranches ? undefined : auth.allowedBranchIds,
      fromDate: query.fromDate,
      toDate: query.toDate,
    });
  });

  return c.json({ data: summary }, 200);
});

/**
 * Period & Branch Financial Report with Outstanding Pending Balances.
 */
financeRoutes.get('/reports', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const periodRaw = c.req.query('period') ?? 'monthly';
  const period: 'daily' | 'monthly' | 'yearly' =
    periodRaw === 'daily' || periodRaw === 'yearly' ? periodRaw : 'monthly';
  const branchId = c.req.query('branchId');
  if (branchId) assertBranchScope(auth, branchId);

  const tz = auth.defaultTimezone ?? 'Asia/Manila';
  const currencyCode = auth.currencyCode ?? 'PHP';
  const toDate = getLocalDateInTimezone(new Date(), tz);
  const fromDate =
    period === 'daily'
      ? toDate
      : period === 'yearly'
        ? addCalendarDays(toDate, -364)
        : addCalendarDays(toDate, -29);
  const db = c.get('db');

  const report = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const summary = await calculateFinanceSummary(tx, orgId, {
      currencyCode,
      tz,
      branchId: branchId || undefined,
      allowedBranchIds: auth.allBranches ? undefined : auth.allowedBranchIds,
      fromDate,
      toDate,
    });

    const pParams: unknown[] = [orgId];
    let pBrSql = '';
    if (branchId) {
      pParams.push(branchId);
      pBrSql = ` AND branch_id = $${pParams.length}`;
    } else if (!auth.allBranches) {
      pParams.push(auth.allowedBranchIds);
      pBrSql = ` AND branch_id = ANY($${pParams.length}::uuid[])`;
    }
    const pendingRes = await tx.query<{ total: string; cnt: string }>(
      `SELECT COALESCE(sum(amount_centavos), 0)::text AS total, count(*)::text AS cnt
         FROM member_payments
        WHERE organization_id = $1 AND status = 'pending'${pBrSql}`,
      pParams,
    );

    const brListRes = await tx.query<{ id: string; name: string }>(
      branchId
        ? `SELECT id, name FROM branches WHERE organization_id = $1 AND id = $2`
        : !auth.allBranches
          ? `SELECT id, name FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY is_main DESC, name ASC`
          : `SELECT id, name FROM branches WHERE organization_id = $1 AND status = 'active' ORDER BY is_main DESC, name ASC`,
      branchId ? [orgId, branchId] : !auth.allBranches ? [orgId, auth.allowedBranchIds] : [orgId],
    );

    const byBranch = [];
    for (const br of brListRes.rows) {
      const bf = await calculateFinanceSummary(tx, orgId, {
        currencyCode,
        tz,
        branchId: br.id,
        fromDate,
        toDate,
      });
      byBranch.push({
        branchId: br.id,
        branchName: br.name,
        grossRevenueCentavos: bf.grossRevenueCentavos,
        refundsCentavos: bf.refundsCentavos,
        netRevenueCentavos: bf.netRevenueCentavos,
        operatingExpensesCentavos: bf.operatingExpensesCentavos,
        operatingProfitCentavos: bf.operatingProfitCentavos,
      });
    }

    const dto: FinancePeriodReportDto = {
      period,
      fromDate,
      toDate,
      currencyCode,
      summary,
      outstandingPendingCentavos: Number(pendingRes.rows[0]?.total ?? '0'),
      outstandingPendingCount: Number(pendingRes.rows[0]?.cnt ?? '0'),
      byBranch,
    };
    return dto;
  });

  return c.json({ data: report }, 200);
});

/**
 * Payment records are immutable financial history (Stage A data governance).
 * Corrections MUST use refunds or financial adjustments — never DELETE.
 */
financeRoutes.delete('/payments/:id', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('write', 30), async () => {
  throw new AppError(
    403,
    'PAYMENT_DELETE_FORBIDDEN',
    'Payment records cannot be deleted. Issue a refund or void the payment with a reason to preserve the audit trail.',
  );
});

/**
 * Void a payment record while preserving the original row & audit trail (v4.1).
 */
financeRoutes.post('/payments/:id/void', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const paymentId = c.req.param('id');
  const body = (await c.req.json()) as { reason?: unknown };
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 5 || reason.length > 400) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Void reason must be between 5 and 400 characters.');
  }
  const db = c.get('db');
  const requestId = c.get('requestId');

  const dto = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const pRes = await tx.query<{ id: string; branch_id: string; status: string; amount_centavos: string }>(
      `SELECT id, branch_id, status, amount_centavos FROM member_payments WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, paymentId],
    );
    const p = pRes.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Payment not found');
    assertBranchScope(auth, p.branch_id);
    if (p.status === 'voided') {
      const full = await tx.query<PaymentRow>(`${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.id = $2`, [orgId, paymentId]);
      return mapPayment(full.rows[0]!);
    }

    await tx.query(
      `UPDATE member_payments
          SET status = 'voided',
              void_reason = $3,
              voided_at = now(),
              voided_by_user_id = $4
        WHERE organization_id = $1 AND id = $2`,
      [orgId, paymentId, reason, auth.userId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: p.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'payment.voided',
      entityType: 'member_payment',
      entityId: paymentId,
      reason,
      beforeJson: { status: p.status, amountCentavos: Number(p.amount_centavos) },
      afterJson: { status: 'voided', voidReason: reason },
      requestId,
    });

    const full = await tx.query<PaymentRow>(`${PAYMENT_SELECT} WHERE p.organization_id = $1 AND p.id = $2`, [orgId, paymentId]);
    return mapPayment(full.rows[0]!);
  });

  return c.json({ data: dto }, 200);
});
