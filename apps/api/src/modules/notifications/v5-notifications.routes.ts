import { getLocalDateInTimezone } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import type { DbQueryClient } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import { recordOpsFailure } from '../../lib/ops-counters.js';
import { constantTimeEqualHex } from '../../lib/tokens.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { isWithinQuietHoursManila } from '../../providers/sms.js';
import {
  debitSmsCreditsAtomic,
  getOrgSubscriptionAndEntitlements,
  getSmsCreditBalance,
  refundSmsCreditsAtomic,
} from '../subscriptions/index.js';

export const v5NotificationRoutes = new Hono<AppEnv>();
export const smsWebhookRoutes = new Hono<AppEnv>();

const enqueueNotificationSchema = z.object({
  memberId: z.string().uuid(),
  eventType: z.enum(['payment_due', 'payment_overdue', 'membership_expiring', 'payment_received', 'inactive_member']),
  channel: z.enum(['sms', 'in_app', 'email']).default('sms'),
  customNote: z.string().max(120).optional(),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ignoreQuietHoursForTest: z.boolean().optional(),
});

function buildSafeNotificationBody(eventType: string, firstName: string, orgName: string): string {
  switch (eventType) {
    case 'payment_due':
      return `Hi ${firstName}, friendly reminder from ${orgName}: your upcoming payment is due soon.`;
    case 'payment_overdue':
      return `Hi ${firstName}, please check with ${orgName} front desk regarding an overdue balance.`;
    case 'membership_expiring':
      return `Hi ${firstName}, your ${orgName} membership is expiring soon. Visit us to renew.`;
    case 'payment_received':
      return `Hi ${firstName}, thank you! ${orgName} has recorded your recent payment.`;
    default:
      return `Hi ${firstName}, we miss you at ${orgName}! Drop by soon for your next workout.`;
  }
}

