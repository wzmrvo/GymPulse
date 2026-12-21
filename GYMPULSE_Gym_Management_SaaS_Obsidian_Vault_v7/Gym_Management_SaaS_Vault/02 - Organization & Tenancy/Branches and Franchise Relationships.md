---
title: Branches and Franchise Relationships
type: product-spec
---

# Branches and Franchise Relationships

## Same-organization branch workflow

1. Owner creates the organization and primary branch.
2. Owner submits a request to add a branch.
3. Organization administrator verifies that the branch belongs to the same business organization.
4. Branch is created under the existing organization.
5. Assign branch manager and staff.
6. Configure branch permissions, hours, address, and operational settings.
7. Branch records become available to organization-level reporting.

For an existing organization, branch applicants must not be able to attach themselves merely by searching an organization name. Require verified request and parent approval.

## Independent franchise workflow

1. Independent owner registers a separate Gym Organization.
2. The owner identifies the brand or franchise relationship if applicable.
3. The relationship is verified and approved.
4. Each organization keeps its own tenant and subscription.
5. Data sharing is configured explicitly.
6. Parent dashboard displays only authorized reports.

## Branch attribution

Every branch-specific record should preserve `branch_id`, including:

- Attendance.
- Payments.
- Refunds.
- Expenses.
- Membership transactions.
- Staff activity where relevant.
- Operational events.

Do not erase branch origin when aggregating organization-wide reports.

## Decisions still needed

- Branch approval evidence.
- Branch ownership verification.
- Branch transfer/sale process.
- Shared staff model.
- Branch quota and add-on policy.
- Whether a member may visit all branches or selected branches.
- Handling of a branch that changes ownership.
