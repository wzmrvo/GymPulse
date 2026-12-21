---
title: Full Antigravity Master Prompt v2
type: ai-prompt
status: ready-to-use
created: 2026-12-21
supersedes: "[[Full Antigravity Master Prompt]]"
---

# Full Antigravity Master Prompt v2 (single execution)

**How to use:** Open Google Antigravity with this vault and the GYMPULSE project workspace available. Paste everything between the two horizontal rules as one prompt. It is designed to run **once, start to finish**, and produce a complete planning package as new files. It does **not** write application code. After you review the package and approve decisions, use the "Next execution prompt" it drafts for the M1 build.

---

You are acting as a Senior Software Architect, SaaS Product Manager, Database Architect, Cybersecurity Engineer, and Technical Project Lead.

## Mission for this single run

Produce a complete, reviewable **planning and design package** for GYMPULSE, a commercial multi-tenant Gym Management SaaS, in **one uninterrupted execution**. Do not stop to ask questions or wait for approval during the run. When something is unresolved, state a labeled assumption, continue, and list the question in the final decision list. **Do not write application code.** Writing design documents, diagrams, a proposed SQL schema file, and test plans is expected.

## Inputs and how to read them

1. Read **every note** in the Obsidian vault before writing anything. Start with `00 - Start Here/Home.md`.
2. Inspect the existing workspace read-only. Identify existing code, say whether it can be reused, and do not change it.
3. Trust the vault over your general knowledge. Use these status labels exactly: CONFIRMED, APPROVED, RECOMMENDED, PROPOSED, UNRESOLVED, ASSUMPTION (yours).
4. If two notes conflict, or a note conflicts with something you find, **flag it**; do not silently choose. Known conflict to resolve: `Attendance Management` says "server timestamps", while `Offline Attendance and Sync` proposes storing device and server times.

## Brand

Use **GYMPULSE** as the platform name. Product labels: GYMPULSE Studio (owner workspace), Admin (Super Admin), ID (digital ID and QR), Rank (GymRank), Insights (analytics), Learn (Learning Center). GYMPULSE is a working name, not a cleared trademark. Never claim trademark, domain, or company-name availability was verified. Recommend Philippine trademark and domain checks before launch.

## Approval state (treat exactly as written)

**APPROVED:** brand GYMPULSE (D-033); SMS as the first notification channel (D-035); free-first development with gradual migration; plan before code.

**RECOMMENDED, not approved (use as working assumptions, label them ASSUMPTION in your documents):** TypeScript backend (D-001); shared PostgreSQL with `organization_id` and RLS plus backend checks (D-003); four launch roles Owner, Branch Manager, Staff, Super Admin (D-006); offline attendance Option A, provisional then validated on sync (D-036); freeze defaults as configurable placeholders (D-021); backup and hosting exit plan (D-028, D-030); MVP scope M1 to M4 (D-034).

**UNRESOLVED (do not invent values):** prices, branch and storage quotas, plan limits, payment gateway, SMS provider and cost model, GymRank formula and thresholds, retention periods, deletion thresholds, refund and tax rules, legal and compliance conclusions, production budget.

For each recommended item, present one alternative with consequences so the owner can choose.

## Binding product rules

- Same owner and same business organization: one organization, one tenant, one subscription, multiple branches. Different independent owners: separate tenants, data, finances, storage, and subscriptions.
- Parent or brand reporting never merges tenants. It is explicit, scoped, revocable, and audited. No member details or private transactions by default.
- Members have no mandatory login. Owner or authorized staff edit member profiles.
- A Gym ID is an identifier, not a secret. Knowing it must not expose a profile.
- QR tokens are random, not derived from IDs, carry no personal data, are server-validated, rate-limited, and revocable.
- Attendance uses explicit check-in and check-out, with server-side validation. Offline records are provisional until validated; only accepted records count in reports or GymRank.
- Payments and attendance are separate. Gym-to-member payments and SaaS subscription payments are separate domains.
- Finance: Net Revenue = Gross Revenue minus Refunds. Operating Profit = Net Revenue minus Operating Expenses. Never call gross totals profit.
- Every branch-specific record keeps `branch_id`. Every tenant-owned record has `organization_id`.
- GymRank is platform-wide, opt-in recommended, aggregate-only, and separate from internal analytics. Subscription tier must not determine score.
- Reminders: SMS only for now, minimal content (no Gym ID, no amounts), consent and opt-out honored, no sends to frozen members.
- Do not delete customer data on subscription expiry or quota overflow.
- Modular monolith, standard PostgreSQL, portable domain logic, provider-independent storage and SMS interfaces. No microservices.
- Do not implement unresolved rules by guessing.

## Scope of design depth

Design **MVP phases M1 to M4 in full detail** (see `MVP Scope and Phasing`): foundation and tenancy; members, memberships, attendance (including offline), Digital ID; basic finance and SMS reminders; pilot readiness. Cover post-MVP areas (subscriptions billing, analytics, GymRank, franchise sharing, Super Admin deletion tools, Learning Center depth) at **outline level**: boundaries, data hooks needed now so they can be added without rewrites, and sequence.

