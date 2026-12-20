import { getLocalDateInTimezone, type OfflineSyncItemResult } from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';
import { writeAuditEvent } from '../administration/index.js';
import { resolveMemberByQrOrGymId } from '../members/index.js';
import { evaluateMemberCheckInEligibility } from '../memberships/index.js';

export interface AttendancePolicy {
  staleSessionHours: number;
  clockDriftReviewMinutes: number;
  maxAgeReviewHours: number;
}

export async function getAttendancePolicy(tx: DbQueryClient, orgId: string): Promise<AttendancePolicy> {
  const res = await tx.query<{
    policy_config_json: {
      attendance?: { stale_session_hours?: number };
      offline?: { clock_drift_review_minutes?: number; max_age_review_hours?: number };
    };
  }>('SELECT policy_config_json FROM organizations WHERE id = $1', [orgId]);
  const cfg = res.rows[0]?.policy_config_json ?? {};
  return {
    staleSessionHours: cfg.attendance?.stale_session_hours ?? 12,
    clockDriftReviewMinutes: cfg.offline?.clock_drift_review_minutes ?? 15,
    maxAgeReviewHours: cfg.offline?.max_age_review_hours ?? 24,
  };
}

export async function getBranchTimezone(tx: DbQueryClient, orgId: string, branchId: string): Promise<string> {
  const res = await tx.query<{ timezone: string }>(
    'SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2',
    [orgId, branchId],
  );
  return res.rows[0]?.timezone ?? 'Asia/Manila';
}

export interface OfflineItemInput {
  idempotencyKey: string;
  action: 'check_in' | 'check_out';
  branchId: string;
  qrToken?: string;
  gymId?: string;
  deviceCapturedAt: string;
}

/**
 * Processes an offline attendance sync batch using PostgreSQL SAVEPOINTs per item
 * so one invalid/rejected scan never rolls back valid records (R18).
 * Guarantees zero duplicates on replay and zero silent drops.
 */
