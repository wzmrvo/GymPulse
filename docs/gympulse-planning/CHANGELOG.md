# GYMPULSE Changelog — Product Refinement & Migrations `0011`–`0018`

## Security, Correctness & UX Refinement Pass (`main` after `97376ed`)
- **P0 SMS Monetization Safeguard (`Tested` — typecheck/build; live SMS provider still `Blocked` pending credentials):**
  - Added `refundSmsCreditsAtomic(...)` in `apps/api/src/modules/subscriptions/sms-credits.service.ts` (idempotent `adjustment` ledger credit protected by org advisory lock).
  - Updated `apps/api/src/modules/notifications/notifications.routes.ts` to catch `sms.send(...)` exceptions and automatically refund 1 SMS credit whenever delivery fails or throws, preventing gyms from losing paid credits on provider errors.
- **P0 Kiosk Double-Tap Race Guard (`Implemented` — needs live concurrent kiosk QA):**
  - Updated `apps/api/src/modules/attendance/kiosk.routes.ts` to lock the resolved `members` row (`FOR UPDATE`) and reject soft-deleted/archived members before checking `ALREADY_CHECKED_IN` or checking out.
- **P1 Member Branch-Scope Isolation (`Implemented`):**
  - Enforced `assertBranchScope(auth, home_branch_id)` and `deleted_at IS NULL` across `GET /members`, `GET /members/:id`, `GET /members/:id/profile`, `PATCH /members/:id`, `POST /members/:id/archive`, `POST /members/:id/sms-consent`, `POST /members/:id/qr/issue`, `POST /members/:id/qr/regenerate`, `POST /members/:id/qr/revoke`, and `POST /members/:id/photo`.
- **P2 Owner & Public Copy Consistency (`Implemented`):**
  - Removed remaining internal terms (`tenant`, `PII`, `member namespace`, `audit log`) from owner/public-facing screens: `BranchesPage.tsx`, `DataManagementPage.tsx`, `RelationshipsPage.tsx`, `GymRankPage.tsx`, `OrganizationPage.tsx`, and `PublicPricingPreviewPage.tsx`.
- **Status Snapshot:**
  - `Production Ready` / live-external dependencies **still pending human/provider setup**: real SMS provider (e.g., Semaphore API key), real online payment gateway webhooks (PayMongo/Xendit), external backup destination, trademark/legal review (`NEEDS_LEGAL_REVIEW`), and Stage A retention sign-off.
  - `Tested` in this pass: `pnpm typecheck` (exit 0), `pnpm lint:boundaries` (11 modules, 0 violations), `pnpm test:unit` (34/34 passed), real-PostgreSQL RLS suite (`9/9` files, `60/60` passed with `--testTimeout=60000`), `pnpm build` (exit 0, `vite build` in `3.18s`).

## Recent Migrations & Features (`0017`–`0018`, on `main`)
- **`0017_super_admin_org_delete.sql`** — Added `SECURITY DEFINER` `super_admin_delete_organization(...)` and Super Admin UI confirmation controls. *(Note: permanent org deletion requires strict Stage A governance review before production use.)*
- **`0018_full_permanent_deletion.sql`** — Added `purge_member_permanently`, `purge_file_permanently`, and `purge_attendance_permanently` with physical object cleanup.

## Branch `feat/subscription-v4` (merged to `main`)

### Migration `0016_v41_onboarding_import_access.sql`
- Added self-serve cancel columns on `organization_subscriptions`: `cancel_at_period_end`, `cancel_reason`, `cancelled_at`.
- Added payment void audit columns on `member_payments`: `void_reason`, `voided_at`, `voided_by_user_id`.
- Updated `platform_configs['subscriptions.policy']` with `activeMemberWindowDays: 30`, `reverseTrialEnabled: true`, `reverseTrialDays: 30`, `graceDays: 7`, `priceChangeNoticeDays: 60`.
- Added **3 new FORCE-RLS tenant tables (38 → 41 total)**:
  - `onboarding_progress`
  - `member_import_jobs`
  - `access_decisions`
- **v4.1 Features Built:**
  - Pure shared active-member evaluator (`packages/shared/src/active-member.ts`) + `GET /api/v1/subscription/active-members-explain`.
  - Self-serve period-end cancel (`POST /api/v1/subscription/cancel`) & renewal downgrade (`POST /api/v1/subscription/downgrade`) with free CSV export offered first.
  - Payment void endpoint (`POST /api/v1/finance/payments/:id/void`) preserving original row & audit trail.
  - Onboarding Wizard (`/onboarding`, `GET /api/v1/onboarding/wizard`, `POST /api/v1/onboarding/wizard/step`).
  - CSV Member Import (`/api/v1/members/import/*` with template, column mapping, dry-run validation, duplicate detection, downloadable error CSV, idempotent commit, soft-cap guard).
  - P1 Hardware-independent Access Decision API (`POST /api/v1/access/decide`, `GET /api/v1/access/decisions`).
  - P1 Platform Monitor (`GET /api/v1/admin/platform-monitor`, Neon `"not connected"` honesty) + explicit org lifecycle actions (`POST /api/v1/admin/platform-monitor/organizations/:id/lifecycle`).

