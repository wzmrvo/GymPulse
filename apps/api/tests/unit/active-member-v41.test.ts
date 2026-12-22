import { evaluateActiveMember, summarizeActiveMembers } from '@gympulse/shared';
import { describe, expect, it } from 'vitest';

describe('v4.1 Active Member Definition (Pure Rules & Edge Cases)', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it('counts member with valid membership as active', () => {
    const res = evaluateActiveMember(
      { id: 'm1', status: 'active', hasValidMembership: true, hasActiveFreeze: false },
      now,
    );
    expect(res.isActive).toBe(true);
    expect(res.rule).toBe('valid_membership');
  });

  it('counts member with frozen membership inside freeze window', () => {
    const res = evaluateActiveMember(
      { id: 'm2', status: 'active', hasValidMembership: false, hasActiveFreeze: true },
      now,
    );
    expect(res.isActive).toBe(true);
    expect(res.rule).toBe('frozen_membership');
  });

  it('counts member with non-test check-in within configurable 30-day window', () => {
    const res = evaluateActiveMember(
      { id: 'm3', status: 'active', hasValidMembership: false, hasActiveFreeze: false, lastValidCheckInAt: daysAgo(15) },
      now,
      { checkInWindowDays: 30 },
    );
    expect(res.isActive).toBe(true);
    expect(res.rule).toBe('recent_checkin');

    const outside = evaluateActiveMember(
      { id: 'm3', status: 'active', hasValidMembership: false, hasActiveFreeze: false, lastValidCheckInAt: daysAgo(31) },
      now,
      { checkInWindowDays: 30 },
    );
    expect(outside.isActive).toBe(false);
    expect(outside.rule).toBe('excluded_expired');
  });

  it('excludes prospects, leads, day-pass-only, archived, deleted, and expired members', () => {
    const cases = [
      { id: 'p1', status: 'prospect', hasValidMembership: false, hasActiveFreeze: false, expected: 'excluded_prospect' },
      { id: 'l1', status: 'lead', hasValidMembership: true, hasActiveFreeze: false, expected: 'excluded_prospect' },
      { id: 'd1', status: 'active', hasValidMembership: false, hasActiveFreeze: false, isDayPassOnly: true, lastValidCheckInAt: daysAgo(1), expected: 'excluded_day_pass_only' },
      { id: 'a1', status: 'archived', hasValidMembership: true, hasActiveFreeze: false, expected: 'excluded_archived' },
      { id: 'x1', status: 'active', deletedAt: now, hasValidMembership: true, hasActiveFreeze: false, expected: 'excluded_deleted' },
      { id: 'e1', status: 'inactive', hasValidMembership: false, hasActiveFreeze: false, lastValidCheckInAt: daysAgo(90), expected: 'excluded_expired' },
    ] as const;

    for (const c of cases) {
      const ev = evaluateActiveMember(c, now);
      expect(ev.isActive).toBe(false);
      expect(ev.rule).toBe(c.expected);
    }
  });

  it('summarizes active & excluded counts accurately by rule', () => {
    const summary = summarizeActiveMembers(
      [
        { id: '1', status: 'active', hasValidMembership: true, hasActiveFreeze: false },
        { id: '2', status: 'active', hasValidMembership: false, hasActiveFreeze: true },
        { id: '3', status: 'active', hasValidMembership: false, hasActiveFreeze: false, lastValidCheckInAt: daysAgo(5) },
        { id: '4', status: 'prospect', hasValidMembership: false, hasActiveFreeze: false },
        { id: '5', status: 'archived', hasValidMembership: true, hasActiveFreeze: false },
      ],
      now,
    );
    expect(summary.activeCount).toBe(3);
    expect(summary.excludedCount).toBe(2);
    expect(summary.byRule.valid_membership).toBe(1);
    expect(summary.byRule.frozen_membership).toBe(1);
    expect(summary.byRule.recent_checkin).toBe(1);
    expect(summary.byRule.excluded_prospect).toBe(1);
    expect(summary.byRule.excluded_archived).toBe(1);
  });
});
