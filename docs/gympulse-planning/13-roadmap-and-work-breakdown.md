# GYMPULSE — Roadmap Mapping & MVP Work Breakdown

*No calendar dates assigned. Effort uses relative sizing: **S** (small, focused), **M** (medium, multi-component), **L** (large, cross-cutting).*

## 1. Original 9-Phase Roadmap → MVP (`M1`–`M4`) & Later Phases Mapping

| Original Roadmap Phase | Target Milestone | Key Dependencies | Exit Gate |
|---|---|---|---|
| Phase 1: Foundation | **M1 Foundation** | Owner approves `D-001`–`D-004`, `D-006`, `D-034`, `D-042` | `T-SEC-01`..`12` + `T-M1-01`..`10` pass |
| Phase 2: Core Gym Operations | **M2 Daily Operations** | M1 approved; `D-021`, `D-036`, `D-038`–`D-040` | `T-M2-01`..`27` pass |
| Phase 4: Digital ID & Printing *(core part)* | **M2 Daily Operations** | `members` + QR tokens | PDF/PNG/PVC print + revoke/regen pass |
| Phase 3: Finance | **M3 Money & Reminders** | M2 complete; `D-041` | Manual test day reconciles (`T-M3-01`..`08`, `T-M3-15`) |
| Phase 5: Owner Experience *(minimal part)* | **M3 Money & Reminders** | M2 + M3 Finance; `D-035` | Minimal dashboard + SMS once-only (`T-M3-09`..`14`) |
| Phase 9: Production Readiness *(pilot subset)* | **M4 Pilot Readiness** | M3 complete; `D-025`, `D-028`–`D-030`, `D-037` | S1 Gates G1–G7 + restore test (`T-M4-01`..`08`) |
| Phase 5: Full Learning Center & Extra Channels | **Post-MVP P5** | Pilot feedback | Version-tagged guides, email/push if needed |
| Phase 7: Monetization & Entitlements | **Post-MVP P6** | Market research (`D-008`–`D-017`) | Billing & backend entitlements live |
| Phase 6: Deep Analytics & GymRank | **Post-MVP P7** | Enough gyms + `D-018`–`D-020` | Historical rollups + opt-in GymRank |
| Phase 8: Franchise Sharing & Full Super Admin | **Post-MVP P8** | `D-004`, `D-005`, `D-007`, `D-026`–`D-027` | Scoped reporting + 7-stage deletion |
| Phase 9: Full S2+ Production Scale | **Post-MVP P9** | Exit trigger hit (`D-029`, `D-030`) | Paid RDS/ECS + PITR + pen-test |

## 2. MVP Work Breakdown Structure (`M1`–`M4`)

### M1 — Foundation

| Task ID | Epic | Ordered Task | Depends On | Size | Exit / Test Gate |
|---|---|---|---|---|---|
| `M1-01` | Scaffold | Monorepo scaffold (Hono TS API + Vite React PWA + shared Zod types + Docker Compose PG16/MinIO) | Owner approves `15` | M | `T-M1-10` |
| `M1-02` | Database | Migration runner + M1 SQL tables (`organizations`, `brands`, `users`, `sessions`, `branches`, `branch_addition_requests`, `organization_memberships`, `staff_branch_assignments`, `audit_logs`) | `M1-01` | M | Clean DB migrate passes |
| `M1-03` | Tenancy | `gympulse_app` role + `FORCE RLS` policies + `withTenantTx` helper + composite FKs | `M1-02` | M | `T-SEC-11` |
| `M1-04` | Auth | Auth endpoints (register gym, login, logout, `/me`, password change), hashed opaque cookies, CSRF, rate limits | `M1-03` | L | Workers CPU hash benchmark |
| `M1-05` | RBAC | Middleware enforcing 4 launch roles, branch scope, capability flags, rejecting client `org_id` | `M1-04` | M | `T-SEC-01`..`04`, `T-M1-07` |
| `M1-06` | Org/Branch | Org profile, branches CRUD, sole `is_main` guard, `branch_addition_requests` workflow | `M1-05` | M | `T-M1-01`..`06` |
| `M1-07` | Staff/Audit | Staff invite/assign/edit/archive (prevent removing last owner), immutable audit log service, break-glass admin endpoint | `M1-05` | M | `T-M1-08`, `T-M1-09`, `T-SEC-12` |
| `M1-08` | Shell UI | Responsive Studio shell + Login + Onboarding + Branch/Staff screens (progressive disclosure) | `M1-06`, `M1-07` | M | Mobile + desktop smoke check |
| `M1-09` | Security QA | Full automated `T-SEC-*` M1 suite + CI workflow + staging deploy to Pages/Workers/Neon Free | `M1-08` | M | All M1 exit criteria green |