export async function processOfflineItem(
  tx: DbQueryClient,
  ctx: {
    orgId: string;
    actorUserId: string;
    actorRole: string;
    allowedBranchIds: string[];
    allBranches: boolean;
    policy: AttendancePolicy;
    requestId: string;
  },
  item: OfflineItemInput,
  savepointName: string,
): Promise<OfflineSyncItemResult> {
  // 1. Check idempotency replay FIRST (zero duplicates on double sync).
  const existing = await tx.query<{
    id: string;
    sync_status: OfflineSyncItemResult['disposition'];
    sync_reason_code: string | null;
  }>(
    `SELECT id, sync_status, sync_reason_code FROM attendance_sessions
      WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [ctx.orgId, item.idempotencyKey],
  );
  if (existing.rows[0]) {
    return {
      idempotencyKey: item.idempotencyKey,
      disposition: existing.rows[0].sync_status,
      reasonCode: existing.rows[0].sync_reason_code,
      sessionId: existing.rows[0].id,
      replayed: true,
    };
  }

  // 2. Branch scope check (never allow cross-org or unauthorized branch replay — T-SEC-07)
  if (!ctx.allBranches && !ctx.allowedBranchIds.includes(item.branchId)) {
    return {
      idempotencyKey: item.idempotencyKey,
      disposition: 'rejected',
      reasonCode: 'INVALID_CONTEXT',
      sessionId: null,
      replayed: false,
    };
  }
  const branchRes = await tx.query<{ timezone: string }>(
    'SELECT timezone FROM branches WHERE organization_id = $1 AND id = $2',
    [ctx.orgId, item.branchId],
  );
  if (!branchRes.rows[0]) {
    return {
      idempotencyKey: item.idempotencyKey,
      disposition: 'rejected',
      reasonCode: 'INVALID_CONTEXT',
      sessionId: null,
      replayed: false,
    };
  }

  const serverNow = new Date();
  const capturedDate = new Date(item.deviceCapturedAt);
  const driftSeconds = Math.round((capturedDate.getTime() - serverNow.getTime()) / 1000);
  const ageHours = (serverNow.getTime() - capturedDate.getTime()) / 3_600_000;
  const futureDriftMinutes = driftSeconds / 60;
  const needsClockReview =
    Math.abs(futureDriftMinutes) > ctx.policy.clockDriftReviewMinutes &&
    (futureDriftMinutes > 0 || ageHours > ctx.policy.maxAgeReviewHours);

  const localDate = getLocalDateInTimezone(capturedDate, branchRes.rows[0].timezone);

  await tx.query(`SAVEPOINT ${savepointName}`);
  try {
    const resolved = await resolveMemberByQrOrGymId(tx, ctx.orgId, {
      qrToken: item.qrToken,
      gymId: item.gymId,
    });

    if (resolved.status !== 'found' || !resolved.memberId) {
      await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
      return {
        idempotencyKey: item.idempotencyKey,
        disposition: 'rejected',
        reasonCode:
          resolved.status === 'qr_revoked'
            ? 'QR_REVOKED'
            : resolved.status === 'member_archived'
              ? 'MEMBER_ARCHIVED'
              : 'MEMBER_OR_QR_NOT_FOUND',
        sessionId: null,
        replayed: false,
      };
    }

    if (item.action === 'check_out') {
      const openRes = await tx.query<{ id: string; check_in_at: Date }>(
        `SELECT id, check_in_at FROM attendance_sessions
          WHERE organization_id = $1 AND member_id = $2 AND status = 'checked_in' AND sync_status = 'accepted'
          LIMIT 1`,
        [ctx.orgId, resolved.memberId],
      );
      const open = openRes.rows[0];
      if (!open) {
        await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
        return {
          idempotencyKey: item.idempotencyKey,
          disposition: 'rejected',
          reasonCode: 'NO_ACTIVE_SESSION',
          sessionId: null,
          replayed: false,
        };
      }
      const checkoutAt =
        capturedDate.getTime() < new Date(open.check_in_at).getTime()
          ? new Date(open.check_in_at)
          : capturedDate;
      await tx.query(
        `UPDATE attendance_sessions
            SET status = 'checked_out', check_out_at = $3, checkout_by_user_id = $4, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [ctx.orgId, open.id, checkoutAt, ctx.actorUserId],
      );
      await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
      return {
        idempotencyKey: item.idempotencyKey,
        disposition: 'accepted',
        reasonCode: null,
        sessionId: open.id,
        replayed: false,
      };
    }

    // Check-in validation
    const eligibility = await evaluateMemberCheckInEligibility(
      tx,
      ctx.orgId,
      resolved.memberId,
      item.branchId,
      localDate,
    );

    const dupActive = await tx.query(
      `SELECT 1 FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2 AND status = 'checked_in' AND sync_status = 'accepted'`,
      [ctx.orgId, resolved.memberId],
    );

    let syncStatus: OfflineSyncItemResult['disposition'] = 'accepted';
    let reasonCode: string | null = null;

    if (!eligibility.eligible) {
      syncStatus = 'rejected';
      reasonCode = eligibility.reasonCode;
    } else if (dupActive.rowCount && dupActive.rowCount > 0) {
      syncStatus = 'rejected';
      reasonCode = 'ALREADY_CHECKED_IN';
    } else if (needsClockReview) {
      syncStatus = 'needs_review';
      reasonCode =
        ageHours > ctx.policy.maxAgeReviewHours ? 'OFFLINE_AGE_EXCEEDED' : 'CLOCK_DRIFT_REVIEW';
    }

    const insRes = await tx.query<{ id: string }>(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, member_membership_id, qr_token_id,
         entry_method, status, check_in_at, device_captured_at, server_received_at,
         is_offline, clock_drift_seconds, idempotency_key, sync_status, sync_reason_code,
         recorded_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, true, $10, $11, $12, $13, $14)
       RETURNING id`,
      [
        ctx.orgId,
        item.branchId,
        resolved.memberId,
        eligibility.membershipId,
        resolved.qrTokenId ?? null,
        item.qrToken ? 'qr' : 'manual_gym_id',
        syncStatus === 'rejected' ? 'cancelled' : 'checked_in',
        capturedDate,
        serverNow,
        driftSeconds,
        item.idempotencyKey,
        syncStatus,
        reasonCode,
        ctx.actorUserId,
      ],
    );

    if (syncStatus === 'needs_review') {
      await writeAuditEvent(tx, {
        organizationId: ctx.orgId,
        branchId: item.branchId,
        actorUserId: ctx.actorUserId,
        actorRole: ctx.actorRole,
        action: 'attendance.offline_flagged_review',
        entityType: 'attendance_session',
        entityId: insRes.rows[0]!.id,
        reason: reasonCode,
        requestId: ctx.requestId,
      });
    }

    await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
    return {
      idempotencyKey: item.idempotencyKey,
      disposition: syncStatus,
      reasonCode,
      sessionId: insRes.rows[0]!.id,
      replayed: false,
    };
  } catch (err) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
    throw err;
  }
}

export async function getTodayAttendanceMetrics(
  tx: DbQueryClient,
  orgId: string,
  tz: string,
  branchId?: string,
): Promise<{
  uniqueVisitors: number;
  totalSessions: number;
  pendingOfflineReviews: number;
  unfinishedSessions: number;
  hasFirstCheckIn: boolean;
}> {
  const todayIso = getLocalDateInTimezone(new Date(), tz);
  const params: unknown[] = [orgId, todayIso, tz];
  let brFilter = '';
  if (branchId) {
    params.push(branchId);
    brFilter = ' AND branch_id = $4';
  }
  const res = await tx.query<{ unique_visitors: string; total_sessions: string }>(
    `SELECT count(DISTINCT member_id)::text AS unique_visitors,
            count(*)::text AS total_sessions
       FROM attendance_sessions
      WHERE organization_id = $1
        AND sync_status = 'accepted'
        AND status <> 'cancelled'
        AND is_test_record = false
        AND (check_in_at AT TIME ZONE $3)::date = $2::date${brFilter}`,
    params,
  );
  const revParams: unknown[] = [orgId];
  let revBr = '';
  if (branchId) {
    revParams.push(branchId);
    revBr = ' AND branch_id = $2';
  }
  const revRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM attendance_sessions
      WHERE organization_id = $1 AND sync_status = 'needs_review'${revBr}`,
    revParams,
  );
  const unfRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM attendance_sessions
      WHERE organization_id = $1 AND status = 'unfinished'${revBr}`,
    revParams,
  );
  const anyRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM attendance_sessions WHERE organization_id = $1 LIMIT 1`,
    [orgId],
  );

  return {
    uniqueVisitors: Number(res.rows[0]?.unique_visitors ?? '0'),
    totalSessions: Number(res.rows[0]?.total_sessions ?? '0'),
    pendingOfflineReviews: Number(revRes.rows[0]?.cnt ?? '0'),
    unfinishedSessions: Number(unfRes.rows[0]?.cnt ?? '0'),
    hasFirstCheckIn: Number(anyRes.rows[0]?.cnt ?? '0') > 0,
  };
}
