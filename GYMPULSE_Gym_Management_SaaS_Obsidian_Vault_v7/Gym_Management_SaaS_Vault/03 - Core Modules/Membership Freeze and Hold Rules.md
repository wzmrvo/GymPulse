---
title: Membership Freeze and Hold Rules
type: module-spec
status: proposed
created: 2026-12-21
---

# Membership Freeze and Hold Rules

> [!important] Status
> **PROPOSED defaults, not approved.** Resolves part of D-021 once the owner approves. All numeric values below are placeholders for the owner to set, and should be **configurable per organization**, not hard-coded.

## Why

Members travel, get sick, or are injured, and ask to pause. Without a rule, staff improvise and the records become inconsistent. This is one of the most common requests in gym operations.

## Proposed model

A **freeze** pauses a membership for a period. The end date moves forward by the number of days frozen.

| Setting | Proposed default (placeholder) | Configurable |
|---|---|---|
| Freeze allowed | Yes, on monthly and longer plans | Per plan |
| Minimum freeze length | 7 days | Per organization |
| Maximum freeze total per membership term | 30 days | Per organization |
| Freeze fee | None | Per organization |
| Who can approve | Owner, Branch Manager | By permission |
| Back-dated freeze | Not allowed without Owner approval and a reason | Fixed |

## Behavior

- Status becomes `frozen` for the frozen period. No check-in is accepted (rejected with a clear message).
- On unfreeze (manual or automatic at the end date), the new expiry = original expiry + frozen days.
- Early unfreeze is allowed; only actual frozen days are added.
- Reminders for expiry are paused during freeze and recalculated after.
- A freeze does not create a refund or a payment. If a freeze fee applies, record it as a normal payment with its own reference.
- Every freeze, unfreeze and change records: who, when, reason, old and new expiry (audit).
- Frozen days do not count toward attendance or GymRank.

## Not covered (keep separate decisions)

- Proration for mid-term plan changes.
- Refunds on cancellation. See [[Payments and Finance]].
- Membership transfer between people.
- Daily or weekly passes (freeze not offered by default).

## Edge cases to decide

- Freeze across a branch transfer.
- Freeze when a member has a pending balance.
- Maximum number of separate freezes per term.

## Acceptance criteria

- Freezing 10 days on a membership expiring 30 June moves expiry to 10 July.
- Check-in during freeze is rejected and logged.
- Unfreezing after 4 of 10 days moves expiry by 4 days only.
- A staff user without the freeze permission cannot freeze.

## Related

[[Membership Management]] · [[Attendance Management]] · [[Reminders and Notifications]] · [[../10 - Decision Register/Open Decisions and Approval Log]]
