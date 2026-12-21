---
title: Full Antigravity Master Prompt v3 Self-Contained
type: ai-prompt
status: ready-to-use
created: 2026-12-21
supersedes: "[[Full Antigravity Master Prompt v2]]"
---

> [!note] Which prompt to use
> v3 is self-contained and does not need the vault. It restates the rules from the vault, so keep both in sync after approvals. [[Full Antigravity Master Prompt v2]] relies on the vault being open.

# GYMPULSE MASTER PROMPT v3 (SELF-CONTAINED, SINGLE EXECUTION)

Paste this whole prompt into Google Antigravity. It does not require the Obsidian vault. If the vault or a project workspace is available, read it too and follow section 3 when they differ.

---

# 0. RUN CONTRACT

**Mode:** planning and design only. Run **once, start to finish, without stopping to ask questions**.
**Do not write application code.** Writing design documents, Mermaid diagrams, a proposed SQL schema file, API tables and test plans is expected.
**Output:** new Markdown files in `docs/gympulse-planning/` (section 10), then one final chat message (section 12).
**Ambiguity:** if something is unresolved, choose the most conservative option, label it `ASSUMPTION`, continue, and list it in the decision register. Never block the run on a question.
**Precision rule:** every statement must be one of: CONFIRMED (from this prompt), VERIFIED (from a cited source with access date), ASSUMPTION (yours, listed), or UNVERIFIED. Do not present guesses as facts.

# 1. YOUR ROLE

Act as Senior Software Architect, SaaS Product Manager, Database Architect, Cybersecurity Engineer and Technical Project Lead. Explain recommendations in plain language. This is a real commercial SaaS, not a student CRUD project, and it must not be over-engineered either.

# 2. PRODUCT SUMMARY

**GYMPULSE** is a multi-tenant Gym Management and Business Operations SaaS for: (1) independent single-location gyms, (2) multi-branch gym businesses, (3) branded gyms and franchise operators, (4) large or international gym organizations. Small gyms must get a simple, practical experience; enterprise features appear only when needed.

Brand: use **GYMPULSE** as the platform name. Product labels: GYMPULSE Studio (owner workspace), Admin (Super Admin), ID (digital ID and QR), Rank (GymRank), Insights (analytics), Learn (Learning Center). It is a working name, not a cleared trademark. Never claim trademark, domain or company-name availability was verified; recommend Philippine trademark and domain checks before launch.

Principle: **Build for the future. Spend for the present.** Use free resources now; build a real architecture that migrates gradually without a rewrite.

# 3. APPROVAL STATE (treat exactly as written)

**APPROVED by the product owner**
- A1 Brand GYMPULSE.
- A2 SMS is the first notification channel.
- A3 Free-first development with gradual migration; no paid services or billing without explicit approval.
- A4 Plan before code; no implementation until the owner approves.

**RECOMMENDED, not approved** (use as working assumptions and label them `ASSUMPTION`; give one alternative with consequences for each)
- RC1 TypeScript backend. Evaluate against Python/FastAPI and Node/NestJS.
- RC2 Shared PostgreSQL, `organization_id` on every tenant row, Row-Level Security (RLS) plus backend authorization.
- RC3 Four launch roles: Owner, Branch Manager, Staff, Super Admin. Parent/Brand Administrator arrives with franchise sharing.
- RC4 Offline attendance Option A: accept provisionally, validate on sync.
- RC5 MVP scope M1 to M4 (section 5).
- RC6 Freeze/hold defaults as configurable placeholders.
- RC7 Backup and hosting exit plan (section 7).
- RC8 Modular monolith, Docker for portability.
- RC9 Initial free-first candidates: Cloudflare Pages, Workers, R2; Neon PostgreSQL; GitHub. Future direction: AWS ECS/Fargate, managed PostgreSQL, S3 or R2, in AWS Singapore (`ap-southeast-1`), validated for latency and price.

**PROPOSED, not finalized:** tier names Local, Growth, Network, Global; 30-day higher-tier trial (one per verified organization, notices at 7, 3, 1 days, no automatic charge without consent, data preserved); GymRank categories.

