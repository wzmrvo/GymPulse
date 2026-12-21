---
title: Confirmed Requirements vs Proposals
type: governance
---

# Confirmed Requirements vs Proposals

This note prevents recommendations from accidentally becoming requirements.

## Confirmed by the product owner

- Product is a Gym Management SaaS, not just an attendance tracker.
- Must support local independent gyms and larger multi-branch/franchise organizations.
- Same owner and same business organization: one organization, multiple branches, one shared subscription.
- Different independent owners: separate organizations/tenants and separate subscriptions.
- Parent or brand reporting may exist only through explicit, scoped, auditable sharing.
- Member profile editing is for gym owner/authorized staff, not the member.
- Initial member model does not require member passwords or direct member login.
- Knowing a Gym ID must not expose another member's profile.
- Gym owner can provide a member's personal QR/Gym ID as PDF, screenshot, or printed ID.
- GymRank is a core concept and must not be forgotten.
- GymRank is a platform-wide competition between gyms based on valid recorded attendance/activity.
- GymRank periods include daily, weekly, monthly, yearly.
- Owner guidance/tutorials are required.
- Start with free resources and transition gradually to more capable paid infrastructure.
- Do not spend on hosting now; avoid paid services and surprise bills.
- Build for intended long-term scale while deploying according to current budget.
- Product planning and architecture should precede implementation.

## Recommended, not yet final

- PostgreSQL as primary database.
- Row-Level Security plus backend authorization.
- Modular monolith.
- Cloudflare Pages/Workers, Neon PostgreSQL, R2 as initial free-first candidates.
- AWS ECS/Fargate and managed PostgreSQL as a possible long-term direction.
- Cloudflare for DNS/CDN/security.
- Docker for portability.
- Organization-level member identity shared across same-owner branches.
- One shared member Gym ID namespace within an organization.
- Materialized views/reporting tables for analytics.

## Proposed, not finalized

- Plan names: Local, Growth, Network, Global.
- Thirty-day higher-tier trial.
- GymRank categories and scoring dimensions.
- Branch quotas, storage allowances, staff limits, prices, add-ons.
- Exact parent reporting fields.
- Exact organization relationship types.
- Specific hosting vendor combination and regional deployment.
- Payment gateway provider.
- Data retention periods and deletion approval thresholds.

## Unresolved

See [[../10 - Decision Register/Open Decisions and Approval Log]].
