# GYMPULSE — Executive Summary

**Status:** Planning and design only (`A4: CONFIRMED`). No application code, infrastructure, or billing actions have been executed.
**Date:** `2026-12-21` | **Working Brand:** **GYMPULSE** (`A1: CONFIRMED` — trademark, domain, company-name, and social-handle clearance remain `UNVERIFIED`; recommend Philippine IPOPHL trademark and domain checks before launch).

## 1. Product Understanding & Guiding Principle

GYMPULSE is a commercial, multi-tenant Gym Management and Business Operations SaaS built to serve four customer segments without overwhelming small gyms: (1) independent single-location gyms, (2) multi-branch gym businesses under one owner, (3) branded gyms and franchise operators, and (4) large or international gym organizations (`CONFIRMED`). Product labels (`PROPOSED`): **Studio** (owner workspace), **Admin** (Super Admin), **ID** (digital ID and QR), **Rank** (GymRank), **Insights** (analytics), and **Learn** (Learning Center).

> **Build for the future. Spend for the present.** (`CONFIRMED`) — Free-first development (`A3`), modular monolith (`ASM-08`), standard PostgreSQL with strict tenant isolation (`ASM-02`), and gradual single-component migration to paid infrastructure only when usage and revenue justify it.

## 2. What Was Produced

This package delivers **17 self-contained planning and design files** under `docs/gympulse-planning/`, tracing every approved rule (`A1`–`A4`) and binding rule (`R1`–`R40`) to architecture, proposed SQL DDL, API inventory, security threat models, compliance checklists, test IDs, and an M1 execution prompt.

| Group | Deliverables | Purpose |
|---|---|---|
| Governance & Strategy | `00-executive-summary.md`, `01-requirements-traceability.md`, `14-decision-register.md` | Executive overview, `A1`–`A4`/`R1`–`R40` traceability, conflict audit, consolidated open decisions & `ASM-01`..`ASM-18` |
| Architecture & Hosting | `02-architecture.md`, `03-hosting-evaluation.md`, `10-backup-recovery-and-ops.md` | C4 diagrams, 11-module boundaries, verified provider comparison (`2026-12-21`), backup/restore & S0→S1→S2 gates |
| Data & Security | `04-data-model.md`, `schema.proposed.sql`, `05-tenant-isolation-and-authz.md`, `06-roles-permissions.md`, `09-security-privacy-compliance.md` | ERD, unexecuted PostgreSQL 16+ DDL with RLS, defense-in-depth authz, `PROPOSED` RBAC matrix, threat model & PH DPA checklist |
| Product & Delivery | `07-module-specs.md`, `08-api-inventory.md`, `11-test-strategy.md`, `12-later-phases-outline.md`, `13-roadmap-and-work-breakdown.md`, `15-next-execution-prompt-M1.md` | Module workflows & UX, complete API contract table, test IDs & acceptance criteria, post-MVP hooks, WBS (no dates), M1 handoff prompt |

## 3. Top 10 Risks

