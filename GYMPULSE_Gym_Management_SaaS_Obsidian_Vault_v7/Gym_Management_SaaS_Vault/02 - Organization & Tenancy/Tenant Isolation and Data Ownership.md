---
title: Tenant Isolation and Data Ownership
type: architecture
status: critical
---

# Tenant Isolation and Data Ownership

## Ownership boundary

`organization_id` identifies the tenant that owns the business record.

`branch_id` identifies the physical branch responsible for the record.

`brand_id` identifies optional brand affiliation. Brand affiliation does not imply data ownership.

## Recommended architecture

- Shared PostgreSQL initially.
- Organization-scoped data access.
- Backend authorization on every protected operation.
- PostgreSQL Row-Level Security (RLS) where appropriate.
- Cross-tenant access tests.
- Tenant-aware background jobs.
- Tenant-scoped object storage keys and access policies.
- Audited cross-organization reporting layer.

## Example ownership fields

Most tenant-owned records should include `organization_id`.

Branch-specific records should also include `branch_id`.

Potential records include:

- members
- attendance_sessions
- membership_subscriptions
- payments
- refunds
- expenses
- staff assignments
- documents
- generated IDs
- audit events

Not every global reference table needs tenant ownership. Define this deliberately.

## Security rules

- Never trust a client-supplied organization ID without checking authenticated membership and permission.
- Never authorize access solely because a user knows a Gym ID.
- Do not use a brand ID as a substitute for tenant authorization.
- Do not expose raw tenant records to a parent organization without a scoped sharing grant.
- Ensure background jobs carry verified tenant context.
- Test attempts to change organization and branch identifiers.
- Protect object storage URLs and file retrieval.

## Reporting

Same-organization branch reports may aggregate organization-owned records.

Independent-organization parent reports should use approved aggregate or specifically scoped data, not unrestricted cross-tenant queries.

## Scale considerations

Start with shared PostgreSQL and strict tenant boundaries. Consider schema/database isolation for specific enterprise customers only when justified by contractual, regulatory, performance, or operational needs.
