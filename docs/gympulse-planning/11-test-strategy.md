	# GYMPULSE — Test Strategy & Acceptance Criteria

**Coverage Goal:** Every approved rule (`A1`–`A4`) and binding rule (`R1`–`R40`) maps to concrete Test IDs verified in [01-requirements-traceability.md](file:///c:/Users/Admin/Projects/GymPulse/docs/gympulse-planning/01-requirements-traceability.md).

## 1. Test Layers

| Layer | Tooling Candidate | What It Proves | When Run |
|---|---|---|---|
| **Unit** | Vitest | Pure business math (freeze expiry, centavos net revenue/profit, drift thresholds, Gym ID formatting, SMS templates) | Every commit / PR |
| **Integration + Real PG RLS** | Vitest + Docker PostgreSQL 16 (`gympulse_app` non-superuser role) | Migrations, composite FKs, partial unique indexes, `FORCE RLS` fail-closed, transactions, idempotency | Every PR |
| **API / Contract** | Hono test client / Supertest + Zod | AuthN, AuthZ, CSRF, rate limits, error envelope, pagination, cursor sorting, zero raw PII | Every PR |
| **Cross-Tenant Security Suite** | Dedicated `T-SEC-*` suite (seeded Org A w/ 2 branches + Org B independent) | Zero cross-tenant leakage, IDOR blocked, branch scope enforced, break-glass audited | Every PR + restored DB drill |
| **PWA Offline / E2E** | Playwright (desktop + mobile viewport + offline network emulation) | QR/manual check-in, offline 20-scan queue, double replay, review queue UI, print/download Digital ID | Pre-release / phase exit |
| **Backup & Restore Drill** | Shell script (`pg_dump`/`age`/`pg_restore`) | Clean restore row counts + sums + `T-SEC-*` pass on restored DB | Pre-S1 + monthly in S1 |

## 2. Mandatory Cross-Tenant Security Suite (`T-SEC-*`)

| Test ID | Scenario | Expected Result |
|---|---|---|
| `T-SEC-01` | Org A staff calls `GET /members/{orgB_member_id}` | `404 NOT_FOUND`; zero existence leak |
| `T-SEC-02` | Org A staff sends `POST /members` with `"organization_id": orgB_id` | `403 TENANT_CONTEXT_MISMATCH` (or forced Org A); 0 rows created in Org B |
| `T-SEC-03` | Org A Branch 1 Manager reads/writes Branch 2 finance (`branch_id` tampered) | `403 BRANCH_ACCESS_DENIED` |
| `T-SEC-04` | Org A user attempts `branch_addition_requests` targeting Org B's name/ID | Denied (`403`/`404`); cannot attach to Org B (`R10`) |
| `T-SEC-05` | Unauthenticated caller queries any member or bare Gym ID (`IH-000125`) | `401`/`404`; zero profile exposure (`R13`) |
| `T-SEC-06` | Org A staff scans Org B's valid QR token | `404 QR_INVALID`; zero Org B member data leaked |
| `T-SEC-07` | Org A offline sync batch includes Org B `branch_id` or `member_id` | Item `rejected` (`INVALID_CONTEXT`); 0 Org B rows affected |
| `T-SEC-08` | Org A user requests `GET /files/{orgB_file_id}` or guesses `object_key` | `404 NOT_FOUND` |
| `T-SEC-09` | Parent/Brand org requests franchisee members or unshared revenue *(Post-MVP)* | `403 SHARING_NOT_GRANTED` |
| `T-SEC-10` | SMS worker job runs with missing/null `organization_id` | RLS fail-closed (0 rows); job errors cleanly & alerts |
| `T-SEC-11` | Direct DB query as `gympulse_app` with unset `app.current_organization_id` | 0 rows returned from every tenant table |
| `T-SEC-12` | `super_admin` inspects tenant without `justification` (and with valid ticket) | Missing → `400`; valid → immutable `audit_logs` row written BEFORE read |

## 3. Acceptance Criteria — M1 Foundation

| Test ID | Type | Scenario | Expected Result |
|---|---|---|---|
| `T-M1-01` | Positive | Same owner creates Org A with Branch 1 (Main) and Branch 2 | 1 `organization_id`, 2 branches, 1 org-scoped subscription hook (`R1`) |
| `T-M1-02` | Positive | Org A Owner switches between Branch 1, Branch 2, and consolidated view | Sees both branches' data; each row keeps originating `branch_id` |
| `T-M1-03` | Negative | Independent Owner B registers Org B | Separate `organization_id`; zero visibility into Org A (`R2`) |
| `T-M1-04` | Edge | Attempt to set two `is_main = true` branches or unset sole main branch | Rejected by DB partial unique index / API rule (`R3`) |
| `T-M1-05` | Positive | Expand Org A from 1 branch to 2 after records exist | Existing member IDs, history, and branch attribution remain intact (`R4`) |
| `T-M1-06` | Positive / Neg | Manager submits branch request → Owner approves (no public name search) | Pending request creates branch ONLY after Owner approval (`R10`) |
| `T-M1-07` | Permission | Staff attempts `POST /staff` or tries to escalate own role; Owner tries to demote last Owner | `403` for staff; `409 LAST_OWNER_REQUIRED` for last owner |
| `T-M1-08` | Audit | Edit staff role or export data | Immutable `audit_logs` entry written; `UPDATE`/`DELETE` fails as `gympulse_app` (`R39`) |
| `T-M1-09` | Security | Super Admin break-glass tenant read | Logged with `is_platform_event=true` & mandatory reason (`R34`) |
| `T-M1-10` | Architecture | Import-boundary lint + Docker clean-DB migration check | Zero forbidden cross-module DB imports; clean Postgres 16 migration passes (`R36`, `R37`) |

## 4. Acceptance Criteria — M2 Daily Operations

| Test ID | Type | Scenario | Expected Result |
|---|---|---|---|
| `T-M2-01` | Positive | Org A member registered at Branch 1 checks in at Branch 2 (all-branch plan) | Same `member_id` & `gym_id`; attendance records `branch_id = Branch 2` (`R1`, `R4`) |
| `T-M2-02` | Positive | Create & edit member without any password/email | Succeeds; no login credential created (`R11`) |
| `T-M2-03` | Audit | Staff edits member name/phone | Audit snapshot written; raw phone redacted from general logs (`R11`, `R27`) |
| `T-M2-04` | Positive | Rename member, change plan, regenerate QR | Both internal `member_id` and `gym_id` (e.g., `IH-000125`) stay identical (`R12`) |
| `T-M2-05` | Positive | Org A and Org B both create member `IH-000001` | Allowed — separate org namespaces; zero merge (`R14`) |
| `T-M2-06` | Negative | Attempt profile lookup via bare `gym_id` while unauthenticated | Denied (`401`/`404`) (`R13`) |
| `T-M2-07` | Edge | Create second member with same `full_name` in same org | Duplicate-name warning returned; does NOT auto-merge (`R14`) |
| `T-M2-08` | Security | Inspect generated QR token string | Random opaque token; zero PII, not derived from `member_id` or `gym_id` (`R15`) |
| `T-M2-09` | Negative | Scan revoked QR token after regeneration | Rejected (`404`/`422 QR_REVOKED`); member keeps same `gym_id` (`R15`) |
| `T-M2-10` | Security | Flood `/attendance/check-in` exceeding `qr_scan` rate limit | Returns `429 RATE_LIMITED` (`R15`) |
| `T-M2-11` | Negative | Double check-in (scan same QR twice while active) | Second scan rejected `409 ALREADY_CHECKED_IN` (DB partial unique idx enforces) (`R16`) |
| `T-M2-12` | Negative | Check-out with no active check-in OR duplicate check-out | Rejected `422 NO_ACTIVE_SESSION` / `409 ALREADY_CHECKED_OUT` (`R16`) |
| `T-M2-13` | Edge | Member has unfinished session from prior day (>12h stale) | Stale session flagged `unfinished`; staff prompted to close/flag w/ reason (`ASM-11`) |
| `T-M2-14` | Audit | Manager corrects check-out time with mandatory reason | Original values preserved in `attendance_corrections`; missing reason returns `400` (`R16`) |
| `T-M2-15` | Security | Client sends forged past `check_in_at` on online check-in | Ignored; server timestamp recorded (`R17`, `R38`) |
| `T-M2-16` | Positive | Disconnect PWA, perform 20 check-ins, reconnect | All 20 sync and appear **exactly once** (`R18`) |
| `T-M2-17` | Idempotency | Sync the exact same offline batch **twice** | Zero duplicate sessions created; replay returns original dispositions (`R18`) |
| `T-M2-18` | Negative | Offline scan of revoked QR or frozen/expired member synced later | Marked `rejected` with reason; visible in manager queue (never dropped) (`R18`) |
| `T-M2-19` | Edge | Offline scan with device clock drift > 15 min (or age > 24h) | Marked `needs_review`; excluded from analytics/GymRank until manager approves (`ASM-10`) |
| `T-M2-20` | Positive | Manual Gym ID fallback check-in by authenticated staff | Works identically to QR validation (`R19`) |
| `T-M2-21` | Positive | Create/assign all 6 durations (`daily`..`custom`) | Exact local calendar end dates computed (`R21`, `ASM-18`) |
| `T-M2-22` | Negative | Single-branch member attempts check-in at Branch 2 | Rejected `422 BRANCH_ACCESS_NOT_IN_PLAN` (`R21`) |
| `T-M2-23` | Negative | Expired member (past `grace_end_date`) attempts check-in | Rejected `422 MEMBERSHIP_EXPIRED` (`R21`) |
| `T-M2-24` | Positive | Freeze 10 days on membership expiring 30 June | Status `frozen`; new expiry moves to **10 July** (`R22`) |
| `T-M2-25` | Positive | Unfreeze early after 4 of 10 planned frozen days | Expiry moves by **4 days only** (to 4 July) (`R22`) |
| `T-M2-26` | Negative | Check-in attempted while membership is `frozen` | Rejected `422 MEMBERSHIP_FROZEN` and logged (`R22`) |
| `T-M2-27` | Permission | Staff without freeze authority attempts freeze; BM attempts back-dated freeze | `403` for staff; `403 OWNER_REQUIRED_FOR_BACKDATE` for BM (`R22`) |

## 5. Acceptance Criteria — M3 Money, Reminders & Minimal Dashboard

| Test ID | Type | Scenario | Expected Result |
|---|---|---|---|
| `T-M3-01` | Positive | Active member checks in 5 times in a week | Zero per-visit walk-in charges created (`R20`) |
| `T-M3-02` | Negative | Create payment selecting `gcash` without confirming | Status stays `pending`; excluded from confirmed revenue (`R20`) |
| `T-M3-03` | Architecture | Inspect `member_payments` vs `saas_payments` | Strictly separate tables, routes, and permissions (`R23`) |
| `T-M3-04` | Security | Check DB schema, API payloads, and logs | Zero raw card PAN/CVV fields accepted or stored (`R24`) |
| `T-M3-05` | Negative | Attempt refund exceeding original payment amount (or duplicate idempotency key) | Over-refund returns `422`; replay returns original refund (`R24`) |
| `T-M3-06` | Positive | Refund a Branch 1 payment while staff is operating Branch 2 | Refund retains `branch_id = Branch 1` (`R8`, `R24`) |
| `T-M3-07` | Math | Manual test day: Gross ₱10,000 − Refunds ₱1,500 − Expenses ₱2,500 | `Net Revenue = ₱8,500` (850,000 centavos); `Operating Profit = ₱6,000` (600,000 centavos); gross NEVER labeled profit (`R25`) |
| `T-M3-08` | Negative | Client attempts to submit pre-computed `net_revenue` / `profit` | Ignored/rejected; server computes authoritatively (`R38`) |
| `T-M3-09` | Idempotency | Run expiry reminder job 3 times for membership expiring in 7 days | Exactly **1** `7d` SMS queued/sent (`R27`) |
| `T-M3-10` | Negative | Member opted out OR lacks `sms_consent = true` | 0 SMS sent; logged as `suppressed` (`opted_out`/`no_consent`) (`R27`) |
| `T-M3-11` | Negative | Frozen membership reaches original 7d pre-expiry date | 0 SMS sent; logged as `suppressed` (`frozen`) (`R22`, `R27`) |
| `T-M3-12` | Privacy | Inspect rendered SMS body & general application stdout logs | Body has NO Gym ID, NO amounts, NO balances; logs have NO raw phone numbers (`R27`) |
| `T-M3-13` | Positive | Simulated SMS gateway failure | Retries bounded (no infinite loop); marked `failed` and visible to owner |
| `T-M3-14` | Math | 1 member checks in 20 times in a month; another checks in 1 time | Dashboard reports **2 unique visitors** and **21 total sessions** (`R28`, `R29`) |
| `T-M3-15` | UX / Legal | Generate payment receipt PDF/print view | Shows **"Payment Record / Acknowledgement (Not an Official Receipt)"** (`ASM-15`) |

## 6. Acceptance Criteria — M4 Pilot Readiness

| Test ID | Type | Scenario | Expected Result |
|---|---|---|---|
| `T-M4-01` | Ops | Run nightly encrypted backup job | Encrypted archive written off-provider; SHA-256 recorded (`R39`) |
| `T-M4-02` | Ops | Execute 7-step restore runbook into clean DB | All org/member/membership/attendance/payment counts & sums match (`R39`) |
| `T-M4-03` | Security | Run full `T-SEC-01`..`T-SEC-12` against restored DB | 100% pass; `FORCE RLS` preserved (`R39`) |
| `T-M4-04` | Security | Scan repo, schema, and logs for secrets/card data | Zero secrets or raw card data found (`R24`) |
| `T-M4-05` | Ops | Verify env-var driver swap (`STORAGE_DRIVER`, `SMS_DRIVER`) | Works with `MockSmsProvider` & local MinIO at ₱0 spend (`A3`, `R37`) |
| `T-M4-06` | Governance | Verify zero paid billing/cards activated without sign-off | S1 Gate checklist G1–G7 signed (`A3`) |
| `T-M4-07` | Brand | Verify brand strings are configurable & disclaimer present | Working brand GYMPULSE; trademark flagged unverified (`A1`) |
| `T-M4-08` | Governance | Verify no unresolved rule silently hardcoded | All pending owner decisions listed in `14-decision-register.md` (`A4`, `R40`) |

## 7. Post-MVP Reserved Test IDs (`T-POST-*` — Outline)

`T-POST-01` SaaS vs member payment isolation (`R23`, `R32`) · `T-POST-02` Backend entitlement enforcement without paywalling core access/retrieval (`R31`–`R33`) · `T-POST-03` Expiry/overflow never deletes data (`R33`) · `T-POST-04` Historical `daily_branch_metrics` matches raw events (`R28`, `R29`) · `T-POST-05` GymRank excludes PII/finances/test/frozen/rejected sessions (`R30`) · `T-POST-06` GymRank repeated scans cannot inflate score (`R30`) · `T-POST-07` Subscription tier does not affect GymRank score (`R30`) · `T-POST-08` Brand/parent relationship never merges tenants (`R5`–`R7`) · `T-POST-09` Revoked `data_sharing_grants` cuts off parent summary immediately (`R6`) · `T-POST-10` 7-stage permanent deletion blocks protected/legal-hold records (`R35`).