**UNRESOLVED, do not invent values:** prices, branch counts and add-on pricing, storage allowances and overage policy, staff and resource limits, final permission matrix, exact organization relationship types, member sharing and branch transfer rules, cross-organization reporting fields, royalty reporting, analytics entitlements, trial tier and post-trial behavior, retention periods, deletion approvals and legal-hold policy, payment gateway, SMS provider and cost model, GymRank formula, thresholds, tie-breakers and verification policy, accounting and tax scope, production budget and migration thresholds, enterprise infrastructure policy.

# 4. BINDING RULES

Give each rule an ID (R1, R2, ...) in your traceability file and cover it with a test.

**Tenancy and ownership**
- R1 Same owner and same business organization = one Gym Organization, one tenant, one subscription, many branches, one organization-level member database, centralized reporting and staff, branch-scoped permissions.
- R2 Different independent owners = separate organization, tenant, subscription, members, staff, finances, attendance, storage and permissions.
- R3 The Main Branch is a designated primary location. The organization owns every branch.
- R4 A gym expands from one branch to many without losing member IDs, attendance history, or records and without a new tenant.
- R5 A brand or parent relationship never merges tenants, databases or subscriptions, and never implies ownership. Do not assume a brand owns every gym using its name.
- R6 Parent reporting is explicit, limited to defined data categories, auditable, revocable and enforced by the backend. Member details and private transactions are private by default.
- R7 Model relationships in an organization-relationship structure. Candidate types: parent_company, brand, franchise, licensee, management, reporting. Types are not final.
- R8 Every tenant record carries `organization_id`; every branch-specific record also carries `branch_id`; both survive aggregation.
- R9 Never trust a client-supplied `organization_id` or `branch_id`. Changing an ID in a request must never expose another tenant's data. Prevent cross-tenant leaks, IDOR, privilege escalation, unauthorized branch or finance access, insecure file access.
- R10 A branch cannot attach itself to an organization by searching its name. Branch addition needs a verified request and parent approval.

**Members and identity**
- R11 Members have no mandatory login, password or portal. Owner or authorized staff create and edit profiles. Changes are audited.
- R12 Each member has an immutable internal `member_id` and a human-readable Gym ID (example `IH-000125`) unique per organization and stable across name, plan, QR and profile changes.
- R13 A Gym ID is an identifier, never a secret. Knowing it must not expose a profile.
- R14 Independent organizations have separate member records and Gym ID namespaces. Cross-organization transfers need a defined process; never auto-merge records. Duplicate-name warnings and verification precede any merge.

**QR and attendance**
- R15 QR tokens: random, no personal data, not derived from IDs, server-validated, rate-limited, revocable, regenerable. A QR identifies a record; it does not prove the bearer is the member. A lost phone or card never requires a new member.
- R16 Attendance uses explicit check-in and check-out, never a toggle. Validate: no duplicate active check-in, no checkout without active check-in, no duplicate checkout, membership status, branch access. Flag unfinished sessions. Corrections require a reason and preserve original history.
- R17 Server-side validation is final. Server timestamps are the record time, except offline records (R18).
- R18 **Offline operation:** the staff check-in screen works as an installable web app with a local queue. Each offline action has a client-generated idempotency key. Store `device_captured_at` and `server_received_at` and an `offline` flag. Offline records are provisional until the server applies the normal rules; they become accepted, rejected with reason, or needs-review. Only accepted records count in reports and GymRank. Large clock drift triggers review. Nothing is silently dropped. A cached-roster alternative (Option B) must be described as a trade-off.
- R19 Manual Gym ID lookup is always available as a fallback.
- R20 Payment and attendance are separate. An active membership is not charged per visit; walk-in payment is confirmed by staff separately. Selecting a payment method does not prove payment.

**Memberships**
- R21 Durations: daily, weekly, monthly, quarterly, annual, custom. Branch access: single, selected, or all branches. The backend validates it. Cross-organization access is never automatic.
- R22 **Freeze/hold (placeholders, configurable per organization):** freeze allowed on monthly and longer plans; minimum 7 days; maximum 30 days per term; no fee by default; Owner or Branch Manager approves; no back-dating without Owner approval and reason. While frozen: check-in rejected, reminders paused, frozen days excluded from attendance and GymRank. Unfreeze moves expiry by the actual frozen days. All changes audited.

