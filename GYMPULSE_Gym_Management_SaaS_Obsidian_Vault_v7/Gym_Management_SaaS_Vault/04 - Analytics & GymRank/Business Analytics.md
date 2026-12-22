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

## Subscription-tiered Insights levels (M8)

`GET /api/v1/analytics/overview` derives `insightsLevel` from the organization's active subscription entitlements while always computing `valueReport` (`renewalsRecoveredThisMonth`, `recoveredRevenueCentavos`) and preserving CSV export (`GET /api/v1/analytics/export`) on every plan:

- **`solo_value` (Solo Gym):** One-number Value Report showing renewals recovered this month plus basic today/month operational metrics.
- **`basic` (Multi-Branch):** Organization-wide and branch-level basic Insights, member totals, renewals/expirations, attendance summaries, basic revenue summaries, and full monthly Value Report.
- **`advanced` (Enterprise):** Full financial intelligence (gross/refunds/net revenue, operating expenses, operating profit), retention/churn, branch utilization, historical comparisons, and predictive estimates when sufficient data exists.

An explicit `overrideEntitlements.advanced_analytics === false` remains enforced with `403 FEATURE_NOT_ENTITLED`.

## Visibility

Same-organization owner/HQ can see authorized consolidated branch metrics.

Branch managers see assigned branches.

Independent organizations do not expose detailed analytics to parent organizations unless specifically authorized.
