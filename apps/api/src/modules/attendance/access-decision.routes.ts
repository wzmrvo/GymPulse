import { getLocalDateInTimezone } from '@gympulse/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../context.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { resolveMemberByQrOrGymId } from '../members/index.js';
import { evaluateMemberCheckInEligibility } from '../memberships/index.js';
import { getBranchTimezone } from './attendance.service.js';

export const accessDecisionRoutes = new Hono<AppEnv>();
accessDecisionRoutes.use('*', requireAuth, rejectClientTenantOverride);

const decideSchema = z
  .object({
    branchId: z.string().uuid(),
    memberId: z.string().uuid().optional(),
    qrToken: z.string().trim().min(6).max(256).optional(),
    gymId: z.string().trim().min(2).max(64).optional(),
    timestamp: z.string().datetime().optional(),
    provisional: z.boolean().default(false),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
  })
  .strict();

export type AccessDecisionReason =
  | 'ok'
  | 'expired'
  | 'frozen'
  | 'wrong_branch'
  | 'duplicate_window'
  | 'unpaid_policy'
  | 'org_suspended'
  | 'not_found';

/**
 * P1 Hardware-independent Access Decision Endpoint.
 * Used by web scanner now and RFID/turnstile integrations later.
 * CRITICAL: Never denies check-in because of a subscription plan or quota limit.
 */