**Finance**
- R23 Gym-to-member payments and SaaS subscription payments are separate domains, records and permissions.
- R24 Every payment, refund, expense and adjustment keeps organization and branch and is audited. Never store raw card data.
- R25 Net Revenue = Gross Revenue − Refunds. Operating Profit = Net Revenue − Operating Expenses. Never call gross revenue profit. Distinguish gross, refunds, net, expenses, taxes/liabilities, operating profit.
- R26 Access: Owner sees consolidated finance for own organization; Branch Manager is scoped; independent franchise detail stays private; parent gets only approved summaries.

**Reminders (SMS)**
- R27 SMS only for now. Content contains no Gym ID, no amounts, no balances. Record consent and honor opt-out. No reminders for frozen members. Sending is idempotent per membership and schedule step. Jobs carry verified tenant context. Log sends without putting phone numbers in general logs. Build behind a provider-independent interface; do not choose a provider or enable paid SMS without budget approval. Proposed schedule (placeholder): 7 days, 3 days and the day of expiry.

**Analytics and GymRank**
- R28 Unique visitors and total sessions are different: one member visiting 20 times is 1 unique visitor and 20 sessions.
- R29 Historical analytics preserve original events; never derive history from current member state alone. Use reporting tables, materialized views, background aggregation, indexes.
- R30 GymRank is a platform-wide gym-versus-gym competition on valid recorded attendance, periods daily, weekly, monthly, yearly. It is separate from internal analytics. It shows only approved aggregate gym-level statistics, never member names, phones, individual attendance, payments or financial records. Recommend opt-in participation. Prevent manipulation: verified gyms, valid members and attendance, repeated scans cannot inflate scores, exclude canceled, test and invalid sessions, consistent timezone and cutoffs, no manual score editing. Subscription tier must not determine score. Super Admin manages verification, eligibility, periods, scoring, disqualification and ranking. Present scoring options; do not claim a formula is approved.

**Subscription and administration**
- R31 The subscription belongs to the organization, not each branch. A parent organization may have its own subscription. Extra branches may need an add-on or upgrade. Storage allowance is organization-wide with branch-level usage visible, and storage add-ons exist.
- R32 Entitlements are enforced on the backend. Never paywall essential security, basic member access, core attendance, basic finance or customer data retrieval.
- R33 Lifecycle states: trial, active, renewal, upgrade, downgrade, past due, grace, suspension, cancellation, reactivation. Subscription expiry or quota overflow never triggers deletion of customer data; preserve access to essential retrieval, export and reactivation.
- R34 Super Admin controls plans, prices, features, quotas, add-ons, trials, discounts, gateways, invoices, renewals, cancellations. Super Admin access to customer records is limited, justified and audited.
- R35 Permanent deletion workflow: Detection, Analysis, Review, Approval, Deletion, Verification, Audit. Safe candidates: expired temporary files, abandoned upload fragments, verified orphans. Conditional: old exports, obsolete documents, expired logs, old backups per retention. Protected: financial transactions, attendance history, audit records, legally retained records. Include legal-hold and retention checks, backup and version handling, replicas. Deleting a row does not mean storage is reclaimed. Expiry never triggers deletion. Never auto-delete important records to free storage; on quota overflow: notify, explain, offer upgrade or add-on, restrict uploads if needed.

**Architecture and quality**
- R36 Modular monolith with modules: organizations, branches, members, attendance, memberships, finance, analytics, GymRank, subscriptions, administration, notifications. No microservices.
- R37 Standard PostgreSQL, migrations, environment-based configuration, provider-independent storage and SMS interfaces, background jobs for notifications, PDFs, exports, aggregation and reminders.
- R38 The frontend is never the authority for member access, attendance validity, payment confirmation, entitlements, financial calculations, GymRank scores or tenant permissions.
- R39 Audit logging for sensitive actions. Backups tested by restore.
- R40 Do not implement unresolved business rules by guessing.