### Migration `0015_subscription_v4_foundation.sql`
- Extended `subscription_plans` with `extra_branch_tiers_json`, `per_extra_branch_json`, `included_storage_bytes`, `report_history_months`, `profile_limit`, `annual_months_free`, `price_version`.
- Replaced NULL-as-unlimited defaults with explicit v4 values for `solo_gym` (₱1,290/mo, 1/1 br, 150 members, 3 staff, 5 GB, 100 SMS), `multi_branch` (₱2,490/mo, 2 incl / 5 max, +₱990 extra, 800 members, 10 staff, 25 GB, 300 SMS), and `enterprise` (₱5,990/mo, 6 incl / 25 max self-serve, +₱790/+₱590 extra, 5,000 members, 30 staff, 100 GB, 1,000 SMS).
- Seeded v4 `subscription_addons` (`storage_10gb`, `seats_5`, `sms_500`, `sms_2000`, `sms_10000`, `setup_import`) and archived legacy `sms_pack_500`, `extra_storage_5gb`.
- Extended `organization_subscriptions` (`read_only` status, `price_version`, `reverse_trial_active`, `pending_plan_id`, `pending_plan_effective_at`, `pending_branch_count`, `notice_sent_at`, `refund_policy_note`, `annual_saved_centavos`), `subscription_billing_records` (sequential `invoice_number`/`receipt_number`, `saas_invoice_seq`, `saas_receipt_seq`), `organizations` (`lifecycle_status`, `closure_requested_at`, `closure_reason`, `phone_verified_at`), `members` (`deleted_at`, `deleted_by`, `delete_reason`, `anonymized_at`), `attendance_sessions` (`deleted_at`, `deleted_by`, `delete_reason`), `organization_memberships.access_profile_id`.
- Added **6 new FORCE-RLS tenant tables (32 → 38 total)**:
  - `sms_credit_ledger`
  - `billing_nudges`
  - `staff_access_profiles`
  - `member_erasure_requests`
  - `org_usage_events`
  - `org_usage_monthly_rollup`
- Seeded `platform_configs` keys: `subscriptions.policy`, `billing.nudges`, `cost_to_serve.unit_costs`; updated `storage.thresholds` (80% warning, 100% + 5% grace).

## Previous Migrations on `main` (`ace057e`)

- **`0011_m8_subscriptions_entitlements.sql`** — Introduced 3-tier subscription schema, provisioning preview state, pricing snapshots, add-ons, discounts, and subscription history.
- **`0012_official_three_plans.sql`** — Removed legacy `local`/`growth`/`network`/`global` plans and enforced official 3 primary tiers (`solo_gym`, `multi_branch`, `enterprise`).
- **`0013_plan_badge_colors.sql`** — Configured verified seal colors (`#111827` Black Solo Gym, `#0066FF` Blue Multi-Branch, `#D4AF37` Gold Enterprise).
- **`0014_m8_plan_delete_safety.sql`** — Added safe plan deletion with organization reassignment & audit tracking.

## Features Built in `feat/subscription-v4`
- **P0:** Pure shared quote engine (`packages/shared/src/quote-engine.ts`) with G1–G7 guards, owner-seat exclusion fix, per-extra-branch growth, GB byte storage + 5% grace + advisory lock, soft member cap, atomic SMS credit ledger + trial cap (20), billing nudges engine, `ManualBillingProvider` sequential invoices/receipts, `ConsoleSmsProvider`, configurable Staff Access Profiles + privilege-escalation protection, Stage A Data Governance (immutable payments `403 PAYMENT_DELETE_FORBIDDEN`, soft-delete/restore, 5s countdown + typed `DELETE` member anonymization, erasure requests, org closure request), Owner `/data-management` UI, GB/SMS/nudges/line-item quotes on Studio & public `/pricing`.
- **P1:** Super Admin `GET /api/v1/admin/cost-to-serve` metering endpoint & Cost-to-Serve tab in `/admin/analytics` with ≥40% high-cost flag.
- **P2 (Documented Only):** Multi-step approval flows, branch groups, SSO, Stage B/C automated deletion & cryptographic erasure.