export async function enqueueMemberNotificationInTx(
  tx: DbQueryClient,
  args: {
    orgId: string;
    memberId: string;
    eventType: 'payment_due' | 'payment_overdue' | 'membership_expiring' | 'payment_received' | 'inactive_member';
    channel: 'sms' | 'in_app' | 'email';
    eventDate?: string;
    actorUserId: string;
    sms: AppEnv['Variables']['sms'];
    now?: Date;
    skipQuietHours?: boolean;
  },
): Promise<{
  id: string;
  status: string;
  replayed: boolean;
  isSimulated: boolean;
  suppressedReason: string | null;
}> {
  const now = args.now ?? new Date();
  const eventDate = args.eventDate ?? getLocalDateInTimezone(now, 'Asia/Manila');

  const orgRes = await tx.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1 LIMIT 1', [args.orgId]);
  const orgName = orgRes.rows[0]?.name ?? 'GYMPULSE';

  const mRes = await tx.query<{
    id: string;
    home_branch_id: string;
    full_name: string;
    phone_e164: string | null;
    sms_consent: boolean;
    sms_opted_out_at: Date | null;
  }>(
    `SELECT id, home_branch_id, full_name, phone_e164, sms_consent, sms_opted_out_at
       FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
    [args.orgId, args.memberId],
  );
  const member = mRes.rows[0];
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');

  // Idempotency check per (org, member, event, Manila day)
  const dupRes = await tx.query<{ id: string; status: string; is_simulated: boolean; suppressed_reason: string | null }>(
    `SELECT id, status, is_simulated, suppressed_reason
       FROM notification_queue
      WHERE organization_id = $1 AND member_id = $2 AND event_type = $3 AND event_date = $4::date
      LIMIT 1`,
    [args.orgId, args.memberId, args.eventType, eventDate],
  );
  if (dupRes.rows[0]) {
    return {
      id: dupRes.rows[0].id,
      status: dupRes.rows[0].status,
      replayed: true,
      isSimulated: dupRes.rows[0].is_simulated,
      suppressedReason: dupRes.rows[0].suppressed_reason,
    };
  }

  const firstName = member.full_name.trim().split(/\s+/)[0] || 'Member';
  const body = buildSafeNotificationBody(args.eventType, firstName, orgName);

  // Quiet hours config (ASSUMED default 21:00–07:00 Asia/Manila)
  const setRes = await tx.query<{ quiet_hours_start: number; quiet_hours_end: number }>(
    `SELECT quiet_hours_start, quiet_hours_end FROM organization_retention_settings WHERE organization_id = $1 LIMIT 1`,
    [args.orgId],
  );
  const qStart = setRes.rows[0]?.quiet_hours_start ?? 21;
  const qEnd = setRes.rows[0]?.quiet_hours_end ?? 7;

  let status: 'queued' | 'queued_quiet_hours' | 'sent' | 'failed' | 'suppressed' | 'insufficient_credits' = 'queued';
  let suppressedReason: string | null = null;
  let providerMsgId: string | null = null;
  let errorCode: string | null = null;
  let sentAt: Date | null = null;
  const isSimulated = args.sms.isSimulated;

  if (args.channel === 'sms') {
    if (member.sms_opted_out_at !== null) {
      status = 'suppressed';
      suppressedReason = 'opted_out';
    } else if (!member.sms_consent) {
      status = 'suppressed';
      suppressedReason = 'no_consent';
    } else if (!member.phone_e164) {
      status = 'suppressed';
      suppressedReason = 'no_phone';
    } else if (!args.skipQuietHours && isWithinQuietHoursManila(now, qStart, qEnd)) {
      status = 'queued_quiet_hours';
      suppressedReason = 'quiet_hours_manila';
    } else {
      await getOrgSubscriptionAndEntitlements(tx, args.orgId, false);
      const idemKey = `nq:${args.memberId}:${args.eventType}:${eventDate}`;
      const debit = await debitSmsCreditsAtomic(tx, {
        orgId: args.orgId,
        credits: 1,
        sourceRef: args.eventType,
        idempotencyKey: idemKey,
        actorUserId: args.actorUserId,
        notes: `Notification queue (${args.eventType})`,
      });
      if (!debit.ok) {
        status = 'insufficient_credits';
        suppressedReason = 'insufficient_sms_credits';
      } else {
        let sendRes;
        try {
          sendRes = await args.sms.send({
            organizationId: args.orgId,
            toE164: member.phone_e164,
            body,
            idempotencyKey: idemKey,
          });
        } catch {
          sendRes = { providerMsgId: '', status: 'failed' as const, isSimulated, errorCode: 'PROVIDER_EXCEPTION' };
        }
        providerMsgId = sendRes.providerMsgId || null;
        if (sendRes.status === 'sent') {
          status = 'sent';
          sentAt = now;
        } else {
          status = 'failed';
          errorCode = sendRes.errorCode ?? 'SEND_FAILED';
          recordOpsFailure('sms_send_failures', errorCode);
          recordOpsFailure('notification_queue_failures', errorCode);
          if (!debit.alreadyDebited) {
            await refundSmsCreditsAtomic(tx, {
              orgId: args.orgId,
              credits: 1,
              sourceRef: args.eventType,
              idempotencyKey: `nq_refund:${idemKey}`,
              actorUserId: args.actorUserId,
              notes: `Auto-refund for failed notification (${errorCode})`,
            });
          }
        }
      }
    }
  } else {
    // in_app or email (interface-only, zero external send)
    status = 'queued';
  }

  const ins = await tx.query<{ id: string }>(
    `INSERT INTO notification_queue (
       organization_id, branch_id, member_id, event_type, event_date, channel,
       status, body_preview, provider_name, provider_msg_id, is_simulated,
       suppressed_reason, error_code, created_by_user_id, sent_at
     ) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      args.orgId,
      member.home_branch_id,
      args.memberId,
      args.eventType,
      eventDate,
      args.channel,
      status,
      body,
      args.channel === 'sms' ? args.sms.name : args.channel,
      providerMsgId,
      isSimulated,
      suppressedReason,
      errorCode,
      args.actorUserId,
      sentAt,
    ],
  );

  return { id: ins.rows[0]!.id, status, replayed: false, isSimulated, suppressedReason };
}

v5NotificationRoutes.use('*', requireAuth, rejectClientTenantOverride);