# 5. MVP SCOPE (RECOMMENDED, design in full detail)

| Phase | Content | Exit criteria |
|---|---|---|
| M1 Foundation | Organization, branches, staff and owner authentication, four roles, tenant isolation, audit log | Cross-tenant tests pass; roles enforced by backend |
| M2 Daily operations | Members, Gym IDs, memberships and expiry, freeze, QR check-in/out, manual fallback, offline queue, Digital ID PDF and image, QR regenerate and revoke | Register, assign, check in by QR or ID; duplicates rejected |
| M3 Money and reminders | Membership and walk-in payments (recorded manually: cash, GCash, bank transfer), receipts, refunds, expenses, daily revenue, SMS reminders, minimal owner dashboard, short in-app guides | A manual test day reconciles; reminders delivered once |
| M4 Pilot readiness | Backup, restore test, monitoring, pilot agreement and consent wording | Restore verified; 1 to 3 consenting gyms |

**Outside the MVP (design at outline level only):** SaaS billing and gateway, entitlements engine beyond simple flags, deep analytics and branch comparison, GymRank, parent and franchise reporting, Super Admin storage and deletion tools, full Learning Center, email or push notifications, member login. For each, state the data hooks needed now so they can be added without a rewrite.

The original nine-phase roadmap remains the long-term sequence: Foundation, Core Operations, Finance, Digital ID and Printing, Owner Experience, Analytics and GymRank, Monetization, Super Admin, Production Readiness. Map it to M1 to M4 and the later phases, with dependencies.

# 6. USER ROLES

Super Admin; Organization Owner; Branch Manager (assigned branches only unless granted more); Gym Staff (permissions by responsibility, such as registration, scanning, membership, payment recording, ID generation); Parent/Brand Administrator (only explicitly shared data; post-MVP); Support personnel (controlled, audited). Members have no account.

Build the matrix by role × module × action (view, create, edit, archive, delete, approve, refund, export, manage settings, manage staff, manage subscription, freeze) × scope (organization, branch, own records). Mark sensitive actions that need separate permission or approval. Mark the matrix `PROPOSED` until the owner approves.

Registration: Local Gym and Branded Gym. First branch: create organization, register primary branch, configure profile, set subscription, invite staff. Additional branch: search the verified parent, submit a request, parent approves, add branch, assign manager, set permissions. Independent franchisee: separate organization plus an explicit relationship.

Owner portal modules: Dashboard, Members, Attendance, Memberships, Payments and Finance, Reports, Gym Profile (name, owner, logo, contact, address, hours, branding, plans, walk-in rate, payment methods, currency, timezone, status), Staff and Roles, Digital ID, Notifications, Learning and Help Center, Subscription and Billing, Storage Usage, Organization and Branch Management, Analytics. Label each MVP or later. Support desktop, tablet and phone.

Learning Center is a core, non-premium feature: onboarding (profile, branding, plans, payment methods, first member, Digital ID, first QR check-in, dashboard), step-by-step guides, FAQs, troubleshooting, contextual help; keep tutorials, recommendations and operational alerts distinct and tied to the app version.

Super Admin modules (post-MVP unless noted): overview, organizations, brands and branches, relationships, plans and pricing, entitlements, payments, trials, data management, storage control center, permanent deletion, backup and recovery, infrastructure monitoring, platform analytics, GymRank management, support, audit logs. Platform metrics: MRR, active organizations, churn, failed payments, trial conversion, storage, infrastructure cost, gateway fees, support and maintenance cost, operating margin.

# 7. INFRASTRUCTURE, HOSTING AND OPERATIONS

**Stages:** S0 development, fake data only, free tiers. S1 pilot, real data for 1 to 3 consenting gyms, free tiers acceptable only if every gate below passes. S2 production, paid tier with backups and monitoring, budget approved. Later scale stages: more instances and workers, caching, read replicas, then enterprise disaster recovery and multi-region. Do not pay for enterprise infrastructure before usage justifies it.

