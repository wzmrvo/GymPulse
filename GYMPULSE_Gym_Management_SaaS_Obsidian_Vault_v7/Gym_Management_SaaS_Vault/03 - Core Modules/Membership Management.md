---
title: Membership Management
type: module-spec
---

# Membership Management

## Membership durations

- Daily.
- Weekly.
- Monthly.
- Quarterly.
- Annual.
- Custom duration.

## Capabilities

- Create plans.
- Assign plans.
- Activate membership.
- Renew membership.
- Track expiration.
- View membership history.
- Track status.
- Send expiration and renewal reminders.

## Branch access

A membership may allow:

- Single branch.
- Selected branches.
- All branches within the organization.

Backend validation must determine whether the member can access the branch where they are checking in.

Cross-organization franchise access is not automatic and requires an explicit agreement.

## Related notes

- [[Membership Freeze and Hold Rules]] (proposed defaults for freeze/hold)
- [[Reminders and Notifications]] (SMS is the approved first channel)

## Open decisions

- Whether membership validity uses calendar periods or exact duration.
- Grace periods.
- Freeze/hold rules.
- Early renewal behavior.
- Proration.
- Transfer rules.
- Refund policy.
- Cross-branch pricing and access.