v5NotificationRoutes.get('/queue', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const branchId = c.req.query('branchId');
  if (branchId) assertBranchScope(auth, branchId);

  const rows = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `
      SELECT nq.id, nq.branch_id, nq.member_id, m.full_name AS member_name,
             nq.event_type, nq.event_date::text, nq.channel, nq.status,
             nq.body_preview, nq.provider_name, nq.is_simulated,
             nq.suppressed_reason, nq.error_code, nq.sent_at, nq.created_at
        FROM notification_queue nq
        JOIN members m ON m.organization_id = nq.organization_id AND m.id = nq.member_id
       WHERE nq.organization_id = $1`;
    if (branchId) {
      params.push(branchId);
      sql += ` AND nq.branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND nq.branch_id = ANY($${params.length}::uuid[])`;
    }
    sql += ` ORDER BY nq.created_at DESC LIMIT 100`;
    const res = await tx.query(sql, params);
    return res.rows.map((r) => ({
      id: r.id,
      branchId: r.branch_id,
      memberId: r.member_id,
      memberName: r.member_name,
      eventType: r.event_type,
      eventDate: String(r.event_date).slice(0, 10),
      channel: r.channel,
      status: r.status,
      bodyPreview: r.body_preview,
      providerName: r.provider_name,
      isSimulated: Boolean(r.is_simulated),
      suppressedReason: r.suppressed_reason,
      errorCode: r.error_code,
      sentAt: r.sent_at ? new Date(r.sent_at as Date).toISOString() : null,
      createdAt: new Date(r.created_at as Date).toISOString(),
    }));
  });

  return c.json({ data: rows }, 200);
});

