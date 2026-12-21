---
title: Business Analytics
type: analytics-spec
---

# Business Analytics

Business analytics is private to the organization and distinct from GymRank.

## Member metrics

- Total registered members.
- New registrations by day/month/year.
- Active members.
- Expired members.
- Renewals.
- Inactive members.
- Retention.
- Growth.

## Attendance metrics

- Daily, weekly, monthly, yearly sessions.
- Unique visitors.
- Total sessions.
- Average daily visitors.
- Peak days and hours.
- Branch comparisons.

Unique visitors and total sessions are different metrics.

## Financial metrics

- Revenue.
- Expenses.
- Refunds.
- Outstanding balances.
- Operating profit.
- Branch revenue.
- Financial growth.

## Business metrics

- Acquisition.
- Retention.
- Renewal rate.
- Branch growth/performance.
- Revenue per active member.
- Attendance consistency.
- Package popularity.

## Historical correctness

Historical reporting must preserve events and snapshots.

Do not infer historical registrations or revenue solely from current member state.

Preserve acquisition date, renewal events, branch attribution, refund policy, and transfer history.

## Performance strategy

Use indexes, reporting tables, materialized views, and background aggregation where justified. Avoid repeated full-table scans for every dashboard request.

## Visibility

Same-organization owner/HQ can see authorized consolidated branch metrics.

Branch managers see assigned branches.

Independent organizations do not expose detailed analytics to parent organizations unless specifically authorized.
