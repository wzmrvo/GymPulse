# GYMPULSE — Ready-to-Paste Execution Prompt for M1 (Foundation)

> **DO NOT RUN THIS PROMPT** until the product owner explicitly approves ALL blocking decisions listed in Section 1 below (`A4`).

---

```text
# GYMPULSE — M1 FOUNDATION IMPLEMENTATION

## 1. PRE-FLIGHT GATE (STOP IF ANY IS UNAPPROVED)
Confirm the product owner has explicitly approved these decisions in `docs/gympulse-planning/14-decision-register.md`:
- D-001 (Backend runtime: TypeScript + Hono with Workers & Node/Docker adapters)
- D-002 & D-042 (Free-first S0 stack: Pages + Workers + Neon SG + local MinIO/Docker PG16; NO credit card / NO R2 activation)
- D-003 (Shared PostgreSQL + organization_id + FORCE ROW LEVEL SECURITY + composite FKs)
- D-004 (MVP subset only; relationship types deferred as outline table)
- D-006 (4 launch roles: owner, branch_manager, staff, super_admin; RBAC matrix in 06-roles-permissions.md)
- D-034 (MVP scope M1–M4; build M1 ONLY in this run)

If ANY of the above is still UNRESOLVED/UNAPPROVED, STOP immediately and report which decision blocks the run.

## 2. REFERENCE PLANNING PACKAGE (READ FIRST)
Read these authoritative docs before creating any code:
- `docs/gympulse-planning/01-requirements-traceability.md`
- `docs/gympulse-planning/02-architecture.md`
- `docs/gympulse-planning/04-data-model.md` & `schema.proposed.sql` (M1 tables ONLY)
- `docs/gympulse-planning/05-tenant-isolation-and-authz.md`
- `docs/gympulse-planning/06-roles-permissions.md`
- `docs/gympulse-planning/08-api-inventory.md` (Auth, Org, Branches, Staff, Audit, Admin inspect, Health)
- `docs/gympulse-planning/11-test-strategy.md` (T-SEC-* and T-M1-*)
- `docs/gympulse-planning/13-roadmap-and-work-breakdown.md` (M1-01 to M1-09)

## 3. EXACT M1 SCOPE (DO NOT BUILD M2/M3/M4)
Execute tasks M1-01 through M1-09 ONLY:
1. Monorepo scaffold: Hono TypeScript modular monolith (`src/modules/organizations`, `branches`, `administration` + empty boundary placeholders for the remaining 8 modules), Vite React PWA shell, shared Zod schemas, `Dockerfile`, and `docker-compose.yml` (PostgreSQL 16 + MinIO).
2. Versioned forward-only SQL migrations for M1 tables ONLY (`brands`, `users`, `sessions`, `organizations`, `branches`, `branch_addition_requests`, `organization_memberships`, `staff_branch_assignments`, `audit_logs`) with `ENABLE` + `FORCE ROW LEVEL SECURITY`, `gympulse_app` non-superuser runtime role (no `BYPASSRLS`), and least-privilege grants (`audit_logs` append-only).
3. Auth & session layer: `/auth/register-gym`, `/auth/login`, `/auth/logout`, `/auth/me`, `/auth/password/change`; HttpOnly `Secure` `SameSite=Lax` hashed opaque cookies, CSRF token verification, rate limiting, and benchmark password hashing CPU time against Cloudflare Workers Free 10 ms limit (report results; do NOT upgrade to Paid).
4. Defense-in-depth middleware: `withTenantTx` running `SET LOCAL app.current_organization_id`, server-derived org/branch scope rejecting client-supplied `organization_id`, 4-role RBAC + granular staff capabilities.
5. Org, branch & staff endpoints: `/organization`, `/branches` (sole `is_main` guard), `/branch-requests` (NO public org-name search attach — R10), `/staff` (prevent removing last owner), `/audit-logs`, `/admin/inspect` (audited break-glass requiring >=15-char reason), `/health`.
6. Minimal responsive UI shell (login, register gym, onboarding shell, branch switcher hidden for 1 branch, staff & branch management) following WCAG AA contrast, empty/loading/error states, and progressive disclosure.

## 4. BINDING RULES (MUST HOLD)
R1, R2, R3, R4, R5, R6, R8, R9, R10, R34, R36, R37, R38, R39, R40, A1 (GYMPULSE working brand, configurable), A3 (₱0 spend), A4.

## 5. MANDATORY M1 EXIT TEST GATES
Write and run automated tests against a real PostgreSQL 16 instance connected as non-superuser `gympulse_app`:
- Cross-tenant suite: T-SEC-01, T-SEC-02, T-SEC-03, T-SEC-04, T-SEC-05, T-SEC-10, T-SEC-11, T-SEC-12 (100% pass).
- M1 functional suite: T-M1-01 through T-M1-10 (100% pass).
- Clean-DB migration smoke test + Docker Compose verification.
- Confirm zero raw passwords, session tokens, or secrets appear in logs or git diff.

## 6. STRICT PROHIBITIONS & STOP CONDITIONS
- DO NOT create paid cloud resources, add credit cards, enable billing, or activate Cloudflare R2.
- DO NOT modify or delete the Obsidian vault or `docs/gympulse-planning/` without recording changes.
- DO NOT build Members, QR, Attendance, Memberships, Freezes, Finance, SMS, Analytics, or GymRank in M1.
- STOP and ask the owner immediately if: (a) any RLS/isolation test fails and is non-trivial, (b) password hashing exceeds Workers Free 10 ms CPU cap and requires a runtime/tier decision, (c) an unresolved business rule is encountered (never guess — R40), or (d) any external paid account/service is needed.

## 7. COMPLETION REPORT
Report: files created, exact migrations applied, test command results (pass/fail counts for T-SEC-* & T-M1-*), Workers CPU hash benchmark numbers, any deviations, and confirm readiness for owner review before starting M2.
```
