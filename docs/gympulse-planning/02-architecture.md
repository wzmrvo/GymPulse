# GYMPULSE — System Architecture

**Architecture Style:** Modular Monolith (`R36`, `ASM-08`) · **Runtime:** TypeScript / Hono Web-Standard API (`ASM-01`) · **Data:** Shared PostgreSQL 16+ with `FORCE RLS` (`ASM-02`).

## 1. System Context & Container Diagrams

```mermaid
flowchart TB
    Owner["Gym Owner / Branch Manager"]
    Staff["Front-Desk Staff (PWA / Mobile / Desktop)"]
    SuperAdmin["Super Admin (Platform Operator)"]
    Parent["Parent / Brand Admin (Post-MVP)"]
    Member["Gym Member (No Login, Physical/Digital ID)"]

    GYMPULSE["GYMPULSE SaaS Platform"]
    SmsExt["SMS Provider (Mock S0 / PH Gateway S1+)"]
    PayExt["SaaS Payment Gateway (Post-MVP)"]
    BackupExt["Off-Provider Encrypted Backup Store"]

    Owner -->|"Studio Portal (HTTPS)"| GYMPULSE
    Staff -->|"QR Scan / Offline Check-in (PWA)"| GYMPULSE
    SuperAdmin -->|"Audited Admin Console"| GYMPULSE
    Parent -.->|"Approved Aggregate Summaries"| GYMPULSE
    Member -.->|"Presents QR / Gym ID to Staff"| Staff

    GYMPULSE -->|"SmsProvider Interface"| SmsExt
    GYMPULSE -.->|"Post-MVP Billing"| PayExt
    GYMPULSE -->|"Nightly Encrypted pg_dump"| BackupExt
```

```mermaid
flowchart LR
    subgraph Client["Client Layer"]
        PWA["Web App / PWA (Cloudflare Pages)<br/>IndexedDB Offline Queue"]
    end

    subgraph Runtime["Modular Monolith API (Hono TypeScript)"]
        Edge["S0/S1: Cloudflare Workers<br/>S2: Node/Bun Docker (AWS ECS/Fargate)"]
        MW["AuthN + RBAC + Tenant Context + Rate Limit"]
        Mods["11 Bounded Modules (R36)"]
        Jobs["Job Runner (Cron/Queues S1 -> Dedicated Worker S2)"]
        Edge --> MW --> Mods
        Jobs --> Mods
    end

    subgraph Data["Data & External Abstractions"]
        PG[("PostgreSQL 16+ w/ FORCE RLS<br/>S0/S1: Neon SG (ap-southeast-1)<br/>S2: AWS RDS SG")]
        Store["StorageProvider<br/>S0: Local MinIO / FS<br/>S1+: Cloudflare R2 / AWS S3"]
        SMS["SmsProvider<br/>S0: MockSmsProvider<br/>S1+: PH Gateway"]
    end

    PWA -->|"HTTPS /api/v1 (JSON)"| Edge
    Mods -->|"SET LOCAL org_id (via Hyperdrive/Pool)"| PG
    Mods -->|"Private Presigned / Proxied"| Store
    Jobs -->|"Idempotent Dispatch"| SMS
```

## 2. Modular Monolith Boundaries (All 11 Modules — `R36`)

No microservices. Each module owns its database tables, domain services, Zod validation schemas, and HTTP routes under `src/modules/<name>/`. Cross-module writes go through exported service functions inside the same database transaction — never direct table mutations across module boundaries.

