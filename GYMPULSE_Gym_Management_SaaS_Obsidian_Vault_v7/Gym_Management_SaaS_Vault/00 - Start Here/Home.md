---
title: Gym Management SaaS Vault
type: dashboard
status: active
created: 2026-12-20
---

# Gym Management SaaS

> [!important] Project principle
> **Build for the future. Spend for the present.**
>
> Build the real product on a maintainable, portable architecture. Use free resources while developing and validating. Upgrade infrastructure gradually when actual usage, reliability requirements, and revenue justify it.

## Project status

- **Current stage:** Product planning and architecture definition.
- **Implementation status:** Not yet authorized by the planning baseline. Do not start coding until requirements and architecture checkpoints are reviewed.
- **Hosting direction:** Free-first, gradual transition to production-grade infrastructure.
- **Product type:** Multi-tenant Gym Management and Business Operations SaaS.
- **Primary market starting point:** Independent gyms and gym businesses, with a path to franchise networks and international organizations.

## Navigate the vault

### Product strategy
- [[01 - Product Strategy/Product Vision and Scope]]
- [[01 - Product Strategy/Target Customers and Business Model]]
- [[01 - Product Strategy/Confirmed Requirements vs Proposals]]
- [[01 - Product Strategy/MVP Scope and Phasing]]
- [[01 - Product Strategy/Market and Pricing Research Plan]]

### Organization and tenancy
- [[02 - Organization & Tenancy/Ownership and Organization Model]]
- [[02 - Organization & Tenancy/Branches and Franchise Relationships]]
- [[02 - Organization & Tenancy/Tenant Isolation and Data Ownership]]
- [[02 - Organization & Tenancy/Roles and Permissions]]

### Core modules
- [[03 - Core Modules/Member Management and Identity]]
- [[03 - Core Modules/Digital Gym ID and QR]]
- [[03 - Core Modules/Attendance Management]]
- [[03 - Core Modules/Membership Management]]
- [[03 - Core Modules/Payments and Finance]]
- [[03 - Core Modules/Gym Owner Portal]]
- [[03 - Core Modules/Learning Center and Help Center]]
- [[03 - Core Modules/Offline Attendance and Sync]]
- [[03 - Core Modules/Membership Freeze and Hold Rules]]
- [[03 - Core Modules/Reminders and Notifications]]

### Analytics and competition
- [[04 - Analytics & GymRank/Business Analytics]]
- [[04 - Analytics & GymRank/GymRank Platform Competition]]

### Monetization and administration
- [[05 - Monetization/Subscription Model]]
- [[05 - Monetization/Trial and Subscription Lifecycle]]
- [[05 - Monetization/Subscription Plan and Scope]]
- [[05 - Monetization/Subscription Pricing Proposal PHP]]
- [[06 - Platform Administration/Super Admin Platform]]
- [[06 - Platform Administration/Storage Control and Permanent Deletion]]

### Architecture and delivery
- [[07 - Architecture & Infrastructure/Technology Architecture]]
- [[07 - Architecture & Infrastructure/Free First Hosting and Migration Strategy]]
- [[07 - Architecture & Infrastructure/Scalability Roadmap]]
- [[07 - Architecture & Infrastructure/Backup Restore and Hosting Exit Plan]]
- [[08 - Security & Privacy/Philippine Compliance Checklist]]
- [[08 - Security & Privacy/Security Privacy and Compliance]]
- [[09 - Delivery & Governance/Development Roadmap]]
- [[09 - Delivery & Governance/Antigravity Master Prompt Instructions]]
- [[09 - Delivery & Governance/Full Antigravity Master Prompt v2]]
- [[09 - Delivery & Governance/Full Antigravity Master Prompt v3 Self-Contained]]
- [[10 - Decision Register/Open Decisions and Approval Log]]
- [[10 - Decision Register/Recommended Decisions Batch 1]]
- [[99 - Archive & Change Log/Change Log]]

### UI and UX design
- [[11 - UI & UX Design/UI UX Master Plan]]
- [[11 - UI & UX Design/Design System Spec]]
- [[11 - UI & UX Design/Screen Specs MVP]]
- [[11 - UI & UX Design/Frontend Implementation Handoff]]

## Status legend

- **Confirmed:** Explicitly requested or corrected by the product owner.
- **Recommended:** Architectural/product recommendation, not yet approved as a final implementation decision.
- **Proposed:** Candidate feature, rule, plan, or approach.
- **Unresolved:** Requires a decision before implementation or before the affected module is finalized.

## Non-negotiable project constraints

1. Do not treat a different owner as a branch of the same tenant.
2. Same owner and same business organization share one organization and subscription.
3. Different independent owners have separate tenants and subscriptions.
4. Parent reporting never automatically merges ownership or grants unrestricted data access.
5. Members do not have mandatory login accounts or passwords in the initial product model.
6. Gym ID is an identifier, not an authentication secret.
7. Knowing another person's Gym ID must not expose that member's profile.
8. Member profile editing is controlled by the gym owner and authorized staff.
9. GymRank is a platform-wide gym-versus-gym feature, separate from internal branch analytics.
10. Do not delete important customer data because a subscription expires or storage quota is exceeded.
11. Free-first hosting must not create an architecture that requires an expensive rewrite later.
12. Do not start implementation or paid infrastructure changes without explicit approval.
