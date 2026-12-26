# GYMPULSE Changelog — v5 Hardening, Finance, SMS, Retention, Member Portal, Subscription Monitoring & Migrations `0011`–`0025`

## Branch `feat/member-subscription-monitoring` (Phase 4 Extension — Migration `0025` on `dev-v5`)
- **`0025_v5_member_subscription_monitoring.sql`**: Added `semiannual` duration, plan/membership/member consent columns, and 4 `FORCE RLS` tables (`membership_lifecycle_events`, `sms_message_templates`, `sms_automation_settings`, `scheduled_membership_reminders`).
- **Fixed month-end & leap-year bug** in `packages/shared/src/domain-math.ts` via `addMonthsClamped` (shared with `subscription-monitoring.ts`).
- **Added unified monitoring API** (`/api/v1/subscription-monitoring/*`): 8-state lifecycle machine, non-destructive renewal periods (cancel old reminders, prevent duplicate renewals, exclude unpaid from collected revenue), reschedule on date change, PH/intl phone normalization, separate transactional vs marketing consent, versioned templates with variable validation & GSM-7/UCS-2 segments, and SMS dispatch reusing `sms_credit_ledger` (`blocked_credits` preserved on empty wallet).
- **Added owner UI** at `/subscription-monitoring` (`SubscriptionMonitoringPage.tsx`, lazy chunk `21.35 kB`, sidebar link `Renewals & SMS`).
- **Docs added:** `docs/gympulse-planning/member-subscription-monitoring.md`.

## Branch `feat/v5-hardening-finance` (Final Run: Fixes, Phase 5 Member Portal & Phase 6 Hardening)
- **Pre-Phase 5 Fixes:**
  - Switched `sms-credits.service.ts` period keys & month-end expiry to `Asia/Manila` (`tests/unit/sms-period-manila.test.ts` `2/2`).
  - `POST /api/v1/retention/remind` now requires confirm step (`confirm: false` dry-run returning `recipientCount` & `creditsNeeded`, `confirm: true` with cap `200`) + `ConfirmDialog` in `RetentionBiPage.tsx`.
  - Separated **Overdue Installment Balances (Real Owed)** from **Lapsed-Member Renewal Estimate (Projected Only)** in `RetentionBiPage.tsx`.
- **Phase 5 — Separate-Realm Member Portal (`0023_v5_member_portal.sql`, applied on `dev-v5` only):**
  - Added `member_portal_codes` (hashed single-use, 15 min TTL, 5-attempt lockout) and `member_portal_sessions` (hashed token, revocable, `FORCE RLS`) + `portal_lookup_*` functions.
  - Added `MemberPortalAuthProvider` interface (`StaffIssuedCodePortalAuthProvider` default, zero SMS cost), staff code-issue/revoke routes, `/api/v1/portal/*` read routes (basic all plans; multi-branch info & receipts gated on Multi-Branch+), mobile-first `/portal` UI (`360px`), and `Portal Code` button in `MemberProfileModal.tsx`.
  - Verified in `tests/rls/v5-phase5-portal.test.ts` (`3/3`).
- **Phase 6 — Hardening:**
  - Encrypted backup & verify-restore executed on `dev-v5` (`ops:backup` exit `0`, `74,378` bytes, 23 tables; `ops:verify-restore` exit `0`, checksum/decrypt/FORCE RLS OK). Local `pg_restore` drill blocked (no local PostgreSQL CLI).
  - Added `GET /api/v1/ready` (DB ping + schema check with `to_regclass` fallback for least-privilege `gympulse_app`, live-verified `HTTP 200`), `ops-counters.ts`, `GET /api/v1/admin/platform-monitor/v5-health`, and card in `AdminSystemPage.tsx`.
  - Route-level `React.lazy` in `App.tsx` reduced main entry chunk from **831.14 kB → 224.68 kB** (73% reduction, zero warnings).
  - Live Browser QA verified `/login`, `/portal`, and `/pricing` at `1280×800`, `768×1024`, `360×800` (zero overflow, zero console errors).
  - Note: `production` (`br-orange-haze-bisgxu8n`) remains at **`0022`**; **`0023_v5_member_portal.sql`** must be applied at merge time.

## Branch `feat/v5-hardening-finance` (Fixes A–D, Phase 3.3/3.4 & Phase 4 Verified on `dev-v5`)
- **Production Safety Guard & Fixes A–D:**
  - Added `apps/api/src/db/prod-guard.ts` + Vitest setup `apps/api/tests/setup/prod-guard.setup.ts` + `db:migrate` pre-SQL guard (aborts on `ep-red-sky-bi36bkac` unless `ALLOW_PRODUCTION_MIGRATE=1`). Unit tested in `tests/unit/prod-guard.test.ts` (5/5).
  - Updated `apps/api/.env` to match root `.env` (`dev-v5`: `ep-broad-block-bikattxg.c-5.ap-southeast-1.aws.neon.tech/neondb`).
  - Fix A (webhook HMAC verified before trusting `organizationId`, cross-org write blocked by RLS), Fix B (`governance.deletion_policy` Super Admin only + audited), Fix C (`sessions` cross-org listing audit: 0 listing endpoints), Fix D (`.obsidian/` added to `.gitignore`).
