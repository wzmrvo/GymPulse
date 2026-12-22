---
title: Change Log
type: changelog
---

# Change Log

## 2026-12-22 — M8: Three-Tier Subscriptions, Pricing, Entitlements & Preview

Implemented the consolidated 3-tier subscription platform (**Solo Gym**, **Multi-Branch**, **Enterprise**; provisional pricing, full Super Admin authority to add/edit/archive any plan):

- **Database (`0011_subscriptions_three_tier_provisioning.sql` + grants):** Applied on Neon SG (`spring-band-15549061`). Extended `subscription_plans`, `organization_subscriptions` (9 lifecycle states incl. `preview` & `pending_payment`, `pricing_snapshot_json`, `price_locked_until`, `idempotency_key`), and `subscription_addons` (`sms_credits`, `annual_discount_eligible`). Migrated & archived legacy `local`/`growth`/`network`/`global` plans. Added append-only tenant-RLS table #32 **`subscription_history`** (`ENABLE + FORCE ROW LEVEL SECURITY`, `SELECT/INSERT` only for `gympulse_app`) and `public_subscription_catalog_get()`.
- **Shared & Backend:** Added 10-month annual billing, branch quote, monthly-to-annual credit, and mid-cycle annual branch proration helpers (`packages/shared/src/domain-math.ts`). Added `GET /api/v1/public/plans`, idempotent `preview` registration (`registrationKey`), `PATCH /api/v1/subscription/selection`, `POST /api/v1/subscription/submit-payment-request`, `PATCH /api/v1/admin/subscriptions/plans/:id/status`, and `POST /api/v1/admin/subscriptions/organizations/:orgId/activate`. Gated `POST /branches/:id/transfer-members` and derived `insightsLevel` (`solo_value` / `basic` / `advanced`) + `valueReport` while keeping CSV export & post-expiry reads open on all plans.
- **Frontend:** Added `/pricing` (`PublicPricingPreviewPage.tsx`) with dynamic branch calculator & labeled Demo Studio preview; updated `RegisterGymPage.tsx`, `SubscriptionPage.tsx`, `Layout.tsx` (preview/pending banner), `App.tsx`, `LoginPage.tsx`, `PublicGymDirectoryPage.tsx`, and upgraded `AdminSubscriptionsPage.tsx` (3 tabs: Plans & Organizations w/ Add New Plan + Archive/Restore + Confirm & Activate modal; Add-Ons & Discounts; Feature Matrix).
- **Verified:** `pnpm typecheck` (shared, api Node+Worker, web), `pnpm lint:boundaries` (11 modules, 0 violations), `pnpm test:unit` (22/22), `pnpm test:rls` (M1–M7: 6/6 files, 33/33 tests incl. 32/32 FORCE-RLS tables; M8: 6/6 tests), `pnpm build` (exit 0), and `http://localhost:5173/api/v1/health` (HTTP 200, `db: connected`).
- **Open / Provisional:** Final commercial sign-off for PHP prices, extra-branch rates, exact Multi-Branch custom role limits, mid-year downgrade/annual refund rules, and optional audit-log retention window filtering in `audit.routes.ts`.

## 2026-12-22 (pricing)

Added [[../05 - Monetization/Subscription Pricing Proposal PHP]]: proposed peso prices per tier (Local P1,290, Growth P2,490, Network P5,990, Enterprise from P21,590), add-ons, what each plan contains, retention levers, unit economics, risks. Checked against G1 to G7. Added D-043 to D-047. Status: awaiting owner approval and owner interviews.

## 2026-12-22 — Subscription plan and scope

Added [[../05 - Monetization/Subscription Plan and Scope]] from the owner's notes: one subscription per organization, tier set by ownership and scale (not brand), price = base + branch fees + add-ons. Tier name Global replaced by Enterprise (D-008, proposed). Added price guard rules G1 to G7, scope stages, and a read-only comparison with the GitHub repo (7 gaps). Added D-042. No prices set. Status: awaiting owner approval.

## 2026-12-21 — UI and UX master plan

Added folder `11 - UI & UX Design`: [[../11 - UI & UX Design/UI UX Master Plan]], [[../11 - UI & UX Design/Design System Spec]], [[../11 - UI & UX Design/Screen Specs MVP]], [[../11 - UI & UX Design/Frontend Implementation Handoff]]. Added D-038 to D-041 (all recommended or proposed, none approved). Working palette contrast-checked. Status: awaiting owner review and owner testing of clickable mockups.

