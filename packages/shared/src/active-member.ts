// ============================================================================
// GYMPULSE v4.1 — Shared Active Member Definition (Pure, Deterministic, Tested)
// Used by member soft-cap quotas, upgrade prompts, explain views, and reports.
// ============================================================================

export type ActiveMemberRuleCode =
  | 'valid_membership'
  | 'frozen_membership'
  | 'recent_checkin'
  | 'excluded_archived'
  | 'excluded_deleted'
  | 'excluded_prospect'
  | 'excluded_day_pass_only'
  | 'excluded_expired';

export interface ActiveMemberCandidate {
  id: string;
  gymId?: string;
  fullName?: string;
  status: string; // 'active' | 'inactive' | 'archived' | 'prospect' | 'lead' | ...
  deletedAt?: Date | string | null;
  hasValidMembership: boolean; // currently active, non-expired, non-cancelled, non-day-pass membership
  hasActiveFreeze: boolean; // frozen membership currently inside its freeze window
  isDayPassOnly?: boolean; // only holds a daily / walk-in pass, no recurring membership
  lastValidCheckInAt?: Date | string | null; // latest valid non-test check-in timestamp
}

export interface ActiveMemberEvaluation {
  memberId: string;
  gymId?: string;
  fullName?: string;
  isActive: boolean;
  rule: ActiveMemberRuleCode;
  explanation: string;
}

export interface ActiveMemberConfig {
  checkInWindowDays: number; // default 30
  countFrozenAsActive: boolean; // default true
  countRecentCheckInAsActive: boolean; // default true
}

export const DEFAULT_ACTIVE_MEMBER_CONFIG: ActiveMemberConfig = {
  checkInWindowDays: 30,
  countFrozenAsActive: true,
  countRecentCheckInAsActive: true,
};

/**
 * Pure evaluator for the canonical GYMPULSE active-member rule:
 *   ACTIVE if NOT deleted/archived AND:
 *     1. has a currently valid membership (not expired, cancelled, archived, or day-pass-only), OR
 *     2. has a frozen membership still inside its freeze term (when enabled), OR
 *     3. has a valid check-in within `checkInWindowDays` (default 30 days, excluding day-pass-only visitors).
 *   EXCLUDED: prospects/leads, day-pass-only visitors, expired members, deleted and archived members.
 */
export function evaluateActiveMember(
  candidate: ActiveMemberCandidate,
  now: Date = new Date(),
  config: Partial<ActiveMemberConfig> = {},
): ActiveMemberEvaluation {
  const cfg: ActiveMemberConfig = { ...DEFAULT_ACTIVE_MEMBER_CONFIG, ...config };
  const base = {
    memberId: candidate.id,
    gymId: candidate.gymId,
    fullName: candidate.fullName,
  };

  if (candidate.deletedAt) {
    return {
      ...base,
      isActive: false,
      rule: 'excluded_deleted',
      explanation: 'Excluded: member is soft-deleted.',
    };
  }

  const normalizedStatus = candidate.status.trim().toLowerCase();
  if (normalizedStatus === 'archived') {
    return {
      ...base,
      isActive: false,
      rule: 'excluded_archived',
      explanation: 'Excluded: member is archived.',
    };
  }

  if (normalizedStatus === 'prospect' || normalizedStatus === 'lead') {
    return {
      ...base,
      isActive: false,
      rule: 'excluded_prospect',
      explanation: 'Excluded: prospect/lead accounts do not count toward active members.',
    };
  }

  if (candidate.hasValidMembership) {
    return {
      ...base,
      isActive: true,
      rule: 'valid_membership',
      explanation: 'Counted: holds a currently valid membership.',
    };
  }

  if (cfg.countFrozenAsActive && candidate.hasActiveFreeze) {
    return {
      ...base,
      isActive: true,
      rule: 'frozen_membership',
      explanation: 'Counted: holds a frozen membership currently inside its freeze term.',
    };
  }

  if (candidate.isDayPassOnly) {
    return {
      ...base,
      isActive: false,
      rule: 'excluded_day_pass_only',
      explanation: 'Excluded: day-pass-only visitors do not count toward active members.',
    };
  }

  if (cfg.countRecentCheckInAsActive && candidate.lastValidCheckInAt) {
    const checkInMs =
      candidate.lastValidCheckInAt instanceof Date
        ? candidate.lastValidCheckInAt.getTime()
        : new Date(candidate.lastValidCheckInAt).getTime();
    const windowMs = Math.max(1, cfg.checkInWindowDays) * 86_400_000;
    if (Number.isFinite(checkInMs) && now.getTime() - checkInMs <= windowMs && checkInMs <= now.getTime() + 300_000) {
      return {
        ...base,
        isActive: true,
        rule: 'recent_checkin',
        explanation: `Counted: checked in within the last ${cfg.checkInWindowDays} days.`,
      };
    }
  }

  return {
    ...base,
    isActive: false,
    rule: 'excluded_expired',
    explanation: `Excluded: no valid membership, active freeze, or check-in within ${cfg.checkInWindowDays} days.`,
  };
}

export function summarizeActiveMembers(
  candidates: ActiveMemberCandidate[],
  now: Date = new Date(),
  config: Partial<ActiveMemberConfig> = {},
): {
  activeCount: number;
  excludedCount: number;
  byRule: Record<ActiveMemberRuleCode, number>;
  evaluations: ActiveMemberEvaluation[];
} {
  const byRule: Record<ActiveMemberRuleCode, number> = {
    valid_membership: 0,
    frozen_membership: 0,
    recent_checkin: 0,
    excluded_archived: 0,
    excluded_deleted: 0,
    excluded_prospect: 0,
    excluded_day_pass_only: 0,
    excluded_expired: 0,
  };
  let activeCount = 0;
  let excludedCount = 0;
  const evaluations = candidates.map((c) => {
    const ev = evaluateActiveMember(c, now, config);
    byRule[ev.rule] += 1;
    if (ev.isActive) activeCount += 1;
    else excludedCount += 1;
    return ev;
  });
  return { activeCount, excludedCount, byRule, evaluations };
}
