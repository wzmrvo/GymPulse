# GYMPULSE — API Inventory & Standards

**Base Path:** `/api/v1` · **Content-Type:** `application/json` (except binary downloads/uploads) · **Authority:** Backend is final authority for all business rules (`R38`).

## 1. Global API Standards

- **Error Envelope:** `{ "error": { "code": "MACHINE_CODE", "message": "Human readable", "details": [{ "field": "...", "issue": "..." }], "request_id": "req_..." } }` (no stack traces or SQL leaks).
- **Pagination:** Keyset/cursor pagination on high-volume endpoints (`?limit=50&cursor=<opaque>`, max `limit=100`). Returns `{ "data": [...], "page": { "next_cursor": "...", "has_more": true } }`.
- **Filtering & Sorting:** Strict per-endpoint allowlists (e.g., `?status=active&branch_id=<uuid>&sort=-created_at`). Unknown sort/filter fields return `400 INVALID_QUERY`.
- **Idempotency:** Required on all offline sync, payment, refund, and SMS dispatch mutations via `Idempotency-Key` header (stored scoped to `organization_id`). Replays return original result (`200`/`201`) with `Idempotent-Replay: true`.
- **Authentication & CSRF:** HttpOnly, `Secure`, `SameSite=Lax` opaque session cookie (`gp_session`). State-changing requests verify `X-CSRF-Token` header matching session `csrf_token_hash` + `Origin` check.
- **Rate-Limit Buckets:** `auth` (strict per IP+email, e.g., 10/min), `qr_scan` (per staff+org, e.g., 120/min), `sync` (per device/staff, e.g., 30/min), `write` (60/min/user), `read` (180/min/user), `export` (10/min/org). *(Exact numeric limits configurable — placeholders.)*
- **Tenant Scoping Standard:** Client-supplied `organization_id` in body/query/headers is **rejected (`403 TENANT_CONTEXT_MISMATCH`) or ignored**; server ALWAYS derives `organization_id` from the verified session and enforces `SET LOCAL app.current_organization_id` (`05`).

## 2. Endpoint Inventory (M1–M4 MVP)

### Auth & Session (`M1`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `POST` | `/auth/register-gym` | Register new org + Main Branch + owner | Public | Public | Creates new `org_id` | `auth` | Optional | Valid email, strong password, org name, tz |
| `POST` | `/auth/login` | Authenticate staff/owner/super admin | Public | Public | Resolves verified `org_id` | `auth` | N/A | Email + password, constant-time verify |
| `POST` | `/auth/logout` | Revoke active session | Session | Any | Bound session | `auth` | N/A | Valid CSRF |
| `GET` | `/auth/me` | Return current user, role, caps, allowed branches | Session | Any | Session `org_id` | `read` | N/A | None |
| `POST` | `/auth/password/change` | Change own password & revoke other sessions | Session | Any | Self | `auth` | N/A | Current pwd match, min strength |

### Organizations, Branches & Staff (`M1`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/organization` | Get own org profile & non-secret settings | Session | Any org role | Session `org_id` | `read` | N/A | None |
| `PATCH` | `/organization` | Update profile, branding, walk-in rate, policy placeholders | Session | `owner` | Session `org_id` | `write` | N/A | Valid tz, currency, non-neg walk-in rate, policy bounds |
| `GET` | `/branches` | List accessible branches | Session | Any org role | `org_id` + assigned branches | `read` | N/A | Status filter allowlist |
| `POST` | `/branches` | Add branch to own org (direct owner create) | Session | `owner` | Session `org_id` | `write` | Optional | Unique code in org, valid tz (`R1`, `R4`) |
| `PATCH` | `/branches/{id}` | Update branch metadata / hours / archive | Session | `owner` (or `branch_manager` hours only) | `org_id` + branch scope | `write` | N/A | Cannot unset sole `is_main` branch (`R3`) |
| `POST` | `/branch-requests` | Submit verified branch addition request | Session | `owner`, `branch_manager` | Session `org_id` (no name-search attach `R10`) | `write` | Optional | Proposed name/code/address |
| `GET` | `/branch-requests` | List pending/past requests | Session | `owner`, `branch_manager` | Session `org_id` | `read` | N/A | Status filter |
| `POST` | `/branch-requests/{id}/decision` | Approve or reject branch request | Session | `owner` | Session `org_id` | `write` | Required | Enum `approved`/`rejected`, note |
| `GET` | `/staff` | List staff & branch assignments | Session | `owner`, `branch_manager` (Br) | `org_id` + branch scope | `read` | N/A | Cursor pagination |
| `POST` | `/staff` | Invite/create staff account & capabilities | Session | `owner` | Session `org_id` | `write` | Optional | Valid role != `super_admin`, valid `branch_ids` in org |
| `PATCH` | `/staff/{membership_id}` | Edit role, capabilities, branch assignments, status | Session | `owner` | Session `org_id` | `write` | N/A | Prevent demoting/archiving last `owner`; audited |