v5NotificationRoutes.post('/queue/enqueue', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = enqueueNotificationSchema.parse(await c.req.json());
  const db = c.get('db');
  const sms = c.get('sms');

  const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const mRes = await tx.query<{ home_branch_id: string }>(
      `SELECT home_branch_id FROM members WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
      [orgId, input.memberId],
    );
    if (!mRes.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    assertBranchScope(auth, mRes.rows[0].home_branch_id);

    return enqueueMemberNotificationInTx(tx, {
      orgId,
      memberId: input.memberId,
      eventType: input.eventType,
      channel: input.channel,
      eventDate: input.eventDate,
      actorUserId: auth.userId,
      sms,
      skipQuietHours: input.ignoreQuietHoursForTest === true && c.get('config').appEnv === 'test',
    });
  });

  return c.json({ data: result }, result.replayed ? 200 : 201);
});

/**
 * Phase 3.4: Owner SMS Spend & Quota Usage View (warnings at 80/90/100%, NEVER blocks ops).
 */
v5NotificationRoutes.get('/sms/usage', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const sms = c.get('sms');
  const periodKey = getLocalDateInTimezone(new Date(), 'Asia/Manila').slice(0, 7);

  const summary = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await getOrgSubscriptionAndEntitlements(tx, orgId, false);
    const aggRes = await tx.query<{ granted: string; purchased: string; debited: string; refunded: string }>(
      `SELECT
         COALESCE(sum(CASE WHEN entry_type = 'monthly_grant' AND period_key = $2 THEN credits_delta ELSE 0 END), 0)::text AS granted,
         COALESCE(sum(CASE WHEN entry_type = 'pack_purchase' THEN credits_delta ELSE 0 END), 0)::text AS purchased,
         COALESCE(sum(CASE WHEN entry_type = 'debit' AND period_key = $2 THEN -credits_delta ELSE 0 END), 0)::text AS debited,
         COALESCE(sum(CASE WHEN entry_type = 'adjustment' AND period_key = $2 AND credits_delta > 0 THEN credits_delta ELSE 0 END), 0)::text AS refunded
       FROM sms_credit_ledger
      WHERE organization_id = $1`,
      [orgId, periodKey],
    );
    const balance = await getSmsCreditBalance(tx, orgId);
    const monthlyCredits = Number(aggRes.rows[0]?.granted ?? '0');
    const packCredits = Number(aggRes.rows[0]?.purchased ?? '0');
    const used = Math.max(0, Number(aggRes.rows[0]?.debited ?? '0') - Number(aggRes.rows[0]?.refunded ?? '0'));
    const denom = Math.max(1, monthlyCredits + packCredits);
    const percentUsed = Math.min(100, Math.round((used / denom) * 100));
    const warningLevel: 'none' | '80' | '90' | '100' =
      percentUsed >= 100 || balance === 0 ? '100' : percentUsed >= 90 ? '90' : percentUsed >= 80 ? '80' : 'none';

    const histRes = await tx.query<{
      id: string;
      entry_type: string;
      credits_delta: number;
      source_ref: string | null;
      notes: string | null;
      created_at: Date;
    }>(
      `SELECT id, entry_type, credits_delta, source_ref, notes, created_at
         FROM sms_credit_ledger
        WHERE organization_id = $1
        ORDER BY created_at DESC LIMIT 50`,
      [orgId],
    );

    return {
      periodKey,
      provider: sms.name,
      isSimulated: sms.isSimulated,
      monthlyCredits,
      purchasedPackCredits: packCredits,
      usedCredits: used,
      remainingCredits: balance,
      percentUsed,
      warningLevel,
      history: histRes.rows.map((r) => ({
        id: r.id,
        entryType: r.entry_type,
        creditsDelta: r.credits_delta,
        sourceRef: r.source_ref,
        notes: r.notes,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });

  return c.json({ data: summary }, 200);
});

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Semaphore delivery webhook endpoint (signature-verified BEFORE trusting payload orgId,
 * idempotent per (provider, providerMsgId, deliveryStatus), simulated unless SMS_DRIVER=semaphore).
 */
smsWebhookRoutes.post('/semaphore', rateLimit('write', 120), async (c) => {
  const secret = process.env.SEMAPHORE_WEBHOOK_SECRET || '';
  if (!secret) {
    throw new AppError(503, 'WEBHOOK_SECRET_MISSING', 'Semaphore webhook secret is not configured');
  }
  const rawBody = await c.req.text();
  const sigHeader = c.req.header('x-semaphore-signature');
  const tsHeader = c.req.header('x-semaphore-timestamp');
  if (!sigHeader || !tsHeader) {
    throw new AppError(401, 'WEBHOOK_INVALID', 'Missing Semaphore signature or timestamp header');
  }
  const tsSec = Number(tsHeader);
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 300) {
    throw new AppError(401, 'WEBHOOK_INVALID', 'Webhook timestamp outside allowed tolerance window');
  }
  const expected = await hmacSha256Hex(secret, `${tsSec}.${rawBody}`);
  const supplied = sigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  if (!constantTimeEqualHex(expected, supplied)) {
    recordOpsFailure('sms_webhook_failures', 'WEBHOOK_INVALID');
    throw new AppError(401, 'WEBHOOK_INVALID', 'Invalid Semaphore webhook signature');
  }

  const parsed = z
    .object({
      organizationId: z.string().uuid(),
      providerMsgId: z.string().min(1).max(160),
      status: z.enum(['queued', 'sent', 'delivered', 'failed']),
    })
    .parse(JSON.parse(rawBody));

  const isSimulated = process.env.SMS_DRIVER !== 'semaphore';
  const db = c.get('db');
  const out = await db.withTenantTx({ orgId: parsed.organizationId, userId: '' }, async (tx) => {
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO sms_delivery_events (
         organization_id, provider, provider_msg_id, delivery_status, is_simulated, payload_json
       ) VALUES ($1, 'semaphore', $2, $3, $4, $5::jsonb)
       ON CONFLICT (provider, provider_msg_id, delivery_status) DO NOTHING
       RETURNING id`,
      [parsed.organizationId, parsed.providerMsgId, parsed.status, isSimulated, rawBody],
    );
    if (!ins.rows[0]) return { replayed: true, isSimulated };

    const mappedStatus = parsed.status === 'delivered' || parsed.status === 'sent' ? 'sent' : parsed.status === 'failed' ? 'failed' : 'queued';
    await tx.query(
      `UPDATE notification_queue
          SET status = $3, updated_at = now()
        WHERE organization_id = $1 AND provider_msg_id = $2`,
      [parsed.organizationId, parsed.providerMsgId, mappedStatus],
    );
    return { replayed: false, isSimulated };
  });

  return c.json({ data: out }, 200);
});