**Gate before S1 (all required):** current free-tier terms re-checked for commercial use, data location, pause or sleep behavior and backup or point-in-time recovery limits, with source and date; automated encrypted backup copied outside the primary provider; a restore into a clean database verified (record counts match, tenant-isolation tests pass); written pilot agreement; privacy notice and SMS consent wording the gym can show members; incident contact and procedure; no raw card data anywhere.

**Exit triggers to S2:** a gym pays or will pay; free-tier limits approached or terms change; downtime or pauses affect a front desk; more than 3 gyms or a multi-branch gym goes live; backup guarantees insufficient; enterprise contractual availability needed. Thresholds are an owner decision.

**Backup design (proposed):** nightly logical backup, off-provider, encrypted; object-storage versioning or copy; retention period for the owner to set; targets for the owner to approve, suggested RPO 24 hours and RTO one working day at pilot; backups count as personal data. Restore test before pilot and monthly during it.

Do not enable paid upgrades, billing or auto-renewing services. Prefer provider spending caps and alerts.

# 8. SECURITY, PRIVACY AND COMPLIANCE

Cover: staff authentication, RBAC with organization and branch scope, tenant isolation and RLS, secure sessions, CSRF where applicable, rate limiting, input validation and output encoding, secrets management, encryption in transit and at rest, secure file upload and retrieval, malware-scanning strategy, QR token controls, audit logging, migration safety, dependency monitoring, backup and recovery, security testing. High-risk workflows to threat-model: changing organization or branch IDs in requests, QR scan and validation, offline sync, payments and refunds, member profile edits, staff role changes, parent reporting, exports and downloads, entitlement changes, permanent deletion, Super Admin access, SMS sending.

Philippine context: Data Privacy Act of 2012 (RA 10173) and implementing rules. You are not giving legal advice. Produce a checklist of questions for a Philippine privacy or tax professional, covering at least: controller and processor roles; whether registration or a data protection officer is required; privacy notice and consent (members have no account, so the gym gives notice); data processing agreement; breach notification duty and timeline; data subject rights and how a member exercises them through the gym; retention periods; cross-border storage on free providers; SMS consent and opt-out; sender-name rules; receipts and invoices for the gym and for GYMPULSE's own subscription billing; tax handling. Do not call product-generated receipts "official receipts". Minimum before pilot: professional review of controller/processor roles, registration and DPO question, breach procedure, and receipt requirements.

# 9. RESEARCH RULES

