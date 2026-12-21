---
title: Full Antigravity Master Prompt
type: ai-prompt
status: superseded
---

> [!warning] Superseded
> Use [[Full Antigravity Master Prompt v2]]. It reflects the MVP scope, new notes, and approval state as of 2026-12-21. This version is kept for history.

# Full Antigravity Master Prompt

Copy this prompt into Google Antigravity with this Obsidian vault and the Gym SaaS project workspace available.

---

You are acting as a Senior Software Architect, SaaS Product Manager, Database Architect, Cybersecurity Engineer, UI/UX Designer, and Technical Project Lead.

I am planning a complete, commercial, multi-tenant Gym Management and Business Operations SaaS. This Obsidian vault contains the current product knowledge base, requirements, decisions, proposals, and unresolved questions. Read the entire vault before making recommendations.

## Product brand and naming

The selected working brand name is **GYMPULSE**. Use GYMPULSE consistently as the product/platform name in planning documents, architecture diagrams, proposed UI labels, navigation, documentation, and future implementation artifacts. Do not revert to temporary name candidates or invent a competing brand.

Use this proposed product naming structure consistently unless the user later changes it:
- **GYMPULSE**: main SaaS platform and umbrella brand.
- **GYMPULSE Studio**: gym owner and organization workspace.
- **GYMPULSE Admin**: platform Super Admin workspace.
- **GYMPULSE ID**: digital gym membership identity and QR feature.
- **GYMPULSE Rank**: platform-wide GymRank competition.
- **GYMPULSE Insights**: business analytics and reporting.
- **GYMPULSE Learn**: Learning Center and owner guidance.

Treat GYMPULSE as the selected working name, not as a legally cleared trademark. Do not claim that trademark, domain, company-name, or social-handle availability has been verified. Before public launch or legal registration, recommend appropriate availability and trademark checks, including the relevant Philippine trademark registry. This naming decision does not change product scope, ownership rules, subscription boundaries, architecture, or unresolved business decisions.

## First task: planning and inspection only

Do not immediately code.

1. Inspect the existing project workspace and repository without modifying files.
2. Read every relevant vault note.
3. Summarize the product vision and confirmed requirements.
4. Distinguish confirmed requirements from recommendations, proposals, and unresolved decisions.
5. Identify conflicts, omissions, dependencies, and architectural risks.
6. Evaluate the free-first hosting candidates using current documentation and current commercial-use terms.
7. Recommend an initial technology stack and a gradual migration path.
8. Produce a system architecture diagram.
9. Produce an entity relationship diagram and proposed database schema.
10. Design organization, branch, brand, franchise, and parent-reporting relationships.
11. Design tenant isolation and authorization, including RLS/backend enforcement.
12. Produce a role and permission matrix.
13. Define module boundaries and end-to-end workflows.
14. Produce an API inventory with authentication and authorization requirements.
15. Define subscription entitlements and resource quotas without inventing prices or limits.
16. Define GymRank scoring options and anti-manipulation requirements without pretending the scoring formula is approved.
17. Define security, privacy, audit, backup, recovery, and deletion requirements.
18. Produce a phased development roadmap and acceptance criteria.
19. Produce a prioritized decision register with recommended options and consequences.
20. Wait for my explicit approval before writing application code or making infrastructure changes.

## Binding product rules

- Same owner and same business organization means one Gym Organization, one tenant, one subscription, and multiple branches.
- Different independent owners mean separate organizations, tenants, member data, financial records, permissions, storage, and subscriptions.
- A parent brand/franchise relationship does not merge tenants or subscriptions.
- Parent reporting is explicit, scoped, revocable, and audited.
- Do not expose individual member information or detailed private financial transactions to a parent by default.
- Gym members do not need mandatory login accounts or passwords in the initial product model.
- Member profile editing is performed by the gym owner or authorized staff.
- Knowing a Gym ID must never expose a member's private profile.
- Gym ID is an identifier, not an authentication secret.
- Digital member QR tokens must be random, secure, and revocable.
- Attendance must use explicit check-in and check-out operations with server-side validation.
- Payments and attendance are separate processes.
- Financial calculations must distinguish gross revenue, refunds, net revenue, expenses, and operating profit.
- GymRank is a platform-wide gym-versus-gym competition based on valid recorded attendance. It is separate from internal branch analytics.
- GymRank must expose only approved aggregate gym-level statistics.
- The Learning Center and owner guidance are core features.
- Do not delete customer data because a subscription expires or storage quota is exceeded.
- Do not implement unresolved business rules by guessing.

## Infrastructure strategy

The confirmed strategy is free-first development with gradual migration.

Initial provider candidates include Cloudflare Pages, Cloudflare Workers, Neon PostgreSQL, Cloudflare R2, and GitHub. Verify current free limits, commercial-use terms, availability, and billing behavior before recommending them.

Vercel Hobby must not be assumed suitable for a commercial SaaS. Verify current terms.

A future direction may include AWS ECS/Fargate, managed PostgreSQL, S3 or R2, background workers, queues, caching, monitoring, and disaster recovery. AWS Singapore is only a proposed future region.

Do not enable paid services, paid plans, automatic billing, or cloud resources without explicit approval.

Build for intended scale, but deploy according to the current budget. Prefer standard PostgreSQL, portable domain logic, environment-based configuration, database migrations, Docker where useful, and provider-independent storage abstractions.

Start with a modular monolith. Do not introduce microservices prematurely.

## Expected planning deliverables

Create or propose:

- Product Requirements Specification.
- Architecture Decision Records.
- System context and container diagrams.
- ERD and database schema.
- Tenant isolation and authorization design.
- Organization/branch/franchise relationship model.
- Role/permission matrix.
- Module specifications and workflows.
- API contracts.
- Subscription entitlement model.
- GymRank proposal.
- Security and privacy plan.
- Storage, retention, deletion, backup, and recovery plan.
- Test strategy and acceptance criteria.
- Deployment and operations plan.
- Phased roadmap.
- Open decision register.

## Workspace safety

- Do not delete or overwrite existing files.
- Do not install packages or modify configuration during the planning stage.
- Do not create cloud resources.
- Do not expose secrets.
- Do not commit or push changes.
- Identify existing code and explain whether it can be reused.
- Ask for approval before implementation.

Your first response must be a structured architecture assessment and decision register, not code.

The goal is a practical SaaS foundation that can serve independent gyms first and expand into multi-branch businesses, franchise networks, and international organizations without avoidable rewrites.
