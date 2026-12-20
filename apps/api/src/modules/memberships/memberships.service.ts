import type { BranchAccessScope } from '@gympulse/shared';
import type { DbQueryClient } from '../../db/client.js';

export interface CheckInEligibility {
  eligible: boolean;
  membershipId: string | null;
  reasonCode: string | null;
}

/**
 * Authoritative backend check-in eligibility check (R21, R22, R38).
 * Validates status (`frozen`, `expired`, `grace`), dates in branch local timezone,
 * and branch access scope (`single`, `selected`, `all`).
 */
export async function evaluateMemberCheckInEligibility(
  tx: DbQueryClient,
  orgId: string,
  memberId: string,
  branchId: string,
  localDateIso: string,
): Promise<CheckInEligibility> {
  const res = await tx.query<{
    id: string;
    branch_id: string;
    branch_access_scope: BranchAccessScope;
    current_end_date: string;
    grace_end_date: string;
    status: string;
  }>(
    `SELECT id, branch_id, branch_access_scope,
            current_end_date::text, grace_end_date::text, status
       FROM member_memberships
      WHERE organization_id = $1 AND member_id = $2
        AND status IN ('active', 'frozen', 'grace', 'expired')
      ORDER BY
        CASE status WHEN 'frozen' THEN 1 WHEN 'active' THEN 2 WHEN 'grace' THEN 3 ELSE 4 END,
        current_end_date DESC
      LIMIT 1`,
    [orgId, memberId],
  );

  const mem = res.rows[0];
  if (!mem) {
    return { eligible: false, membershipId: null, reasonCode: 'NO_ACTIVE_MEMBERSHIP' };
  }

  if (mem.status === 'frozen') {
    return { eligible: false, membershipId: mem.id, reasonCode: 'MEMBERSHIP_FROZEN' };
  }

  if (mem.status === 'expired' || localDateIso > mem.grace_end_date) {
    return { eligible: false, membershipId: mem.id, reasonCode: 'MEMBERSHIP_EXPIRED' };
  }

  // Validate branch access scope (R21)
  if (mem.branch_access_scope === 'single') {
    if (mem.branch_id !== branchId) {
      return { eligible: false, membershipId: mem.id, reasonCode: 'BRANCH_ACCESS_NOT_IN_PLAN' };
    }
  } else if (mem.branch_access_scope === 'selected') {
    const ba = await tx.query(
      `SELECT 1 FROM member_membership_branches
        WHERE organization_id = $1 AND member_membership_id = $2 AND branch_id = $3`,
      [orgId, mem.id, branchId],
    );
    if (!ba.rowCount) {
      return { eligible: false, membershipId: mem.id, reasonCode: 'BRANCH_ACCESS_NOT_IN_PLAN' };
    }
  }

  return { eligible: true, membershipId: mem.id, reasonCode: null };
}

export async function getExpiringMembershipsForDate(
  tx: DbQueryClient,
  orgId: string,
  targetDateIso: string,
): Promise<Array<{
  membershipId: string;
  memberId: string;
  branchId: string;
  status: string;
  currentEndDate: string;
}>> {
  const res = await tx.query<{
    id: string;
    member_id: string;
    branch_id: string;
    status: string;
    current_end_date: string;
  }>(
    `SELECT id, member_id, branch_id, status, current_end_date::text
       FROM member_memberships
      WHERE organization_id = $1
        AND current_end_date = $2::date
        AND status IN ('active', 'frozen')`,
    [orgId, targetDateIso],
  );
  return res.rows.map((r) => ({
    membershipId: r.id,
    memberId: r.member_id,
    branchId: r.branch_id,
    status: r.status,
    currentEndDate: r.current_end_date,
  }));
}

export async function getMembershipStatsForDashboard(
  tx: DbQueryClient,
  orgId: string,
  todayIso: string,
  in7DaysIso: string,
  branchId?: string,
): Promise<{ expiringIn7Days: number; hasPlan: boolean }> {
  const params: unknown[] = [orgId, todayIso, in7DaysIso];
  let brFilter = '';
  if (branchId) {
    params.push(branchId);
    brFilter = ' AND branch_id = $4';
  }
  const expRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM member_memberships
      WHERE organization_id = $1 AND status = 'active'
        AND current_end_date BETWEEN $2::date AND $3::date${brFilter}`,
    params,
  );
  const planRes = await tx.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM membership_plans WHERE organization_id = $1 AND status = 'active' LIMIT 1`,
    [orgId],
  );
  return {
    expiringIn7Days: Number(expRes.rows[0]?.cnt ?? '0'),
    hasPlan: Number(planRes.rows[0]?.cnt ?? '0') > 0,
  };
}