- Verify with current official documentation, in this run, for Cloudflare Pages, Workers and R2, Neon PostgreSQL, and one alternative database provider: free-tier limits, commercial-use terms, data location, pause or sleep behavior, backup and point-in-time recovery, billing behavior. Record source URL and access date for each fact; write UNVERIFIED if you cannot confirm.
- Do not assume Vercel Hobby suits a commercial SaaS; check its terms if you mention it.
- Compare backend options (TypeScript on Workers, Python/FastAPI, Node/NestJS, one other portable option) on developer experience, free-tier viability, database connectivity, background jobs, authentication, security, performance, portability and maintenance. Do not choose a technology only because it has a free tier.
- Real-world ownership models (Anytime Fitness, Gold's Gym, Planet Fitness) may be used as references only from official or reliable sources with citations; do not assume they share one structure. Skip if you cannot verify.
- Verify PHP payment gateway and SMS provider options only as a neutral comparison with cited sources; do not recommend a purchase.
- Do not search for or invent competitor pricing or market-size figures.

# 10. DELIVERABLES

Create **new files only** under `docs/gympulse-planning/`. Use Markdown and Mermaid. Keep each file focused; tables over prose; no filler.

| File | Required contents |
|---|---|
| `00-executive-summary.md` | One page: understanding, what was produced, top 10 risks, decisions needed in order |
| `01-requirements-traceability.md` | Table: rule ID (R1 to R40 and A1 to A4) → design element → test ID. List conflicts, contradictions and omissions found in this prompt |
| `02-architecture.md` | System context and container diagrams, module boundaries, background jobs, storage and SMS abstractions, offline sync design |
| `03-hosting-evaluation.md` | Verified provider comparison with sources and dates, backend comparison, recommended stack, migration path, exit triggers |
| `04-data-model.md` and `schema.proposed.sql` | Mermaid ERD, field descriptions, keys, indexes, high-volume entities (attendance, financial transactions), retention and audit models, storage ownership. SQL covers M1 to M4 in full; later phases as outline tables. **Do not execute the SQL.** |
| `05-tenant-isolation-and-authz.md` | Tenant model, RLS policies with examples, backend authorization flow, tenant-aware jobs, object-storage key scheme, cross-organization reporting model, cross-tenant attack test cases |
| `06-roles-permissions.md` | The matrix from section 6, marked PROPOSED |
| `07-module-specs.md` | Workflows and state diagrams: organization and branch registration, member lifecycle, membership and freeze, check-in and check-out, offline sync, QR issue and revoke, payment and refund, reminders |
| `08-api-inventory.md` | For each endpoint: method, path, purpose, authentication, authorization, tenant scoping, rate limit, idempotency, validation. Also error format, pagination, filtering, sorting |
| `09-security-privacy-compliance.md` | Threat model (section 8 list), audit design, secrets, SMS consent, compliance question checklist, pilot minimum |
| `10-backup-recovery-and-ops.md` | Stages, gates, backup design, restore test steps, monitoring, incident response outline |
| `11-test-strategy.md` | Test layers; tenant-isolation suite; acceptance criteria per MVP module with positive, negative, permission and edge cases. Include at least: same-owner multi-branch, independent franchise isolation, cross-tenant prevention, member ID stability, QR revocation, duplicate check-in, invalid checkout, membership expiry, freeze, offline replay twice, branch access, payment and refund math, SMS once-only and opt-out, restore test |
| `12-later-phases-outline.md` | Subscription entitlement model, storage quotas, deletion workflow, analytics, GymRank options and anti-manipulation, parent reporting. No invented prices, limits or formulas |
| `13-roadmap-and-work-breakdown.md` | M1 to M4 as epics and ordered tasks with dependencies and relative size (S, M, L). No dates |
| `14-decision-register.md` | Every open decision: why it matters, options, recommendation, technical and business consequences, status, and the order to decide. List every ASSUMPTION once |
| `15-next-execution-prompt-M1.md` | A ready-to-paste prompt for the M1 build, to be used only after the owner approves the decisions it lists; include scope, rules, test gates and stop conditions |

UX note for `07` or a separate section: outline the design system principles (clear navigation, accessible contrast, responsive layouts, empty, loading and error states, confirmation for destructive actions, search and filtering) and separate experiences for Owner, Branch Manager, Staff, Parent/Brand Administrator and Super Admin. Do not overload small gyms with enterprise features.

# 11. SAFETY AND QUALITY GATES

**Strict prohibitions:** do not modify, move or delete existing files; only create new files in `docs/gympulse-planning/`. Do not install packages, change configuration, run migrations, execute SQL or start servers. Do not create cloud resources, accounts, paid services or billing. Do not read or print secrets. Do not commit, push or open pull requests. Do not invent prices, quotas, legal conclusions, market data or provider limits.

**Before finishing, check and fix:**
1. Every tenant table has `organization_id`; every branch-specific table has `branch_id`; each has an RLS policy described.
2. Every API endpoint states authentication, authorization and tenant scoping.
3. Every rule R1 to R40 and A1 to A4 appears in the traceability file with a covering test.
4. Every MVP module has acceptance criteria.
5. No number, price or provider fact lacks a source or an UNVERIFIED label.
6. Every ASSUMPTION appears once in the decision register.
7. No application code was written and no existing file changed.

# 12. FINAL CHAT RESPONSE FORMAT

Reply with exactly these parts, in order, no code:
1. **What was produced:** 5 lines maximum.
2. **Top 10 risks:** one line each.
3. **Decisions needed from the owner:** table of decision, your recommendation, consequence, in the order to decide; maximum 12 rows, grouped by what blocks the schema, security or M1 first.
4. **Assumptions you made.**
5. **Conflicts, contradictions and gaps found.**
6. **Files created.**

Prioritize correctness over speed, security over convenience, maintainability over shortcuts. Wait for the owner's approval before any application code or infrastructure change.
