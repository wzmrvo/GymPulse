---
title: Ownership and Organization Model
type: architecture
status: critical
---

# Ownership and Organization Model

> [!important] Core rule
> **Same owner = same organization and shared subscription. Different independent owners = separate organizations and separate subscriptions.**

## Case A: Same owner / same business organization

Example: One owner operates three branches.

```text
Gym Organization (tenant and subscription owner)
├── Main / Primary Branch
├── Branch 2
└── Branch 3
```

Requirements:

- One organization tenant.
- One organization subscription.
- Shared organization-owned member and business data.
- Centralized dashboard, analytics, finance, staff, and branch administration.
- Branch-specific permissions.
- Every attendance and financial transaction retains its originating branch ID.
- Additional branches may consume included quota or require an add-on/upgrade.
- Expansion must not require a new account or migration to a new tenant.

The Main Branch is a designated physical location. It does not own the other branches. The organization owns all branches.

## Case B: Different independent owners

Example: Independently owned franchise locations under one brand.

```text
Brand / Parent Reporting Organization
       │
       ├── Relationship + approved sharing ── Independent Gym Org A
       ├── Relationship + approved sharing ── Independent Gym Org B
       └── Relationship + approved sharing ── Independent Gym Org C
```

Each independent organization has:

- Its own tenant.
- Its own subscription.
- Its own member database.
- Its own staff and permissions.
- Its own attendance records.
- Its own financial records.
- Its own storage allocation.
- Its own data ownership.

A parent/brand organization may receive only specifically authorized data, such as aggregate KPIs, agreed revenue summaries, or royalty reports.

## Parent reporting is not tenant merging

Parent reporting must not:

- Merge member databases.
- Merge subscriptions.
- Transfer data ownership.
- Grant unrestricted access.
- Expose individual member details by default.
- Expose detailed private transactions by default.

Cross-organization reporting must be explicit, scoped, revocable, and audited.

## Recommended data model

- `organizations`
- `branches`
- `brands`
- `organization_relationships`
- `data_sharing_permissions`
- `subscriptions`
- `organization_users` or equivalent membership table

Potential organization relationship types:

- parent_company
- brand
- franchise
- licensee
- management
- reporting

These exact relationship types remain subject to modeling and approval.

## Important edge cases

- Company-owned franchise location: determine whether it belongs in the same tenant or a separately managed tenant based on legal/business ownership and operational requirements.
- Franchisee with multiple locations: one tenant if those locations belong to the same franchisee business organization.
- Brand operator changes: define ownership transfer and data custody.
- Branch sale: define transfer of branch records and member relationships.
- Shared staff: support explicitly scoped multi-organization access without merging tenants.