### Members & Digital Gym ID / QR (`M2`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/members` | Search/filter members (cursor paginated) | Session | `owner`, `branch_manager`, `staff` | `org_id` + branch scope | `read` | N/A | Query min 2 chars; NO public access (`R13`) |
| `POST` | `/members` | Create member (checks duplicate name warning) | Session | `owner`, `branch_manager`, `staff(can_register_member)` | `org_id` + valid `home_branch_id` | `write` | Optional | Name req, optional E.164 phone, `sms_consent` bool |
| `GET` | `/members/{id}` | Get member profile & active membership summary | Session | `owner`, `branch_manager`, `staff` | `org_id` + branch scope | `read` | N/A | UUID path param; `404` if cross-tenant |
| `PATCH` | `/members/{id}` | Edit profile (audited; `gym_id` immutable) | Session | `owner`, `branch_manager`, `staff(cap)` | `org_id` + branch scope | `write` | N/A | Rejects `gym_id` & `id` mutation (`R12`) |
| `POST` | `/members/{id}/archive` | Archive member (preserves history) | Session | `owner`, `branch_manager` | `org_id` + branch scope | `write` | Optional | Reason optional |
| `POST` | `/members/{id}/qr/issue` | Issue initial QR token (raw returned once) | Session | `owner`, `branch_manager`, `staff(can_generate_id)` | `org_id` + branch scope | `write` | Optional | Fails if active token exists (use regenerate) |
| `POST` | `/members/{id}/qr/regenerate` | Atomically revoke old QR & issue new CSPRNG token | Session | `owner`, `branch_manager`, `staff(can_generate_id)` | `org_id` + branch scope | `write` | Optional | Mandatory reason (`lost_card`, etc.) (`R15`) |
| `POST` | `/members/{id}/qr/revoke` | Revoke active QR without issuing replacement | Session | `owner`, `branch_manager` | `org_id` + branch scope | `write` | Optional | Mandatory reason |
| `POST` | `/members/{id}/photo` | Upload member photo (private `StorageProvider`) | Session | `owner`, `branch_manager`, `staff(cap)` | `org_id` + `tenants/{org_id}/` key | `write` | Optional | Magic-byte MIME (`jpg/png/webp`), size cap |
| `POST` | `/members/{id}/digital-id/artifact` | Store generated PDF/PNG ID artifact metadata | Session | `owner`, `branch_manager`, `staff(can_generate_id)` | `org_id` + branch scope | `write` | Optional | MIME (`pdf/png`), size cap |
| `GET` | `/files/{file_id}` | Authenticated private file download / signed redirect | Session | Any authorized role for file's scope | `org_id` + branch scope (`RLS`) | `read` | N/A | Blocks cross-tenant & quarantined files |

### Membership Plans, Assignments & Freezes (`M2`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/plans` | List membership plans | Session | Any org role | Session `org_id` | `read` | N/A | Active/archived filter |
| `POST` | `/plans` | Create plan (durations + branch scope `R21`) | Session | `owner` | Session `org_id` | `write` | Optional | Custom needs `duration_days > 0`; `price_centavos >= 0` |
| `PATCH` | `/plans/{id}` | Edit/archive plan (does not mutate historical subs) | Session | `owner` | Session `org_id` | `write` | N/A | Valid branch IDs in org |
| `POST` | `/members/{id}/memberships` | Assign or renew membership | Session | `owner`, `branch_manager`, `staff(can_manage_membership)` | `org_id` + branch scope | `write` | Required | Snapshot branch access, tz date calc |
| `GET` | `/members/{id}/memberships` | List member's membership history | Session | `owner`, `branch_manager`, `staff` | `org_id` + branch scope | `read` | N/A | Cursor pagination |
| `POST` | `/memberships/{id}/freezes` | Create/approve membership freeze (`R22`) | Session | `owner`, `branch_manager` (no back-date) | `org_id` + branch scope | `write` | Required | Policy min/max days, monthly+, no active check-in, back-date = `owner` + reason |
| `POST` | `/freezes/{id}/unfreeze` | End freeze early or on time; shift expiry by actual days | Session | `owner`, `branch_manager` | `org_id` + branch scope | `write` | Required | Computes `actual_frozen_days` server-side |

### Attendance & Offline Sync (`M2`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `POST` | `/attendance/check-in` | Explicit check-in (QR token OR manual Gym ID) | Session | `owner`, `branch_manager`, `staff(can_scan)` | `org_id` + assigned `branch_id` | `qr_scan` | Required | Reject dupe/frozen/expired/wrong branch (`R16`) |
| `POST` | `/attendance/check-out` | Explicit check-out (never toggle) | Session | `owner`, `branch_manager`, `staff(can_scan)` | `org_id` + assigned `branch_id` | `qr_scan` | Required | Active session required (`R16`) |
| `POST` | `/attendance/sync` | Sync offline batch (max 50 items, savepoint per item) | Session | `owner`, `branch_manager`, `staff(can_scan)` | `org_id` + assigned `branch_id` | `sync` | Required (per item) | `device_captured_at`, drift/age check (`R18`) |
| `GET` | `/attendance` | List attendance sessions & filter `needs_review`/`rejected` | Session | `owner`, `branch_manager`, `staff` | `org_id` + branch scope | `read` | N/A | Date range & status allowlist |
| `POST` | `/attendance/{id}/correct` | Audited correction keeping original snapshot | Session | `owner`, `branch_manager` | `org_id` + branch scope | `write` | Required | Mandatory `reason`; `check_out >= check_in` |
| `POST` | `/attendance/{id}/review` | Approve or reject offline `needs_review` record | Session | `owner`, `branch_manager` | `org_id` + branch scope | `write` | Required | Decision enum + reason |

