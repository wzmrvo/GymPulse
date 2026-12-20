# GYMPULSE — Data Model & Storage Design

**Proposed DDL:** [schema.proposed.sql](file:///c:/Users/Admin/Projects/GymPulse/docs/gympulse-planning/schema.proposed.sql) (**NOT executed — awaiting owner approval**).
**Engine:** Standard PostgreSQL 16+ (`R37`), Shared DB + `organization_id` + `FORCE ROW LEVEL SECURITY` (`ASM-02`).

## 1. Core Entity-Relationship Diagram (M1–M4)

```mermaid
erDiagram
    organizations ||--o{ branches : "owns"
    organizations ||--o{ organization_memberships : "has staff"
    organizations ||--o{ members : "owns"
    organizations ||--o{ membership_plans : "offers"
    organizations ||--o{ member_payments : "records"
    organizations ||--o{ stored_files : "owns"
    organizations ||--o{ audit_logs : "logs"
    brands ||--o{ organizations : "optional label"

    users ||--o{ organization_memberships : "belongs to"
    users ||--o{ sessions : "authenticates"
    organization_memberships ||--o{ staff_branch_assignments : "scoped to"
    branches ||--o{ staff_branch_assignments : "assigns"
    branches ||--o{ branch_addition_requests : "requested"

    members ||--o{ member_qr_tokens : "has QR"
    members ||--o{ member_memberships : "holds"
    members ||--o{ attendance_sessions : "checks in"
    members ||--o{ notification_logs : "receives SMS"

    membership_plans ||--o{ membership_plan_branches : "permits"
    membership_plans ||--o{ member_memberships : "instantiates"
    member_memberships ||--o{ member_membership_branches : "accesses"
    member_memberships ||--o{ membership_freezes : "paused by"

    branches ||--o{ attendance_sessions : "originates"
    attendance_sessions ||--o{ attendance_corrections : "amended by"

    branches ||--o{ member_payments : "originates"
    member_payments ||--o{ member_refunds : "refunded by"
    branches ||--o{ operating_expenses : "incurs"
    branches ||--o{ financial_adjustments : "adjusts"
```

## 2. Table Dictionary (M1–M4 Full Schema)

Every tenant table carries `organization_id UUID NOT NULL` and exposes `UNIQUE (organization_id, id)` so child tables enforce **composite foreign keys `(organization_id, parent_id)`** — making cross-tenant FK linkage impossible at the DB layer (`R8`, `R9`).

| Table | Domain | Tenant / Branch Scope | Key Constraints & Indexes | RLS Policy |
|---|---|---|---|---|
| `brands` | Platform | Global (label only; never grants tenant access — `R5`) | `UNIQUE(slug)` | Read-only to authenticated users; write `super_admin` |
| `users` | Platform | Global identity (login credential for staff/owners/super admins) | `UNIQUE(email)` (`CITEXT`), `password_hash`, NO member logins (`R11`) | Self-read/update; `super_admin` audited |
| `sessions` | Platform | Bound to `user_id` + active `organization_id` (nullable only for `super_admin`) | `token_hash UNIQUE`, `expires_at`, `revoked_at` | Owner user or auth layer only |
| `organizations` | M1 | Root tenant (`id` = `organization_id`) | `UNIQUE(slug)`, `default_timezone`, `currency_code`, `freeze_policy_json` | `id = app_current_org_id()` or `app_is_super_admin()` |
| `branches` | M1 | `organization_id` | Partial unique `(organization_id) WHERE is_main = TRUE` (`R3`); `timezone` | `org_id` match + `FORCE RLS` |
| `branch_addition_requests` | M1 | `organization_id` + optional `target_branch_id` | `status` (`pending`/`approved`/`rejected`), `verification_code_hash` (`R10`, `ASM-16`) | `org_id` match + `FORCE RLS` |
| `organization_memberships` | M1 | `organization_id` + `user_id` | `UNIQUE(organization_id, user_id)`, `role` enum (4 launch roles `ASM-03`), `capabilities JSONB` | `org_id` match + `FORCE RLS` |
| `staff_branch_assignments` | M1 | `organization_id` + `branch_id` + `org_membership_id` | Composite FK to `branches` & `organization_memberships` | `org_id` match + `FORCE RLS` |
| `audit_logs` | M1 | `organization_id` (NULL allowed **only** if `is_platform_event = TRUE`) | Append-only (no UPDATE/DELETE grant), idx `(org_id, created_at DESC)`, `(entity_type, entity_id)` | `org_id` match (or `super_admin` for platform events) |
| `members` | M2 | `organization_id` + `home_branch_id` | Immutable `id` (`member_id`), `UNIQUE(organization_id, gym_id)` (`R12`, `R14`), `sms_consent`, `sms_opted_out_at`, **NO password column** (`R11`) | `org_id` match + `FORCE RLS` |
| `member_qr_tokens` | M2 | `organization_id` + `member_id` | `token_hash UNIQUE` (SHA-256 of 256-bit CSPRNG, `ASM-12`), partial unique `(org_id, member_id) WHERE status='active'` | `org_id` match + `FORCE RLS` |
| `membership_plans` | M2 | `organization_id` | `duration_type` (daily/weekly/monthly/quarterly/annual/custom `R21`), `price_centavos BIGINT`, `branch_access_scope` | `org_id` match + `FORCE RLS` |
| `membership_plan_branches` | M2 | `organization_id` + `branch_id` | Composite PK `(plan_id, branch_id)` | `org_id` match + `FORCE RLS` |
| `member_memberships` | M2 | `organization_id` + `originating_branch_id` | `start_date`, `original_end_date`, `current_end_date`, `status` (`pending`/`active`/`frozen`/`grace`/`expired`/`cancelled`) | `org_id` match + `FORCE RLS` |
| `member_membership_branches` | M2 | `organization_id` + `branch_id` | Explicit snapshot of permitted branches when assigned | `org_id` match + `FORCE RLS` |
| `membership_freezes` | M2 | `organization_id` + `branch_id` + `member_membership_id` | `requested_start`, `requested_end`, `actual_end`, `actual_days`, `is_backdated`, `approved_by`, `reason` (`R22`) | `org_id` match + `FORCE RLS` |
| `attendance_sessions` | M2 | `organization_id` + `branch_id` + `member_id` | `UNIQUE(org_id, idempotency_key)`, partial unique `(org_id, member_id) WHERE status='checked_in' AND sync_status='accepted'`, `device_captured_at`, `server_received_at`, `is_offline`, `sync_status` (`R16`–`R18`) | `org_id` match + `FORCE RLS` |
| `attendance_corrections` | M2 | `organization_id` + `branch_id` + `attendance_session_id` | Immutable prior/new JSONB snapshot + mandatory `reason` + `corrected_by` (`R16`) | `org_id` match + `FORCE RLS` |
| `stored_files` | M2 | `organization_id` + nullable `branch_id` | `object_key UNIQUE` (`tenants/{org_id}/...`), `size_bytes`, `sha256`, `retention_class`, `malware_scan_status` | `org_id` match + `FORCE RLS` |
| `member_payments` | M3 | `organization_id` + `branch_id` | **Gym-to-member domain ONLY (`R23`)**; `amount_centavos BIGINT`, `payment_method`, `status` (`pending`/`confirmed`/`voided`), `receipt_number`, `UNIQUE(org_id, idempotency_key)`, NO card data (`R24`) | `org_id` match + `FORCE RLS` |
| `member_refunds` | M3 | `organization_id` + `branch_id` (copied from original payment) | Composite FK to `member_payments`, `amount_centavos > 0`, mandatory `reason`, `approved_by` (`R24`, `R25`) | `org_id` match + `FORCE RLS` |
| `operating_expenses` | M3 | `organization_id` + `branch_id` | `amount_centavos > 0`, `category`, `expense_date`, `recorded_by`, `receipt_file_id` | `org_id` match + `FORCE RLS` |
| `financial_adjustments` | M3 | `organization_id` + `branch_id` | Signed `delta_centavos BIGINT`, mandatory `reason`, `approved_by`, linked entity | `org_id` match + `FORCE RLS` |
| `notification_logs` | M3 | `organization_id` + nullable `branch_id` + `member_id` | `UNIQUE(org_id, schedule_step_key)` (once-only idempotency `R27`), `phone_masked` (never raw phone in general logs), `provider_msg_id`, `status` | `org_id` match + `FORCE RLS` |

## 3. Outline Tables Included for Post-MVP Hooks (No Rewrite Required)

Detailed in [12-later-phases-outline.md](file:///c:/Users/Admin/Projects/GymPulse/docs/gympulse-planning/12-later-phases-outline.md); DDL stubs appear at the bottom of `schema.proposed.sql`:
- **Parent/Franchise Sharing (`R5`–`R7`):** `organization_relationships`, `data_sharing_grants` (explicit, scoped, revocable, audited).
- **SaaS Billing & Entitlements (`R23`, `R31`–`R33`):** `subscription_plans`, `organization_subscriptions`, `saas_invoices`, `saas_payments` (strictly separate from `member_payments`), `entitlement_overrides`.
- **Storage & Deletion (`R35`):** `storage_usage_snapshots`, `legal_holds`, `deletion_requests`.
- **Historical Analytics & GymRank (`R28`–`R30`):** `daily_branch_metrics`, `gymrank_enrollments`, `gymrank_periods`, `gymrank_scores`.

## 4. High-Volume Entities, Indexing & Partitioning Strategy

| Entity | Expected Growth Driver | Primary Access Patterns | MVP Indexes | Future Scaling Hook (Stage 3) |
|---|---|---|---|---|
| `attendance_sessions` | Highest write volume (multiple scans/member/week) | Active session lookup; daily branch log; unique visitor vs session count | `(org_id, branch_id, check_in_at DESC)`, `(org_id, member_id, check_in_at DESC)`, partial active idx, partial `sync_status='needs_review'` idx | Range partition by `check_in_at` (monthly/quarterly) + `daily_branch_metrics` rollup |
| `member_payments` & `member_refunds` | Medium–High (renewals + walk-ins) | Daily/monthly branch revenue; member payment history; reconciliation | `(org_id, branch_id, paid_at DESC) WHERE status='confirmed'`, `(org_id, member_id, paid_at DESC)` | Append-only ledger; cursor pagination on `(paid_at, id)` |
| `audit_logs` | High (every sensitive mutation & Super Admin view) | Compliance review; entity change timeline | `(org_id, created_at DESC)`, `(org_id, entity_type, entity_id, created_at DESC)` | Yearly/monthly partition + cold archive export after approved retention (`D-025`) |
| `notification_logs` | Medium (scheduled expiry reminders) | Dispatch queue poll; failed send review; dedupe | Partial `(status, next_attempt_at) WHERE status IN ('queued','retrying')`, `UNIQUE(org_id, schedule_step_key)` | Partition by `created_at`; purge body/metadata per retention policy |

**Pagination Rule:** All high-volume list queries use **keyset/cursor pagination** (never unbounded `OFFSET`) over indexed `(sort_ts, id)` tuples.
**Money Representation (`ASM-15`):** All monetary columns use `BIGINT` minor units (`*_centavos`) plus explicit `currency_code` (default `PHP`) — zero floating-point rounding bugs.

## 5. Retention, Immutability & Storage Ownership Model (`R29`, `R35`, `R39`)

- **Append-Only Financial & Attendance History:** Application DB role `gympulse_app` holds **no `DELETE` grant** on `member_payments`, `member_refunds`, `operating_expenses`, `financial_adjustments`, `attendance_sessions`, `attendance_corrections`, or `audit_logs`. Mistakes are reversed via linked refunds, adjustments, or audited corrections preserving original values.
- **Storage Retention Classes (`stored_files.retention_class`):**
  - `safe_temp` — expired temporary uploads / abandoned multipart fragments / verified orphans (safe deletion candidates).
  - `conditional` — old exports, superseded generated PDFs, obsolete documents (eligible per approved policy `D-025`).
  - `protected` — financial receipt attachments, legal records, active member photos while retained, records under `legal_holds` (never auto-deleted).
- **Physical Reclamation Reminder (`R35`):** Deleting a DB row does NOT automatically shrink PostgreSQL disk files or delete object-storage versions/backups; deletion jobs must verify object removal and track `storage_usage_snapshots` separately for live DB, object storage, temp, and backups.
