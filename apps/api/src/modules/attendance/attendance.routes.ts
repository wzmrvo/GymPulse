import {
  attendanceQuerySchema,
  checkInSchema,
  checkOutSchema,
  correctAttendanceSchema,
  getLocalDateInTimezone,
  offlineSyncBatchSchema,
  reviewAttendanceSchema,
  type AttendanceSessionDto,
  type CursorPage,
} from '@gympulse/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../../context.js';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { assertBranchScope, rateLimit, requireRoles, requireTenantOrg } from '../../middleware/rbac.js';
import { rejectClientTenantOverride } from '../../middleware/tenant-guard.js';
import { writeAuditEvent } from '../administration/index.js';
import { resolveMemberByQrOrGymId } from '../members/index.js';
import { evaluateMemberCheckInEligibility } from '../memberships/index.js';
import {
  getAttendancePolicy,
  getBranchTimezone,
  processOfflineItem,
} from './attendance.service.js';

export const attendanceRoutes = new Hono<AppEnv>();

attendanceRoutes.use('*', requireAuth, rejectClientTenantOverride);

interface AttendanceRow {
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
}

function mapAttendance(r: AttendanceRow): AttendanceSessionDto {
  return {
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
  };
}

const ATTENDANCE_SELECT = `
  SELECT a.id, a.organization_id, a.branch_id, a.member_id, m.full_name AS member_name,
         m.gym_id AS member_gym_id, a.member_membership_id, a.entry_method, a.status,
         a.is_test_record, a.check_in_at, a.check_out_at, a.device_captured_at,
         a.server_received_at, a.is_offline, a.clock_drift_seconds, a.idempotency_key,
         a.sync_status, a.sync_reason_code, a.duration_minutes, a.created_at
    FROM attendance_sessions a
    JOIN members m ON m.organization_id = a.organization_id AND m.id = a.member_id
`;

attendanceRoutes.get('/', requireRoles('owner', 'branch_manager', 'staff'), rateLimit('read', 180), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const query = attendanceQuerySchema.parse(c.req.query());
  const db = c.get('db');
  if (query.branchId) assertBranchScope(auth, query.branchId);

  const page = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const params: unknown[] = [orgId];
    let sql = `${ATTENDANCE_SELECT} WHERE a.organization_id = $1`;

    if (query.branchId) {
      params.push(query.branchId);
      sql += ` AND a.branch_id = $${params.length}`;
    } else if (!auth.allBranches) {
      params.push(auth.allowedBranchIds);
      sql += ` AND a.branch_id = ANY($${params.length}::uuid[])`;
    }
    if (query.syncStatus) {
      params.push(query.syncStatus);
      sql += ` AND a.sync_status = $${params.length}`;
    }
    if (query.status) {
      params.push(query.status);
      sql += ` AND a.status = $${params.length}`;
    }
    if (query.date) {
      const tz = auth.defaultTimezone ?? 'Asia/Manila';
      params.push(query.date, tz);
      sql += ` AND (a.check_in_at AT TIME ZONE $${params.length})::date = $${params.length - 1}::date`;
    }
    if (query.cursor) {
      params.push(query.cursor);
      sql += ` AND a.check_in_at < $${params.length}::timestamptz`;
    }

    params.push(query.limit + 1);
    sql += ` ORDER BY a.check_in_at DESC LIMIT $${params.length}`;

    const res = await tx.query<AttendanceRow>(sql, params);
    const hasMore = res.rows.length > query.limit;
    const data = res.rows.slice(0, query.limit).map(mapAttendance);
    const out: CursorPage<AttendanceSessionDto> = {
      data,
      page: {
        has_more: hasMore,
        next_cursor: hasMore && data.length > 0 ? data[data.length - 1]!.checkInAt : null,
      },
    };
    return out;
  });

  return c.json(page, 200);
});