### Finance — Gym-to-Member Domain Only (`M3`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/finance/payments` | List payments (cursor paginated) | Session | `owner`, `branch_manager` (Br), `staff` (Own shift) | `org_id` + branch/own scope | `read` | N/A | Date/status/method filter |
| `POST` | `/finance/payments` | Record manual payment (pending or confirmed) | Session | `owner`, `branch_manager`, `staff(can_record_payment)` | `org_id` + assigned `branch_id` | `write` | Required | `amount_centavos > 0`, NO card fields (`R24`) |
| `POST` | `/finance/payments/{id}/confirm` | Confirm pending payment & issue Payment Record ID | Session | `owner`, `branch_manager`, `staff(can_record_payment)` | `org_id` + branch scope | `write` | Required | Only `pending` → `confirmed` (`R20`) |
| `GET` | `/finance/payments/{id}/receipt` | Printable Payment Record (Not an Official Receipt) | Session | `owner`, `branch_manager`, `staff` | `org_id` + branch scope | `read` | N/A | Confirmed payment only |
| `POST` | `/finance/payments/{id}/refunds` | Full or partial refund retaining original branch | Session | `owner` (or `branch_manager` w/ `can_refund`) | `org_id` + original `branch_id` | `write` | Required | Sum refunds ≤ original amount; mandatory `reason` |
| `GET` | `/finance/expenses` | List operating expenses | Session | `owner`, `branch_manager` (Br) | `org_id` + branch scope | `read` | N/A | Date/category filter |
| `POST` | `/finance/expenses` | Record operating expense | Session | `owner`, `branch_manager` (Br) | `org_id` + assigned `branch_id` | `write` | Required | `amount_centavos > 0`, category, date |
| `POST` | `/finance/adjustments` | Record signed financial adjustment | Session | `owner` only | `org_id` + `branch_id` | `write` | Required | `delta_centavos != 0`, mandatory `reason` |
| `GET` | `/finance/summary` | Gross, Refunds, Net Revenue, Expenses, Operating Profit | Session | `owner`, `branch_manager` (Br) | `org_id` + branch scope (`R26`) | `read` | N/A | Distinguishes gross vs net vs profit (`R25`) |

### Notifications, Dashboard, Audit & Admin (`M1`–`M3`)
| Method | Path | Purpose | AuthN | AuthZ | Tenant Scoping | Rate Limit | Idempotency | Key Validation |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/notifications/logs` | View SMS delivery/suppression/failure logs (masked phone) | Session | `owner`, `branch_manager` (Br) | `org_id` + branch scope | `read` | N/A | Never returns raw `phone_e164` (`R27`) |
| `POST` | `/members/{id}/sms-consent` | Record consent or opt-out | Session | `owner`, `branch_manager`, `staff(cap)` | `org_id` + branch scope | `write` | Optional | Boolean + source |
| `GET` | `/dashboard/summary` | Minimal MVP owner dashboard (distinct unique vs sessions) | Session | `owner`, `branch_manager` (Br) | `org_id` + branch scope | `read` | N/A | Uses branch tz (`R28`) |
| `GET` | `/help/guides` | In-app Learning Center guides (version-tagged) | Session | Any org role | Platform static content | `read` | N/A | Distinguishes tutorial/rec/alert |
| `GET` | `/audit-logs` | View org audit trail | Session | `owner` (Org), `branch_manager` (Br ops) | `org_id` (`is_platform_event=false`) | `read` | N/A | Cursor pagination, date range |
| `POST` | `/admin/inspect` | Super Admin audited break-glass read (`R34`) | Session | `super_admin` | Target `org_id` + mandatory `reason` | `auth` | N/A | Min 15-char ticket/justification; logs first |
| `GET` | `/health` | Liveness/readiness check (no tenant data) | Public | Public | None | `read` | N/A | None |

## 3. Reserved Post-MVP Endpoints (Outline Only)

`/api/v1/subscriptions/*` (billing/plans/entitlements), `/api/v1/storage/*` (quotas/snapshots), `/api/v1/admin/deletions/*` (7-stage workflow), `/api/v1/analytics/*` (historical/branch comparison), `/api/v1/gymrank/*` (opt-in leaderboards), `/api/v1/relationships/*` & `/api/v1/sharing-grants/*` (parent/franchise reporting).