accessDecisionRoutes.post(
  '/decide',
  requireRoles('owner', 'branch_manager', 'staff'),
  requireCsrf,
  rateLimit('write', 240),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const input = decideSchema.parse(await c.req.json());
    assertBranchScope(auth, input.branchId);
    const idempotencyKey = c.req.header('idempotency-key') ?? input.idempotencyKey ?? null;
    const decidedAt = input.timestamp ? new Date(input.timestamp) : new Date();
    const db = c.get('db');

    const result = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      if (idempotencyKey) {
        const dup = await tx.query<{
          id: string;
          decision: 'allow' | 'deny';
          reason_code: AccessDecisionReason;
          message: string;
          provisional: boolean;
          member_id: string | null;
        }>(
          `SELECT id, decision, reason_code, message, provisional, member_id
             FROM access_decisions
            WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [orgId, idempotencyKey],
        );
        if (dup.rows[0]) {
          const r = dup.rows[0];
          return {
            decisionId: r.id,
            decision: r.decision,
            reasonCode: r.reason_code,
            message: r.message,
            provisional: r.provisional,
            memberId: r.member_id,
            replayed: true,
          };
        }
      }

      const logAndReturn = async (args: {
        memberId: string | null;
        decision: 'allow' | 'deny';
        reasonCode: AccessDecisionReason;
        message: string;
        provisional: boolean;
        metadata?: Record<string, unknown>;
      }) => {
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO access_decisions (
             organization_id, branch_id, member_id, credential_ref, decision,
             reason_code, message, provisional, idempotency_key, decided_at,
             decided_by_user_id, metadata_json
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
           RETURNING id`,
          [
            orgId,
            input.branchId,
            args.memberId,
            input.gymId ?? (input.qrToken ? 'qr_token' : input.memberId ?? null),
            args.decision,
            args.reasonCode,
            args.message,
            args.provisional,
            idempotencyKey,
            decidedAt,
            auth.userId,
            JSON.stringify(args.metadata ?? {}),
          ],
        );
        return {
          decisionId: ins.rows[0]!.id,
          decision: args.decision,
          reasonCode: args.reasonCode,
          message: args.message,
          provisional: args.provisional,
          memberId: args.memberId,
          replayed: false,
        };
      };

      // 1. Check organization lifecycle (never block on quota/plan!)
      const orgRes = await tx.query<{ lifecycle_status: string; status: string }>(
        `SELECT lifecycle_status, status FROM organizations WHERE id = $1 LIMIT 1`,
        [orgId],
      );
      const orgRow = orgRes.rows[0];
      if (!orgRow || orgRow.lifecycle_status === 'suspended' || orgRow.status === 'suspended') {
        return logAndReturn({
          memberId: null,
          decision: 'deny',
          reasonCode: 'org_suspended',
          message: 'Organization is suspended. Contact platform administrator.',
          provisional: false,
        });
      }

      // 2. Resolve member
      let memberId = input.memberId ?? null;
      if (!memberId && (input.qrToken || input.gymId)) {
        try {
          const resolved = await resolveMemberByQrOrGymId(tx, orgId, {
            qrToken: input.qrToken,
            gymId: input.gymId,
          });
          memberId = resolved.memberId ?? null;
        } catch {
          return logAndReturn({
            memberId: null,
            decision: 'deny',
            reasonCode: 'not_found',
            message: 'Member credential not recognized or revoked.',
            provisional: input.provisional,
          });
        }
      }
      if (!memberId) {
        return logAndReturn({
          memberId: null,
          decision: 'deny',
          reasonCode: 'not_found',
          message: 'No valid memberId, qrToken, or gymId provided.',
          provisional: false,
        });
      }

      const memCheck = await tx.query<{ id: string; status: string; deleted_at: Date | null }>(
        `SELECT id, status, deleted_at FROM members WHERE organization_id = $1 AND id = $2 LIMIT 1`,
        [orgId, memberId],
      );
      if (!memCheck.rows[0] || memCheck.rows[0].deleted_at || memCheck.rows[0].status === 'archived') {
        return logAndReturn({
          memberId: memCheck.rows[0]?.id ?? null,
          decision: 'deny',
          reasonCode: 'not_found',
          message: 'Member record is archived or deleted.',
          provisional: false,
        });
      }

      // 3. Duplicate scan window check (default 5 minutes)
      const duplicateWindowMinutes = 5;
      const dupWindow = await tx.query(
        `SELECT 1 FROM attendance_sessions
          WHERE organization_id = $1 AND member_id = $2
            AND deleted_at IS NULL
            AND status IN ('checked_in', 'checked_out')
            AND check_in_at >= $3::timestamptz - make_interval(mins => $4)
          LIMIT 1`,
        [orgId, memberId, decidedAt.toISOString(), duplicateWindowMinutes],
      );
      if (dupWindow.rows[0]) {
        return logAndReturn({
          memberId,
          decision: 'deny',
          reasonCode: 'duplicate_window',
          message: `Duplicate scan ignored within ${duplicateWindowMinutes}-minute window.`,
          provisional: input.provisional,
        });
      }

      // 4. Membership, freeze, branch scope check
      const tz = await getBranchTimezone(tx, orgId, input.branchId);
      const localDateIso = getLocalDateInTimezone(decidedAt, tz);
      const elig = await evaluateMemberCheckInEligibility(tx, orgId, memberId, input.branchId, localDateIso);
      if (!elig.eligible) {
        const raw = elig.reasonCode ?? 'EXPIRED';
        const mappedReason: AccessDecisionReason =
          raw === 'FROZEN' || raw === 'MEMBERSHIP_FROZEN'
            ? 'frozen'
            : raw === 'WRONG_BRANCH' || raw === 'BRANCH_NOT_ALLOWED'
              ? 'wrong_branch'
              : raw === 'UNPAID' || raw === 'PAYMENT_REQUIRED'
                ? 'unpaid_policy'
                : 'expired';
        const friendlyMessage: Record<AccessDecisionReason, string> = {
          ok: 'Access granted.',
          expired: 'Membership is expired or inactive. Ask front desk to renew.',
          frozen: 'Membership is currently frozen.',
          wrong_branch: 'Membership does not include access to this branch.',
          duplicate_window: 'Duplicate scan ignored.',
          unpaid_policy: 'Membership has an unpaid balance per gym policy.',
          org_suspended: 'Organization is suspended.',
          not_found: 'Member not found.',
        };
        return logAndReturn({
          memberId,
          decision: 'deny',
          reasonCode: mappedReason,
          message: friendlyMessage[mappedReason],
          provisional: input.provisional,
          metadata: { rawReason: raw },
        });
      }

      return logAndReturn({
        memberId,
        decision: 'allow',
        reasonCode: 'ok',
        message: 'Access granted.',
        provisional: input.provisional,
        metadata: { membershipId: elig.membershipId },
      });
    });

    if (result.replayed) c.header('Idempotent-Replay', 'true');
    return c.json({ data: result }, 200);
  },
);

accessDecisionRoutes.get(
  '/decisions',
  requireRoles('owner', 'branch_manager'),
  rateLimit('read', 120),
  async (c) => {
    const auth = c.get('auth');
    const orgId = requireTenantOrg(auth);
    const db = c.get('db');
    const rows = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
      const res = await tx.query(
        `SELECT id, branch_id, member_id, credential_ref, decision, reason_code, message, provisional, decided_at
           FROM access_decisions
          WHERE organization_id = $1
          ORDER BY decided_at DESC
          LIMIT 50`,
        [orgId],
      );
      return res.rows;
    });
    return c.json({ data: rows }, 200);
  },
);