// Explicit check-in (never a toggle; server timestamp authoritative — R16, R17, R19)
attendanceRoutes.post('/check-in', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('qr_scan', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_scan) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_scan capability');
  }
  const input = checkInSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const idempotencyKey =
    c.req.header('idempotency-key') ?? input.idempotencyKey ?? `online_${crypto.randomUUID()}`;
  const db = c.get('db');
  const requestId = c.get('requestId');

  const session = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    // Idempotency check
    const replay = await tx.query<AttendanceRow>(
      `${ATTENDANCE_SELECT} WHERE a.organization_id = $1 AND a.idempotency_key = $2 LIMIT 1`,
      [orgId, idempotencyKey],
    );
    if (replay.rows[0]) {
      return { dto: mapAttendance(replay.rows[0]), replayed: true };
    }

    const resolved = await resolveMemberByQrOrGymId(tx, orgId, {
      qrToken: input.qrToken,
      gymId: input.gymId,
    });
    if (resolved.status === 'not_found') {
      throw new AppError(404, input.qrToken ? 'QR_INVALID' : 'MEMBER_NOT_FOUND', 'Member or QR token not found');
    }
    if (resolved.status === 'qr_revoked') {
      throw new AppError(422, 'QR_REVOKED', 'This QR code has been revoked. Please use the newly issued ID.');
    }
    if (resolved.status === 'member_archived') {
      throw new AppError(422, 'MEMBER_ARCHIVED', 'Member profile is archived');
    }

    const memberId = resolved.memberId!;
    const policy = await getAttendancePolicy(tx, orgId);
    const tz = await getBranchTimezone(tx, orgId, input.branchId);
    const serverNow = new Date();
    const localDate = getLocalDateInTimezone(serverNow, tz);

    // Check active / stale check-in (R16, ASM-11)
    const openRes = await tx.query<{ id: string; check_in_at: Date }>(
      `SELECT id, check_in_at FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2 AND status = 'checked_in' AND sync_status = 'accepted'
        LIMIT 1`,
      [orgId, memberId],
    );
    const open = openRes.rows[0];
    if (open) {
      const ageHours = (serverNow.getTime() - new Date(open.check_in_at).getTime()) / 3_600_000;
      if (ageHours >= policy.staleSessionHours) {
        if (!input.closeStaleSessionReason) {
          throw new AppError(
            409,
            'STALE_SESSION_EXISTS',
            `Member has an unfinished check-in from over ${policy.staleSessionHours}h ago. Provide a reason to flag it unfinished and continue.`,
          );
        }
        await tx.query(
          `UPDATE attendance_sessions SET status = 'unfinished', updated_at = now()
            WHERE organization_id = $1 AND id = $2`,
          [orgId, open.id],
        );
        await writeAuditEvent(tx, {
          organizationId: orgId,
          branchId: input.branchId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          action: 'attendance.stale_flagged',
          entityType: 'attendance_session',
          entityId: open.id,
          reason: input.closeStaleSessionReason,
          requestId,
        });
      } else {
        throw new AppError(409, 'ALREADY_CHECKED_IN', 'Member already has an active check-in session');
      }
    }

    let membershipId: string | null = null;
    if (input.entryType === 'membership') {
      const elig = await evaluateMemberCheckInEligibility(tx, orgId, memberId, input.branchId, localDate);
      if (!elig.eligible) {
        throw new AppError(
          422,
          elig.reasonCode ?? 'CHECKIN_DENIED',
          `Check-in denied: ${elig.reasonCode}`,
        );
      }
      membershipId = elig.membershipId;
    }

    const entryMethod =
      input.entryType === 'walk_in' ? 'walk_in' : input.qrToken ? 'qr' : 'manual_gym_id';

    const insRes = await tx.query<{ id: string }>(
      `INSERT INTO attendance_sessions (
         organization_id, branch_id, member_id, member_membership_id, qr_token_id,
         entry_method, status, check_in_at, server_received_at, is_offline,
         idempotency_key, sync_status, recorded_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, 'checked_in', $7, $7, false, $8, 'accepted', $9)
       RETURNING id`,
      [
        orgId,
        input.branchId,
        memberId,
        membershipId,
        resolved.qrTokenId ?? null,
        entryMethod,
        serverNow,
        idempotencyKey,
        auth.userId,
      ],
    );

    const full = await tx.query<AttendanceRow>(`${ATTENDANCE_SELECT} WHERE a.organization_id = $1 AND a.id = $2`, [
      orgId,
      insRes.rows[0]!.id,
    ]);
    return { dto: mapAttendance(full.rows[0]!), replayed: false };
  });

  if (session.replayed) c.header('Idempotent-Replay', 'true');
  return c.json({ data: session.dto }, session.replayed ? 200 : 201);
});