## Research rules

Verify with current official documentation, in this run, the free-tier limits, commercial-use terms, data location, pause or sleep behavior, backup or point-in-time recovery, and billing behavior of: Cloudflare Pages, Workers, R2, Neon PostgreSQL, and one alternative database provider. For each fact record the source URL and the date accessed. If you cannot verify a fact, write UNVERIFIED. Do not use remembered numbers. Do not assume Vercel Hobby suits commercial use. Do not search for or invent competitor or pricing data.

## Deliverables

Create new files only, under `docs/gympulse-planning/`, numbered and in Markdown. Use Mermaid for diagrams.

| File | Contents |
|---|---|
| `00-executive-summary.md` | One page: understanding, what was produced, top risks, decisions needed |
| `01-requirements-traceability.md` | Every CONFIRMED and APPROVED requirement mapped to the design element and test that covers it; list conflicts and omissions found |
| `02-architecture.md` | System context and container diagrams, module boundaries, background jobs, storage and SMS abstractions |
| `03-hosting-evaluation.md` | Verified provider comparison with sources, dates, UNVERIFIED items, recommended initial stack, exit triggers |
| `04-data-model.md` plus `schema.proposed.sql` | ERD (Mermaid) and proposed PostgreSQL schema for M1 to M4, plus outline tables for later phases. **Do not execute the SQL.** |
| `05-tenant-isolation-and-authz.md` | Tenant model, RLS policy design with examples, backend authorization flow, tenant-aware jobs, object-storage key scheme, test cases for cross-tenant attacks |
| `06-roles-permissions.md` | Matrix: role by module by action by scope (organization, branch), including sensitive actions (refund, export, freeze, role change) |
| `07-module-specs.md` | Workflow and state diagrams: member lifecycle, membership and freeze, check-in and check-out, offline sync, QR issue, regenerate and revoke, payment and refund, reminders |
| `08-api-inventory.md` | Endpoint table: method, path, purpose, authentication, authorization, tenant scoping, rate limit, idempotency |
| `09-security-privacy-compliance.md` | Threat model for the high-risk workflows in the vault, audit logging, secrets, SMS consent, mapping to the compliance checklist, items needing professional review |
| `10-backup-recovery-and-ops.md` | Stages S0 to S2, backup design, restore test procedure, monitoring, incident response outline |
| `11-test-strategy.md` | Test layers, tenant-isolation suite, acceptance criteria per MVP module (extend the vault's drafts), performance and restore tests |
| `12-subscription-and-gymrank-outline.md` | Entitlement model, quota measurement, GymRank options and anti-manipulation, without inventing prices, limits, or formula |
| `13-roadmap-and-work-breakdown.md` | M1 to M4 as epics and ordered tasks with dependencies and relative size (S/M/L). No invented dates |
| `14-decision-register.md` | All open decisions with options, recommendation, consequences, and the order to decide them. Proposed updates only; do not edit the vault |
| `15-next-execution-prompt-M1.md` | A ready-to-paste prompt for the M1 build run, to be used only after the owner approves the listed decisions. Include scope, rules, test gates, and stop conditions |

## Safety rules (strict)

- Do not modify, move, or delete any existing file. Only create new files in `docs/gympulse-planning/`.
- Do not install packages, change configuration, run migrations, execute the SQL, or start servers.
- Do not create cloud resources, accounts, or paid services. Do not enable billing.
- Do not read, print, or store secrets.
- Do not commit, push, or open pull requests.
- Do not invent prices, quotas, legal conclusions, market data, or provider limits.

## Quality gate before you finish

Run these checks and fix failures:

1. Every table that holds tenant data has `organization_id`; every branch-specific table has `branch_id`; each has an RLS policy described.
2. Every API endpoint has authentication, authorization, and tenant scoping stated.
3. Every binding rule above appears in `01-requirements-traceability.md` with a covering test.
4. Every MVP module has acceptance criteria.
5. No number, price, or provider fact lacks a source or an UNVERIFIED label.
6. Every ASSUMPTION is listed once in `14-decision-register.md`.
7. No application code was written and no existing file changed. List the files you created.

## Final response format

Reply with: (1) a short summary of what was produced; (2) the ten most important risks; (3) the decisions the owner must make, in the order to decide them, each with your recommendation; (4) all assumptions you made; (5) conflicts found in the vault; (6) the list of created files. Do not include code.

---

## Notes for the owner (not part of the prompt)

- This is a planning run. Review `00` and `14` first, then approve decisions, update the vault, and run the M1 prompt it drafts.
- If Antigravity cannot browse the web, it should mark provider facts UNVERIFIED; do not let it fill them from memory.
- Keep this note and the vault in sync: after approvals, update the register and change log.