| Module | MVP Phase | Owned Tables (from `schema.proposed.sql`) | Public Internal Interface | Key Dependencies |
|---|---|---|---|---|
| `organizations` | M1 | `organizations`, `brands`, *(outline: `organization_relationships`, `data_sharing_grants`)* | `getOrgContext()`, `updateOrgProfile()` | `administration` (audit) |
| `branches` | M1 | `branches`, `branch_addition_requests` | `assertBranchAccess()`, `getBranchTimezone()` | `organizations` |
| `administration` | M1 (core) / Post-MVP (console) | `users`, `sessions`, `organization_memberships`, `staff_branch_assignments`, `audit_logs`, *(outline: `legal_holds`, `deletion_requests`, `storage_usage_snapshots`)* | `authenticate()`, `authorize()`, `writeAuditEvent()` | None (foundation) |
| `members` | M2 | `members`, `member_qr_tokens`, `stored_files` | `findByGymId()`, `resolveQrTokenHash()`, `getMemberSummary()` | `organizations`, `branches`, `StorageProvider` |
| `memberships` | M2 | `membership_plans`, `membership_plan_branches`, `member_memberships`, `member_membership_branches`, `membership_freezes` | `evaluateAccessForBranch()`, `isFrozenAt()`, `extendExpiry()` | `members`, `branches` |
| `attendance` | M2 | `attendance_sessions`, `attendance_corrections` | `checkIn()`, `checkOut()`, `syncOfflineBatch()`, `flagStaleSessions()` | `members`, `memberships`, `branches` |
| `finance` | M3 | `member_payments`, `member_refunds`, `operating_expenses`, `financial_adjustments` | `recordPayment()`, `issueRefund()`, `getDailySummary()` | `members`, `memberships`, `branches` |
| `notifications` | M3 | `notification_logs` | `scheduleExpiryReminders()`, `dispatchSmsBatch()` | `memberships`, `members`, `SmsProvider` |
| `analytics` | M3 (minimal) / Post-MVP (deep) | *(outline: `daily_branch_metrics`)* | `getOwnerDashboard()`, *(post-MVP: `refreshDailyMetrics()`)* | `attendance`, `members`, `finance` |
| `gymrank` | Post-MVP | *(outline: `gymrank_enrollments`, `gymrank_periods`, `gymrank_scores`)* | `computePeriodRankings()`, `getPublicLeaderboard()` | `analytics`, `organizations` |
| `subscriptions` | Post-MVP | *(outline: `subscription_plans`, `organization_subscriptions`, `saas_invoices`, `saas_payments`, `entitlement_overrides`)* | `checkEntitlement()`, `getQuotaUsage()` | `organizations`, `administration` |

## 3. Provider-Independent Interfaces (`R37`)

Conceptual interface contracts (no application code committed):

| Interface | Methods | S0 Implementation | S1 / S2 Implementations | Key Rules |
|---|---|---|---|---|
| `StorageProvider` | `putObject(key, bytes, contentType, metadata)`, `getObject(key)`, `deleteObject(key)`, `getSignedReadUrl(key, ttlSec)` | `LocalMinioStorage` (Docker) or local FS adapter (no card needed) | Cloudflare R2 (S3-compatible) → AWS S3 (`ap-southeast-1`) | Key MUST start with `tenants/{org_id}/`; private bucket only; zero public listing |
| `SmsProvider` | `send({ toE164, body, senderId, idempotencyKey }) → { providerMsgId, status, errorCode }` | `MockSmsProvider` (writes masked record to test sink) | PH gateway adapter (e.g., Semaphore / Twilio / Vonage — undecided) | Never log raw `toE164` in general logs; enforce PH 11-char Sender ID |
| `JobQueue` | `enqueue(jobName, tenantContext, payload, idempotencyKey)` | In-process/DB-polled runner or Cloudflare Cron | Cloudflare Queues (S1) → AWS SQS / BullMQ (S2) | Every job carries verified `organization_id`; idempotent handlers only |
| `DatabaseClient` | `withTenantTx(ctx, fn)` | Local Postgres 16 (Docker) | Neon PostgreSQL (S0/S1 via Hyperdrive/serverless pool) → AWS RDS SG (S2) | Executes `SET LOCAL app.current_organization_id` & `SET LOCAL app.is_super_admin` inside `BEGIN ... COMMIT` |

## 4. Background Jobs & Scheduling Design

