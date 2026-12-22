import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';

export const onboardingRoutes = new Hono<AppEnv>();
onboardingRoutes.use('*', requireAuth, rejectClientTenantOverride);

const markStepSchema = z
  .object({
    stepKey: z.enum([
      'gym_profile',
      'membership_plans',
      'first_staff',
      'import_members',
      'qr_digital_ids',
      'first_payment_reminder',
    ]),
    completed: z.boolean().default(true),
    metadata: z.record(z.unknown()).optional(),
  })
  .strict();

onboardingRoutes.get('/wizard', requireRoles('owner', 'branch_manager'), rateLimit('read', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const payload = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const orgRes = await tx.query<{ name: string; address_text: string | null; logo_file_id: string | null }>(
      `SELECT name, address_text, logo_file_id FROM organizations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const planCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM membership_plans WHERE organization_id = $1 AND status = 'active'`,
      [orgId],
    );
    const staffCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM organization_memberships WHERE organization_id = $1 AND status = 'active' AND role <> 'owner'`,
      [orgId],
    );
    const memberCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM members WHERE organization_id = $1 AND deleted_at IS NULL`,
      [orgId],
    );
    const qrCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_qr_tokens WHERE organization_id = $1 AND status = 'active'`,
      [orgId],
    );
    const checkInCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 AND deleted_at IS NULL AND is_test_record = false`,
      [orgId],
    );
    const payCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM member_payments WHERE organization_id = $1 AND status = 'confirmed'`,
      [orgId],
    );
    const remCnt = await tx.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM notification_logs WHERE organization_id = $1`,
      [orgId],
    );
    const savedSteps = await tx.query<{ step_key: string; completed: boolean }>(
      `SELECT step_key, completed FROM onboarding_progress WHERE organization_id = $1`,
      [orgId],
    );
    const savedMap = new Map(savedSteps.rows.map((r) => [r.step_key, r.completed]));

    const org = orgRes.rows[0];
    const membersTotal = Number(memberCnt.rows[0]?.cnt ?? '0');
    const plansTotal = Number(planCnt.rows[0]?.cnt ?? '0');
    const staffTotal = Number(staffCnt.rows[0]?.cnt ?? '0');
    const qrTotal = Number(qrCnt.rows[0]?.cnt ?? '0');
    const checkInsTotal = Number(checkInCnt.rows[0]?.cnt ?? '0');
    const paymentsTotal = Number(payCnt.rows[0]?.cnt ?? '0');
    const remindersTotal = Number(remCnt.rows[0]?.cnt ?? '0');

    const steps = [
      {
        key: 'gym_profile',
        title: 'Gym Profile & Hours',
        description: 'Set your gym name, branch address, and logo.',
        href: '/organization',
        completed: Boolean(savedMap.get('gym_profile') || (org?.name && (org.address_text || org.logo_file_id))),
      },
      {
        key: 'membership_plans',
        title: 'Membership Plans & Prices',
        description: 'Create editable monthly, weekly, or day-pass plans.',
        href: '/memberships',
        completed: Boolean(savedMap.get('membership_plans') || plansTotal > 0),
      },
      {
        key: 'first_staff',
        title: 'Add First Staff Account',
        description: 'Invite a manager or front-desk staff (owner never uses a seat).',
        href: '/staff',
        completed: Boolean(savedMap.get('first_staff') || staffTotal > 0),
      },
      {
        key: 'import_members',
        title: 'Import Members (CSV)',
        description: 'Dry-run validate, detect duplicates, and import with quota checks.',
        href: '/onboarding',
        completed: Boolean(savedMap.get('import_members') || membersTotal >= 5),
      },
      {
        key: 'qr_digital_ids',
        title: 'Print or Share QR Digital IDs',
        description: 'Generate scannable Digital Gym IDs for front-desk check-in.',
        href: '/members',
        completed: Boolean(savedMap.get('qr_digital_ids') || qrTotal > 0),
      },
      {
        key: 'first_payment_reminder',
        title: 'First Payment & Reminder',
        description: 'Record a confirmed payment and send your first reminder (console provider).',
        href: '/finance',
        completed: Boolean(savedMap.get('first_payment_reminder') || (paymentsTotal > 0 && remindersTotal > 0)),
      },
    ];

    const completedCount = steps.filter((s) => s.completed).length;

    return {
      completedCount,
      totalSteps: steps.length,
      progressPct: Math.round((completedCount / steps.length) * 100),
      steps,
      milestones: {
        fiveMembersImported: membersTotal >= 5,
        firstQrCheckIn: checkInsTotal >= 1,
        firstReminderSent: remindersTotal >= 1,
        firstPaymentRecorded: paymentsTotal >= 1,
      },
      counts: {
        membersTotal,
        plansTotal,
        staffTotal,
        qrTotal,
        checkInsTotal,
        paymentsTotal,
        remindersTotal,
      },
      setupImportAddon: {
        code: 'setup_import',
        name: 'Setup & Data Import',
        priceRangePhp: 'PHP 1,500–5,000 (one-time)',
      },
    };
  });

  return c.json({ data: payload }, 200);
});

onboardingRoutes.post('/wizard/step', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 40), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const input = markStepSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    await tx.query(
      `INSERT INTO onboarding_progress (
         organization_id, step_key, completed, completed_at, metadata_json, updated_by_user_id, updated_at
       ) VALUES ($1, $2, $3, CASE WHEN $3 THEN now() ELSE NULL END, $4::jsonb, $5, now())
       ON CONFLICT (organization_id, step_key) DO UPDATE SET
         completed = EXCLUDED.completed,
         completed_at = CASE WHEN EXCLUDED.completed THEN now() ELSE NULL END,
         metadata_json = EXCLUDED.metadata_json,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = now()`,
      [orgId, input.stepKey, input.completed, JSON.stringify(input.metadata ?? {}), auth.userId],
    );
    await writeAuditEvent(tx, {
      organizationId: orgId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'onboarding.step_updated',
      entityType: 'onboarding_progress',
      entityId: input.stepKey,
      afterJson: { completed: input.completed },
      requestId,
    });
  });

  return c.json({ data: { stepKey: input.stepKey, completed: input.completed } }, 200);
});