// Explicit check-out (never a toggle — R16)
attendanceRoutes.post('/check-out', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('qr_scan', 120), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_scan) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_scan capability');
  }
  const input = checkOutSchema.parse(await c.req.json());
  assertBranchScope(auth, input.branchId);
  const db = c.get('db');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    let memberId = input.memberId ?? null;
    if (!memberId) {
      const resolved = await resolveMemberByQrOrGymId(tx, orgId, {
        qrToken: input.qrToken,
        gymId: input.gymId,
      });
      if (resolved.status !== 'found' || !resolved.memberId) {
        throw new AppError(404, resolved.status === 'qr_revoked' ? 'QR_REVOKED' : 'NOT_FOUND', 'Member or QR token not found');
      }
      memberId = resolved.memberId;
    }

    const activeRes = await tx.query<{ id: string }>(
      `SELECT id FROM attendance_sessions
        WHERE organization_id = $1 AND member_id = $2 AND status = 'checked_in' AND sync_status = 'accepted'
        LIMIT 1 FOR UPDATE`,
      [orgId, memberId],
    );
    const active = activeRes.rows[0];
    if (!active) {
      const lastRes = await tx.query<{ status: string }>(
        `SELECT status FROM attendance_sessions
          WHERE organization_id = $1 AND member_id = $2 AND sync_status = 'accepted'
          ORDER BY check_in_at DESC LIMIT 1`,
        [orgId, memberId],
      );
      if (lastRes.rows[0]?.status === 'checked_out') {
        throw new AppError(409, 'ALREADY_CHECKED_OUT', 'Member is already checked out');
      }
      throw new AppError(422, 'NO_ACTIVE_SESSION', 'No active check-in session found for this member');
    }

    await tx.query(
      `UPDATE attendance_sessions
          SET status = 'checked_out', check_out_at = now(), checkout_by_user_id = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, active.id, auth.userId],
    );

    const full = await tx.query<AttendanceRow>(`${ATTENDANCE_SELECT} WHERE a.organization_id = $1 AND a.id = $2`, [
      orgId,
      active.id,
    ]);
    return mapAttendance(full.rows[0]!);
  });

  return c.json({ data: updated }, 200);
});

// Offline attendance batch sync (R18 — savepoint per item, idempotent, zero silent drops)
attendanceRoutes.post('/sync', requireRoles('owner', 'branch_manager', 'staff'), requireCsrf, rateLimit('sync', 30), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  if (auth.role === 'staff' && !auth.capabilities.can_scan) {
    throw new AppError(403, 'FORBIDDEN', 'Staff member lacks can_scan capability');
  }
  const input = offlineSyncBatchSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const results = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const policy = await getAttendancePolicy(tx, orgId);
    const out = [];
    for (let i = 0; i < input.items.length; i += 1) {
      const res = await processOfflineItem(
        tx,
        {
          orgId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          allowedBranchIds: auth.allowedBranchIds,
          allBranches: auth.allBranches,
          policy,
          requestId,
        },
        input.items[i]!,
        `sp_sync_${i}`,
      );
      out.push(res);
    }
    return out;
  });

  return c.json({ data: results }, 200);
});

attendanceRoutes.post('/:id/correct', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const sessionId = c.req.param('id');
  const input = correctAttendanceSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const prevRes = await tx.query<{
      branch_id: string;
      status: string;
      check_in_at: Date;
      check_out_at: Date | null;
      is_test_record: boolean;
    }>(
      `SELECT branch_id, status, check_in_at, check_out_at, is_test_record
         FROM attendance_sessions WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [orgId, sessionId],
    );
    const prev = prevRes.rows[0];
    if (!prev) throw new AppError(404, 'NOT_FOUND', 'Attendance session not found');
    assertBranchScope(auth, prev.branch_id);

    const nextCheckIn = input.checkInAt ? new Date(input.checkInAt) : prev.check_in_at;
    const nextCheckOut =
      input.checkOutAt !== undefined
        ? input.checkOutAt
          ? new Date(input.checkOutAt)
          : null
        : prev.check_out_at;
    const nextStatus = input.status ?? prev.status;
    const nextTest = input.isTestRecord ?? prev.is_test_record;

    if (nextCheckOut && nextCheckOut.getTime() < nextCheckIn.getTime()) {
      throw new AppError(400, 'INVALID_TIME_RANGE', 'Check-out time cannot be earlier than check-in time');
    }

    await tx.query(
      `INSERT INTO attendance_corrections (
         organization_id, branch_id, attendance_session_id,
         previous_snapshot, new_snapshot, reason, corrected_by_user_id
       ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
      [
        orgId,
        prev.branch_id,
        sessionId,
        JSON.stringify(prev),
        JSON.stringify({ status: nextStatus, check_in_at: nextCheckIn, check_out_at: nextCheckOut, is_test_record: nextTest }),
        input.reason,
        auth.userId,
      ],
    );

    await tx.query(
      `UPDATE attendance_sessions
          SET check_in_at = $3, check_out_at = $4, status = $5, is_test_record = $6, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, sessionId, nextCheckIn, nextCheckOut, nextStatus, nextTest],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: prev.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'attendance.corrected',
      entityType: 'attendance_session',
      entityId: sessionId,
      reason: input.reason,
      requestId,
    });

    const full = await tx.query<AttendanceRow>(`${ATTENDANCE_SELECT} WHERE a.organization_id = $1 AND a.id = $2`, [
      orgId,
      sessionId,
    ]);
    return mapAttendance(full.rows[0]!);
  });

  return c.json({ data: updated }, 200);
});