## 2026-12-21 — Antigravity master prompt v3 (self-contained)

Rewrote the original long master prompt as [[../09 - Delivery & Governance/Full Antigravity Master Prompt v3 Self-Contained]]: single-execution run contract, approval state, numbered binding rules R1 to R40 for traceability, MVP scope, offline, freeze, SMS and compliance additions, research citation rules, exact file deliverables and final-response format. Does not need the vault. Status: ready to use; planning only, no code.

## 2026-12-21 — Antigravity master prompt v2

Added [[../09 - Delivery & Governance/Full Antigravity Master Prompt v2]], a single-execution planning prompt reflecting the MVP scope, new notes and approval state. Marked the original [[../09 - Delivery & Governance/Full Antigravity Master Prompt]] as superseded. The prompt produces planning files only and no application code. Status: ready to use; owner review of its output required before any build.

## 2026-12-21 — MVP scope, new operational notes, decision recommendations

Added after an assessment of the vault found gaps in MVP focus, offline operation, freeze rules, compliance, backup planning and market evidence.

**New notes**
- [[../01 - Product Strategy/MVP Scope and Phasing]] (recommended)
- [[../01 - Product Strategy/Market and Pricing Research Plan]] (plan only, no market data collected)
- [[../03 - Core Modules/Offline Attendance and Sync]] (recommended; proposes amending the server-timestamp rule)
- [[../03 - Core Modules/Membership Freeze and Hold Rules]] (proposed placeholders)
- [[../03 - Core Modules/Reminders and Notifications]] (SMS approved as first channel)
- [[../08 - Security & Privacy/Philippine Compliance Checklist]] (questions for professional review)
- [[../07 - Architecture & Infrastructure/Backup Restore and Hosting Exit Plan]] (recommended)
- [[../10 - Decision Register/Recommended Decisions Batch 1]] (recommendations, none approved)

**Decisions**
- D-035 APPROVED by product owner: SMS is the first notification channel.
- D-034, D-036, D-037 added. Recommendations for D-001, D-003, D-006, D-009, D-016, D-021, D-028, D-030 recorded but remain UNRESOLVED.

**Edited notes (links and pointers only):** Home, Membership Management, Attendance Management, Development Roadmap, Free First Hosting and Migration Strategy, Security Privacy and Compliance, Open Decisions and Approval Log.

**Status:** everything above except D-035 awaits owner approval. No implementation authorized.

## 2026-12-20 — Brand name selected: GYMPULSE

The product owner selected **GYMPULSE** from the proposed name candidates. Updated the Full Antigravity Master Prompt to use GYMPULSE consistently and recorded the decision as D-033. Proposed product labels are GYMPULSE Studio, GYMPULSE Admin, GYMPULSE ID, GYMPULSE Rank, GYMPULSE Insights, and GYMPULSE Learn. Trademark, domain, company-name, and social-handle availability have not been verified.

## 2026-12-20 — Initial comprehensive vault created

Consolidated the working Gym Management SaaS knowledge base from prior planning discussions and the current product planning context.

### Captured confirmed direction

- Complete multi-tenant Gym Management SaaS.
- Same-owner branches share one organization and subscription.
- Independently owned organizations remain separate tenants and subscriptions.
- Parent reporting is explicit, scoped, auditable, and does not merge tenants.
- Member profile editing is owner/staff-controlled.
- Members do not need mandatory passwords/accounts initially.
- Gym ID knowledge must not expose member profiles.
- Owner can send member QR/Gym ID as PDF, screenshot, or printed card.
- GymRank is a platform-wide gym-versus-gym competition based on valid recorded attendance.
- Owner tutorials and guidance are required.
- Free-first development with gradual transition to more capable infrastructure.
- Build for intended scale, spend according to current budget.

### Captured proposals

- Local/Growth/Network/Global subscription tiers.
- Thirty-day higher-tier trial.
- Cloudflare Pages/Workers, Neon, and R2 as initial free-first candidates.
- AWS ECS/Fargate and managed PostgreSQL as possible long-term direction.
- Modular monolith and portable PostgreSQL architecture.
- Suggested GymRank categories.

### Open items

See [[../10 - Decision Register/Open Decisions and Approval Log]].

## Update protocol

Add new entries at the top. Include date, change, reason, status, and affected notes. Do not erase previous decision history.