### M2 — Daily Operations

| Task ID | Epic | Ordered Task | Depends On | Size | Exit / Test Gate |
|---|---|---|---|---|---|
| `M2-01` | Storage | `StorageProvider` interface + Local MinIO adapter + `stored_files` table & RLS + `/files/{id}` auth proxy | M1 exit | M | `T-SEC-08` |
| `M2-02` | Members | `members` migration, CRUD, org-unique `gym_id` generator, duplicate-name warning, archive, photo upload | `M2-01` | M | `T-M2-01`..`07` |
| `M2-03` | QR/ID | `member_qr_tokens` (CSPRNG + SHA-256), issue/regenerate/revoke, vector SVG/PNG/PDF + CR80 PVC print UI | `M2-02` | L | `T-SEC-06`, `T-M2-08`..`10` |
| `M2-04` | Memberships | `membership_plans` (6 durations, single/selected/all branches), assign/renew/expiry/grace logic (tz-aware) | `M2-02` | M | `T-M2-21`..`23` |
| `M2-05` | Freeze | `membership_freezes` workflow, early unfreeze, Owner-only back-date, policy placeholders, audit | `M2-04` | M | `T-M2-24`..`27` |
| `M2-06` | Attendance | Explicit check-in/out API, manual Gym ID fallback, partial active unique idx, stale session flag, corrections | `M2-03`, `M2-04`, `M2-05` | L | `T-M2-11`..`15`, `T-M2-20` |
| `M2-07` | Offline PWA | Service Worker + IndexedDB queue + `/attendance/sync` batch endpoint + drift/age review queue UI | `M2-06` | L | `T-SEC-07`, `T-M2-16`..`19` |
| `M2-08` | Ops UI | Scanner-first Staff view + Member/Plan/Freeze/Attendance screens + Playwright offline E2E | `M2-07` | M | All M2 exit criteria green |

### M3 — Money, Reminders & Minimal Dashboard

| Task ID | Epic | Ordered Task | Depends On | Size | Exit / Test Gate |
|---|---|---|---|---|---|
| `M3-01` | Finance DB | `member_payments`, `member_refunds`, `operating_expenses`, `financial_adjustments` (append-only, centavos) | M2 exit | M | `T-M3-03`, `T-M3-04` |
| `M3-02` | Finance API | Record/confirm manual payments, Payment Record view ("Not an Official Receipt"), refunds, expenses, summary math | `M3-01` | L | `T-M3-01`..`08`, `T-M3-15` |
| `M3-03` | SMS Engine | `SmsProvider` + `MockSmsProvider` + `notification_logs` + consent/opt-out/freeze suppression + dedupe scheduler | M2 exit | M | `T-SEC-10`, `T-M3-09`..`13` |
| `M3-04` | Dashboard | Minimal Owner Dashboard (active members, distinct unique visitors vs sessions, net revenue, expiring soon) | `M3-02` | M | `T-M3-14` |
| `M3-05` | Help | Short version-tagged in-app onboarding checklist & module help guides (tutorial vs alert separation) | `M3-04` | S | UI smoke check |
| `M3-06` | Reconcile QA | Manual test-day reconciliation drill + Finance/SMS UI screens | `M3-03`, `M3-04` | M | All M3 exit criteria green |

### M4 — Pilot Readiness

| Task ID | Epic | Ordered Task | Depends On | Size | Exit / Test Gate |
|---|---|---|---|---|---|
| `M4-01` | Backups | Automated nightly `pg_dump` + `age`/GPG encryption + off-provider upload + dead-man miss alert | M3 exit | M | `T-M4-01`, `T-M4-05` |
| `M4-02` | Restore Drill | Execute 7-step restore runbook into clean DB + run `T-SEC-*` suite on restored copy | `M4-01` | M | `T-M4-02`, `T-M4-03` |
| `M4-03` | Monitoring | Health check, error logging (no PII), spending/quota alerts, incident contact sheet | `M4-01` | S | `T-M4-04`, `T-M4-06` |
| `M4-04` | Compliance | Complete professional review (`P1, P2, P5, T1`), pilot agreement, member privacy notice & SMS consent text | Owner / Counsel | M | S1 Gates G1–G7 signed |
| `M4-05` | Pilot Launch | Onboard 1–3 consenting gyms (configure real SMS only if `D-035` approved); monitor 30-day pilot | `M4-02`–`M4-04` | M | `T-M4-07`, `T-M4-08` |