attendanceRoutes.post('/:id/review', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 60), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const sessionId = c.req.param('id');
  const input = reviewAttendanceSchema.parse(await c.req.json());
  const db = c.get('db');
  const requestId = c.get('requestId');

  const updated = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const res = await tx.query<{ branch_id: string; sync_status: string }>(
      'SELECT branch_id, sync_status FROM attendance_sessions WHERE organization_id = $1 AND id = $2 FOR UPDATE',
      [orgId, sessionId],
    );
    const row = res.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Attendance session not found');
    assertBranchScope(auth, row.branch_id);

    await tx.query(
      `UPDATE attendance_sessions
          SET sync_status = $3,
              status = CASE WHEN $3 = 'rejected' THEN 'cancelled' ELSE status END,
              sync_reason_code = $4,
              reviewed_by = $5,
              reviewed_at = now(),
              updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [orgId, sessionId, input.decision, input.reason, auth.userId],
    );

    await writeAuditEvent(tx, {
      organizationId: orgId,
      branchId: row.branch_id,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'attendance.sync_reviewed',
      entityType: 'attendance_session',
      entityId: sessionId,
      reason: input.reason,
      afterJson: { decision: input.decision },
      requestId,
    });

    const full = await tx.query<AttendanceRow>(`${ATTENDANCE_SELECT} WHERE a.organization_id = $1 AND a.id = $2`, [
      orgId,
      sessionId,
    ]);
    return mapAttendance(full.rows[0]!);
  });

  return c.json({ data: updated }, 200);
});

attendanceRoutes.post('/flag-stale', requireRoles('owner', 'branch_manager'), requireCsrf, rateLimit('write', 20), async (c) => {
  const auth = c.get('auth');
  const orgId = requireTenantOrg(auth);
  const db = c.get('db');

  const flaggedCount = await db.withTenantTx({ orgId, userId: auth.userId }, async (tx) => {
    const policy = await getAttendancePolicy(tx, orgId);
    const res = await tx.query(
      `UPDATE attendance_sessions
          SET status = 'unfinished', updated_at = now()
        WHERE organization_id = $1
          AND status = 'checked_in'
          AND sync_status = 'accepted'
          AND check_in_at < now() - make_interval(hours => $2)`,
      [orgId, policy.staleSessionHours],
    );
    return res.rowCount ?? 0;
  });

  return c.json({ data: { flaggedCount } }, 200);
});