| # | Risk | Severity | Primary Mitigation |
|---|---|---|---|
| 1 | **Cross-tenant data leak / IDOR** exposing another gym's members or finances | Critical | Defense-in-depth: auth session binding + RBAC middleware + PostgreSQL `FORCE ROW LEVEL SECURITY` + composite `(organization_id, id)` FKs + `T-SEC-*` suite (`05`) |
| 2 | **Silent billing or free-tier surprise** (e.g., Cloudflare R2 requires a credit card on file with no hard free cutoff) | High | Use local MinIO/filesystem in S0 behind `StorageProvider`; require explicit owner approval before adding any card or activating R2 (`ASM-09`, `D-042`) |
| 3 | **Data loss or unrecoverable outage** on free databases (Neon Free has only 6h PITR; Supabase Free has 0 automated backups) | High | Mandatory nightly encrypted off-provider `pg_dump` + clean-DB restore test verified before S1 pilot and monthly during S1 (`10`, `ASM-07`) |
| 4 | **Cloudflare Workers CPU / runtime mismatch** (10 ms Free CPU cap vs PDF/image generation & Docker portability) | High | Hono Web-Standard API adapter (Workers + Node/Bun Docker); lightweight pure-JS/client-assisted PDF/ID rendering; queue heavy jobs (`02`, `ASM-01`) |
| 5 | **Philippine privacy, SMS, & tax non-compliance** (RA 10173 breach/DPO rules, mandatory PH Sender ID registration, BIR receipt rules) | High | Complete `P1, P2, P5, T1` professional review before S1; label generated receipts "Payment Record / Acknowledgement (Not an Official Receipt)"; never send PII in SMS (`09`, `ASM-15`) |
| 6 | **Offline attendance abuse or lost scans** (clock drift, revoked QR, duplicate replay) | High | Client idempotency keys, Option A provisional queue, server-side validation on sync, clock-drift/age `needs_review` flags, zero silent drops (`02`, `07`, `ASM-04`, `ASM-10`) |
| 7 | **Neon Free auto-suspend cold starts & Supabase 7-day pauses** degrading front-desk check-ins | Medium | Use Neon SG (`aws-ap-southeast-1`, ~300–500 ms wake) over Supabase; add clear loading/retry UX; exit to S2 when pauses impact live gyms (`03`, `10`) |
| 8 | **SMS cost overrun & unregistered sender filtering** in PH networks (Globe/Smart/Dito) | Medium | `MockSmsProvider` during S0/M3 dev (`ASM-14`); provider-independent `SmsProvider` interface; budget cap & owner sign-off before enabling live SMS (`03`, `09`) |
| 9 | **Scope creep into post-MVP enterprise features** delaying pilot validation | Medium | Enforce M1–M4 scope boundary (`ASM-05`); progressive disclosure in UI; store only non-breaking schema hooks for post-MVP (`12`, `13`) |
| 10 | **Unverified GYMPULSE trademark / domain conflict** causing forced rebrand | Medium | Keep brand strings configurable; run Philippine IPOPHL trademark, DTI/SEC name, and domain checks before public launch (`D-033`, `B1`) |

## 4. Decisions Needed From the Owner (In Priority Order)

Full details, options, and trade-offs are in [14-decision-register.md](file:///c:/Users/Admin/Projects/GymPulse/docs/gympulse-planning/14-decision-register.md).

| Priority Group | Decision IDs | Core Decision | Recommended Direction |
|---|---|---|---|
| **1. Blocks Schema & Security** | `D-003`, `D-006`, `D-004` | Tenant isolation & RLS, launch roles, MVP relationship subset | Shared PostgreSQL + `FORCE RLS` (`ASM-02`); 4 launch roles (`ASM-03`); defer franchise types beyond table hook |
| **2. Blocks M1 Build** | `D-001`, `D-002`, `D-042`, `D-034` | Backend runtime, free-first stack, R2 credit-card gate, M1–M4 scope | TypeScript/Hono (`ASM-01`), Pages+Workers+Neon SG (`ASM-09`), local MinIO in S0 until card approved, approve M1–M4 (`ASM-05`) |
| **3. Blocks M2 / M3 Build** | `D-036`, `D-038`, `D-039`, `D-040`, `D-021`, `D-041`, `D-035` | Offline Option A & thresholds, stale sessions, QR count, freeze defaults, receipt wording, SMS provider/mock | Option A (`ASM-04`), 15m drift / 24h age (`ASM-10`), 12h stale flag (`ASM-11`), 1 active QR (`ASM-12`), placeholder freeze (`ASM-06`), "Not an Official Receipt" (`ASM-15`), `MockSmsProvider` in S0 (`ASM-14`) |
| **4. Blocks S1 Pilot** | `D-025`, `D-028`, `D-029`, `D-030`, `D-037` | Retention periods, backup targets, production budget, S1→S2 exit triggers, PH legal/tax review | Nightly off-provider backup + RPO 24h/RTO 1 day (`ASM-07`); complete `P1, P2, P5, T1` review & pilot agreement before real data |
| **5. Post-MVP (Defer)** | `D-005`, `D-007`–`D-020`, `D-022`–`D-024`, `D-026`–`D-027`, `D-031`–`D-033` | Pricing, quotas, payment gateway, GymRank formula, parent reporting, deletion thresholds, trademark check | Defer pricing/gateway until pilot learning; evaluate GymRank scoring options later (`12`); check trademark before public launch |
