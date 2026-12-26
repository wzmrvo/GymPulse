import {
  addCalendarDays,
  getLocalDateInTimezone,
  maskPhone,
  notificationQuerySchema,
  renderSafeExpirySms,
  runRemindersSchema,
  type NotificationLogDto,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { getMemberSmsProfile } from '../members/index.js';
import { getExpiringMembershipsForDate } from '../memberships/index.js';
import {
  debitSmsCreditsAtomic,
  getOrgSubscriptionAndEntitlements,
  refundSmsCreditsAtomic,
} from '../subscriptions/index.js';

export const notificationsRoutes = new Hono<AppEnv>();

notificationsRoutes.use('*', requireAuth, rejectClientTenantOverride);

notificationsRoutes.get('/logs', requireRoles('owner', 'branch_manager'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = notificationQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const data = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `
      SELECT id, organization_id, branch_id, member_id, member_membership_id, channel,
             template_key, schedule_step_key, phone_masked, provider_name, provider_msg_id,
             status, attempts, error_code, suppressed_reason, sent_at, created_at
        FROM notification_logs
       WHERE organization_id = $1`;
    if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND branch_id = ANY($${params.length}::uuid[])`;
    }
    if (query.status) {
      params.push(query.status);
      sql += ` AND status = $${params.length}`;
    }
    params.push(query.limit);
    sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;

    const res = await tx.query<{
      id: string;
      organization_id: string;
      branch_id: string | null;
      member_id: string;
      member_membership_id: string | null;
      channel: 'sms';
      template_key: string;
      schedule_step_key: string;
      phone_masked: string;
      provider_name: string;
      provider_msg_id: string | null;
      status: NotificationLogDto['status'];
      attempts: number;
      error_code: string | null;
      suppressed_reason: string | null;
      sent_at: Date | null;
      created_at: Date;
    }>(sql, params);

    return res.rows.map(
      (r): NotificationLogDto => ({
        id: r.id,
        organizationId: r.organization_id,
        branchId: r.branch_id,
        memberId: r.member_id,
        memberMembershipId: r.member_membership_id,
        channel: r.channel,
        templateKey: r.template_key,
        scheduleStepKey: r.schedule_step_key,
        phoneMasked: r.phone_masked,
        providerName: r.provider_name,
        providerMsgId: r.provider_msg_id,
        status: r.status,
        attempts: r.attempts,
        errorCode: r.error_code,
        suppressedReason: r.suppressed_reason,
        sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    );
  });

  return c.json({ data }, 200);
});

/**
 * Idempotent SMS expiry reminder runner (R27, ASM-14).
 * Reads `policy_config_json.sms.steps_days_before` (default [7, 3, 0]).
 * Suppresses frozen, opted-out, or missing-consent memberships.
 * Body NEVER contains Gym ID, amounts, or balances.
 */
notificationsRoutes.post('/run-expiry-reminders', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = runRemindersSchema.parse(await c.req.json().catch(() => ({})));
  const db = c.get('db');
  const sms = c.get('sms');

  const summary = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const orgRes = await tx.query<{
      name: string;
      default_timezone: string;
      policy_config_json: { sms?: { steps_days_before?: number[] } };
    }>('SELECT name, default_timezone, policy_config_json FROM organizations WHERE id = $1', [orgId]);
    const org = orgRes.rows[0]!;
    const steps = org.policy_config_json?.sms?.steps_days_before ?? [7, 3, 0];
    const refDate = input.referenceDate ?? getLocalDateInTimezone(new Date(), org.default_timezone);

    let sent = 0;
    let suppressed = 0;
    let skippedDuplicate = 0;
    let queuedNoCredits = 0;
    let failed = 0;

    // Ensure monthly SMS grant (or trial cap of 20) exists before running reminders.
    await getOrgSubscriptionAndEntitlements(tx, orgId, false);

    for (const daysBefore of steps) {
      const targetDate = addCalendarDays(refDate, daysBefore);
      const expiring = await getExpiringMembershipsForDate(tx, orgId, targetDate);

      for (const item of expiring) {
        const templateKey = `expiry_${daysBefore}d`;
        const scheduleStepKey = `${item.membershipId}:${templateKey}:${targetDate}`;

        // Dedupe check (R27 — once-only per membership & schedule step)
        const existing = await tx.query(
          'SELECT 1 FROM notification_logs WHERE organization_id = $1 AND schedule_step_key = $2',
          [orgId, scheduleStepKey],
        );
        if (existing.rowCount && existing.rowCount > 0) {
          skippedDuplicate += 1;
          continue;
        }

        const member = await getMemberSmsProfile(tx, orgId, item.memberId);
        if (!member) continue;
        const phoneMasked = maskPhone(member.phoneE164) ?? 'none';

        let suppressedReason: string | null = null;
        if (item.status === 'frozen') suppressedReason = 'frozen';
        else if (member.smsOptedOutAt !== null) suppressedReason = 'opted_out';
        else if (!member.smsConsent) suppressedReason = 'no_consent';
        else if (!member.phoneE164) suppressedReason = 'no_phone';

        if (suppressedReason) {
          await tx.query(
            `INSERT INTO notification_logs (
               organization_id, branch_id, member_id, member_membership_id,
               channel, template_key, schedule_step_key, phone_masked,
               provider_name, status, suppressed_reason
             ) VALUES ($1, $2, $3, $4, 'sms', $5, $6, $7, $8, 'suppressed', $9)`,
            [orgId, item.branchId, item.memberId, item.membershipId, templateKey, scheduleStepKey, phoneMasked, sms.name, suppressedReason],
          );
          suppressed += 1;
          continue;
        }

        // Atomic SMS credit debit (v4 rule: queue cleanly when credits run out)
        const debit = await debitSmsCreditsAtomic(tx, {
          orgId,
          credits: 1,
          sourceRef: templateKey,
          idempotencyKey: `sms:${scheduleStepKey}`,
          actorUserId: auth.userId,
          notes: `Expiry reminder (${daysBefore}d)`,
        });
        if (!debit.ok) {
          await tx.query(
            `INSERT INTO notification_logs (
               organization_id, branch_id, member_id, member_membership_id,
               channel, template_key, schedule_step_key, phone_masked,
               provider_name, status, suppressed_reason
             ) VALUES ($1, $2, $3, $4, 'sms', $5, $6, $7, $8, 'queued', 'insufficient_sms_credits')`,
            [orgId, item.branchId, item.memberId, item.membershipId, templateKey, scheduleStepKey, phoneMasked, sms.name],
          );
          queuedNoCredits += 1;
          continue;
        }

        const body = renderSafeExpirySms(member.fullName, org.name, item.currentEndDate, daysBefore);
        let sendRes: Awaited<ReturnType<typeof sms.send>>;
        try {
          sendRes = await sms.send({
            organizationId: orgId,
            toE164: member.phoneE164!,
            body,
            idempotencyKey: scheduleStepKey,
          });
        } catch {
          sendRes = {
            providerMsgId: '',
            status: 'failed',
            isSimulated: sms.isSimulated,
            errorCode: 'PROVIDER_EXCEPTION',
          };
        }

        // Automatically refund credit on failed delivery so gyms never lose paid SMS balance.
        if (sendRes.status !== 'sent' && !debit.alreadyDebited) {
          await refundSmsCreditsAtomic(tx, {
            orgId,
            credits: 1,
            sourceRef: templateKey,
            idempotencyKey: `sms_refund:${scheduleStepKey}`,
            actorUserId: auth.userId,
            notes: `Auto-refund for failed SMS (${sendRes.errorCode ?? sendRes.status})`,
          });
        }

        await tx.query(
          `INSERT INTO notification_logs (
             organization_id, branch_id, member_id, member_membership_id,
             channel, template_key, schedule_step_key, phone_masked,
             provider_name, provider_msg_id, status, attempts, error_code, sent_at
           ) VALUES ($1, $2, $3, $4, 'sms', $5, $6, $7, $8, $9, $10, 1, $11, $12)`,
          [
            orgId,
            item.branchId,
            item.memberId,
            item.membershipId,
            templateKey,
            scheduleStepKey,
            phoneMasked,
            sms.name,
            sendRes.providerMsgId || null,
            sendRes.status,
            sendRes.errorCode ?? null,
            sendRes.status === 'sent' ? new Date() : null,
          ],
        );

        if (sendRes.status === 'sent') sent += 1;
        else failed += 1;
      }
    }

    return { provider: sms.name, referenceDate: refDate, sent, suppressed, skippedDuplicate, queuedNoCredits, failed };
  });

  return c.json({ data: summary }, 200);
});

/**
 * Operational events check (unfinished attendance, pending payments, storage usage)
 * routed through provider-independent EmailProvider + BackgroundJobRunner (mock dev adapters).
 */
notificationsRoutes.get('/events', requireRoles('owner', 'branch_manager'), rateLimit('read', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const sms = c.get('sms');
  const email = c.get('email');

  const events = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const unfRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 AND status = 'unfinished'`,
      [orgId],
    );
    const pendPayRes = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_payments WHERE organization_id = $1 AND status = 'pending'`,
      [orgId],
    );
    const subRes = await tx.query<{ status: string }>(
      `SELECT status FROM organization_subscriptions WHERE organization_id = $1 LIMIT 1`,
      [orgId],
    );
    return {
      providers: {
        sms: { name: sms.name, isProduction: false },
        email: { name: email.name, isProduction: email.isProductionProvider },
      },
      alerts: {
        unfinishedAttendanceCount: Number(unfRes.rows[0]?.cnt ?? '0'),
        pendingPaymentConfirmations: Number(pendPayRes.rows[0]?.cnt ?? '0'),
        subscriptionStatus: subRes.rows[0]?.status ?? 'trialing',
      },
    };
  });

  return c.json({ data: events }, 200);
});

notificationsRoutes.post('/dispatch-operational', requireRoles('owner'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');
  const email = c.get('email');
  const jobs = c.get('jobs');

  const { jobId, result } = await jobs.run('notifications.dispatch_operational', orgId, async () => {
    const counts = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const unfRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 AND status = 'unfinished'`,
        [orgId],
      );
      const pendPayRes = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM member_payments WHERE organization_id = $1 AND status = 'pending'`,
        [orgId],
      );
      return {
        unfinished: Number(unfRes.rows[0]?.cnt ?? '0'),
        pendingPayments: Number(pendPayRes.rows[0]?.cnt ?? '0'),
      };
    });

    const emailRes = await email.send({
      organizationId: orgId,
      toEmail: auth.email,
      subject: `GYMPULSE Daily Operational Summary (${auth.organizationName ?? 'Studio'})`,
      bodyText: `Unfinished attendance: ${counts.unfinished}. Pending payment confirmations: ${counts.pendingPayments}.`,
      idempotencyKey: `ops_${orgId}_${new Date().toISOString().slice(0, 10)}`,
    });
    return {
      provider: email.name,
      isProductionProvider: email.isProductionProvider,
      status: emailRes.status,
      counts,
    };
  });

  return c.json({ data: { jobId, ...result } }, 200);
});