- **Phase 3.3 & 3.4 (Migration `0022` — Notification Queue, Semaphore Webhook & SMS Spend View):**
  - `0022_v5_notifications_retention_bi.sql`: Added 3 `ENABLE + FORCE ROW LEVEL SECURITY` tables (`notification_queue`, `sms_delivery_events`, `organization_retention_settings`) + isolation policies + `gympulse_app` grants.
  - Note: `0022` was inadvertently applied to `production` before `apps/api/.env` was aligned (strictly additive: 3 empty FORCE-RLS tables, left intact per owner Option 1). Both `production` and `dev-v5` are at `0022`.
  - Added `/api/v1/notifications/queue`, `/queue/enqueue`, `/sms/usage`, and HMAC-verified `/api/v1/webhooks/sms/semaphore` (`isSimulated: true` unless `SMS_DRIVER=semaphore`).
  - Updated `NotificationsPage.tsx` with SMS credits summary (80/90/100% warnings, simulated badge), Notification Queue tab, and Credit History ledger tab.
- **Phase 4 (4.1–4.3 — Retention Center, Revenue Recovery & Plan-Gated BI):**
  - Added `/api/v1/retention/settings`, `/at-risk`, `/remind`, `/recovery` (integer centavos, overdue installments + lapsed members), and `/api/v1/analytics/v5-bi` (`scope=cross_branch` gated by `assertFeatureEntitlement(..., 'multi_branch_dashboard')`; branch-scoped managers filtered by `allowedBranchIds`).
  - Added `RetentionBiPage.tsx` (`/retention` route + `Layout.tsx` nav link) with At-Risk Members, Revenue Recovery, and BI Overview tabs plus `UpgradeGateCard` locked preview on Solo Gym.
  - Verified on `dev-v5`: `test:unit` `6/6` files (`50/50`), full `test:rls` `12/12` files (`75/75`, including `v5-fixes-p3-p4.test.ts` `10/10`), `lint:boundaries` `11` modules / `0` violations, `typecheck=0`, `build=0`.

## Branch `feat/v5-hardening-finance` (Phases 1–3 Initial Verified)
- **Phase 1 (P0 Safety & RLS):**
  - `0019_v5_safety_guards.sql`: Seeded `platform_configs['governance.deletion_policy']` defaulting `allowPermanentOrgDeletion: false` and `allowFinancialRecordDeletion: false`; wired live uncached `readDeletionPolicyLive()` checks in `governance.routes.ts`.
  - `0020_v5_deletion_requests_rls.sql`: Enabled & forced RLS + isolation policy on `deletion_requests`.
  - Expanded `SENSITIVE_KEYS` in `logger.ts` and added unit tests for redaction and GymRank tier neutrality (`tests/unit/security-and-domain.test.ts`).
- **Phase 2 (P0/P1 Finance Engine):**
  - `0021_v5_finance_engine.sql`: Added 6 FORCE-RLS tables (`payment_webhook_events`, `installment_plans`, `installment_items`, `payment_allocations`, `payment_settlements`, `reconciliation_exceptions`) and additive columns on `member_payments` (`provider_name`, `provider_fee_centavos`, `net_settlement_centavos`).
  - Added pure integer-centavo engine (`packages/shared/src/installments.ts`), `FixtureQrPhProvider` with HMAC-SHA256 + 300s tolerance, `/api/v1/finance/installments/*`, `/settlements`, `/reconcile`, and tenant-scoped `/api/v1/webhooks/payments/qrph_fixture`.
  - Verified: `finance-engine-v5.test.ts` (7/7), `v5-phase2-finance.test.ts` (3/3 real PostgreSQL).
- **Phase 3 (P1 SMS & Quiet Hours):**
  - Added `isSimulated` flag, gated `SemaphoreSmsProvider` (zero live calls without flag + env key), and `isWithinQuietHoursManila` (`21:00–07:00 Asia/Manila`).
  - Verified: `sms-v5.test.ts` (2/2) and `v5-phase3-sms.test.ts` (2/2 — 5-way concurrent debit + double-refund idempotency).
- **Docs Added:** `execution-tracker.md`, `ph-compliance-readiness.md` (all items `NEEDS_LEGAL_REVIEW`), `business-assistant-spec.md` (deferred, no LLM).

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
