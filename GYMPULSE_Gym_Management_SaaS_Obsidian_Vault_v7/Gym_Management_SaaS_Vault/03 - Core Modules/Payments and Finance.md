---
title: Payments and Finance
type: module-spec
---

# Payments and Finance

## Separation of payment systems

There are two distinct financial domains:

1. Gym-to-member payments: money a gym collects from members.
2. SaaS subscription payments: money the platform collects from gym organizations.

Do not mix their records, permissions, or reporting.

## Gym finance capabilities

- Membership payments.
- Walk-in payments.
- Payment methods.
- Payment references.
- Receipts.
- Outstanding balances.
- Refunds.
- Expenses.
- Financial history.
- Daily/monthly revenue.
- Branch financial reports.

## Branch attribution and audit

Every payment, expense, refund, and adjustment must retain organization and originating branch.

Audit sensitive changes.

## Financial definitions

`Net Revenue = Gross Revenue - Refunds`

`Operating Profit = Net Revenue - Operating Expenses`

Distinguish gross revenue, refunds, net revenue, expenses, taxes/liabilities, and operating profit.

Do not call gross payment totals profit.

## Access

- Organization owner: consolidated finance for their own organization.
- Branch manager: scoped finance access.
- Independent franchise owner: private detailed finance.
- Parent organization: only approved summaries, royalty reports, and agreed KPIs.

## Payment gateway candidates

Evaluate Philippine options such as GCash-capable processors, Maya, cards, and online banking.

Never store raw card credentials.

## Unresolved accounting decisions

- Tax handling.
- Cash reconciliation.
- Payment settlement tracking.
- Partial payments.
- Discounts.
- Refund windows.
- Expense categories.
- Accounting exports.
- Revenue recognition period.