| Job Name | Cadence / Trigger | MVP? | Tenant Scope | Idempotency Key | Notes |
|---|---|---|---|---|---|
| `sms.schedule_expiry_reminders` | Daily (per branch local morning window) | M3 | Iterates orgs explicitly; sets `SET LOCAL` per org | `{org_id}:{membership_id}:{step}:{expiry_date}` | Skips `frozen`, opted-out, missing consent; steps: `7d`, `3d`, `0d` (`PROPOSED`) |
| `sms.dispatch_pending` | Every 5–15 min (or queue trigger) | M3 | Per job `organization_id` | `notification_logs.id` | Bounded retries (e.g., max 3); marks `failed` for staff visibility |
| `attendance.flag_stale_sessions` | Hourly | M2 | Per org / branch timezone | `{session_id}:stale_flagged` | Flags `checked_in` > 12h (`ASM-11`) as `unfinished` |
| `memberships.expire_due` | Hourly / daily | M2 | Per org / branch timezone | `{membership_id}:expired:{date}` | Moves past-grace active plans to `expired`; auto-unfreezes due freezes |
| `backup.nightly_pg_dump` | Nightly (UTC off-peak) | M4 | Platform operator (outside RLS via backup role) | `backup-YYYY-MM-DD` | Runs in external CI/runner; encrypts & pushes off-provider (`10`) |
| `analytics.aggregate_daily` | Nightly | Post-MVP | Per org | `{org_id}:{branch_id}:{date}` | Populates `daily_branch_metrics` |
| `gymrank.compute_period` | Periodic | Post-MVP | Platform aggregate (opt-in only) | `{period_id}:{org_id}` | Reads accepted non-frozen attendance only |

## 5. Offline Attendance Sync Architecture (`R18`, `ASM-04`, `ASM-10`, `ASM-13`)

**Why Option A (`PROPOSED`, `ASM-04`) is selected over Option B:**
- **PWA Local Storage:** Installable web app with Service Worker caching the app shell + IndexedDB queue storing pending attendance events (`idempotency_key`, `action: 'check_in'|'check_out'`, `identifier_type: 'qr'|'gym_id'`, `identifier_value`, `branch_id`, `device_captured_at`, `staff_user_id`, `offline: true`).
- **Sync Protocol:** When connectivity returns (or staff taps "Sync Now"), batches of up to 50 events POST to `/api/v1/attendance/sync`. Each event runs independently in its own savepoint so one invalid scan never fails the whole batch.
- **No Silent Drops:** Server returns exact per-item disposition: `accepted`, `rejected` (with `reason_code`), or `needs_review` (clock drift > 15 min OR age > 24h placeholder, `ASM-10`). Rejected and `needs_review` items stay visible in the manager queue.
- **Option B Trade-Off (Documented Alternative):** Caching an encrypted snapshot of the branch's active member roster locally enables instant offline pass/fail decisions, **but** increases complexity (key rotation, delta sync, revocation lag) and creates sensitive personal-data-at-rest exposure on staff smartphones (RA 10173 risk if a phone is lost/stolen). Deferred unless pilot gyms prove Option A is operationally insufficient.

## 6. Digital Gym ID Rendering Strategy (Workers 10 ms CPU Constraint)

Cloudflare Workers Free limits CPU time to **10 ms per invocation** (`VERIFIED`, `03`), which rules out headless Chromium/Puppeteer and heavy server-side image encoding.
- **MVP Strategy:**
  1. **Server** generates the random 256-bit CSPRNG QR token (`ASM-12`), hashes it (SHA-256) into `member_qr_tokens`, and returns the raw token *once* over authenticated HTTPS (or encrypted display payload for re-printing by authorized staff only via a short-lived signed view).
  2. **SVG / Pure-JS PDF / Canvas Print:** Build card layout using crisp vector SVG + QR matrix rendered client-side (for instant preview, PNG download via HTML5 Canvas, and bond/photo/PVC print CSS `@page` rules). Optionally upload the rendered PDF/PNG artifact to `StorageProvider` via authenticated `POST /members/{id}/digital-id/artifact` so branch storage usage and re-downloads stay tracked in `stored_files`.
  3. **S2 Upgrade Path:** Once on AWS ECS/Fargate (Node/Bun Docker), move server-side PDF/PNG batch card rendering into a dedicated background worker behind the same API contract with zero frontend breaking changes.

## 7. Portability & Anti-Lock-In Checklist

- Standard SQL migrations (plain PostgreSQL 16+ DDL; zero Neon-only or Supabase-only SQL extensions).
- All secrets & provider toggles via environment variables (`STORAGE_DRIVER`, `SMS_DRIVER`, `DATABASE_URL`, `QUEUE_DRIVER`).
- `Dockerfile` and `docker-compose.yml` added in M1 for local dev parity (PostgreSQL 16 + MinIO + API + Web).
- Zero reliance on Vercel-specific features, Supabase Auth/PostgREST, or Cloudflare Durable Objects in core domain modules.
