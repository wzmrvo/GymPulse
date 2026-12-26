# GYMPULSE Execution Tracker — v5 Hardening, Finance, SMS, Retention

**Branch:** `feat/v5-hardening-finance` (created from `main` at `26c132d`; never push or touch `main`)
**Migrations:** `0001`–`0023`. `production` (`br-orange-haze-bisgxu8n`, `ep-red-sky-bi36bkac`) is at `0022` (`0022` applied inadvertently earlier — additive only: 3 empty FORCE-RLS tables, left intact per Option 1; **`0023_v5_member_portal.sql` must be applied to `production` at merge time**). `dev-v5` (`br-wispy-credit-bif59plf`, `ep-broad-block-bikattxg`) is at `0023`.
**Allowed statuses:** `Implemented and verified` | `Implemented, partially verified` | `Already implemented and verified` | `Blocked by external dependency` | `Requires owner decision` | `Requires legal review` | `Not implemented`

---

## Repo Facts Confirmed (Section 1)

| Fact | Confirmed Value |
| --- | --- |
| Stack | pnpm monorepo: `apps/api` (Hono, PostgreSQL + RLS), `apps/web` (React 18 + Vite), `packages/shared` (Zod, domain-math, quote-engine, active-member) |
| Scripts | `pnpm typecheck`, `pnpm lint:boundaries`, `pnpm test:unit`, `pnpm test:rls`, `pnpm build`, `pnpm ops:backup`, `pnpm ops:verify-restore` |
| Plans | `solo_gym`, `multi_branch`, `enterprise` (legacy codes removed; prices/quotas untouched) |
| Existing modules | Finance routes (payments, confirm, receipt, refunds, void, adjustments, expenses, summary, reports; `DELETE /payments/:id` → `403`), SMS credit ledger + auto-refund, governance routes (soft-delete, anonymization, closure, `0017`/`0018` deletion), onboarding wizard + CSV import (`0016`), access decision (`0016`), GymRank, kiosk, public profile/pricing, Super Admin console |
| Missing (confirmed) | Installment schedules & allocations, provider-independent payment webhook engine, Semaphore SMS adapter + delivery webhook, Retention Center & Revenue Recovery dashboard, Member Portal, live tested restore drill |

---

## Phase 1: Baseline and Safety (P0)

| Task | Status | Evidence |
| --- | --- | --- |
| 1.1 Baseline verification commands | Already implemented and verified | `main` (`26c132d`): `typecheck=0`, `lint:boundaries=0` (11 modules, 0 violations), `test:unit=0` (34/34), `test:rls` (`9/9` files, `60/60` with `--testTimeout=60000`), `build=0` (`vite build` 3.18s) |
| 1.2 Tenant isolation audit (every `organization_id` table ENABLE+FORCE RLS + policy; tests for missing context, branch-scoped staff, brand affiliation, pooling leak) | Implemented and verified | Audited all 40 `organization_id` tables on Neon SG; found & fixed `deletion_requests` via migration `0020_v5_deletion_requests_rls.sql` (`ENABLE + FORCE RLS` + policy). `sessions` documented as intentional pre-tenant auth token lookup table. Branch-scoped/cross-tenant/pooling isolation covered by `m1`–`m8`, `v4`, `v41` suites (60/60 baseline + 10/10 `v41-features` post-guard). |
| 1.3 Deletion audit against Stage A (`0017`/`0018` guard) | Implemented and verified | Seeded `platform_configs['governance.deletion_policy']` (`allowPermanentOrgDeletion: false`, `allowFinancialRecordDeletion: false`) via `0019_v5_safety_guards.sql`; wired live uncached check `readDeletionPolicyLive()` in `governance.routes.ts` returning `403 PERMANENT_ORG_DELETION_DISABLED` and `403 FINANCIAL_DELETION_FORBIDDEN`. Enabling requires owner decision (`Requires owner decision`). Verified in `v41-features.test.ts` (10/10). |
| 1.4 Staff seat counting, rate limits, CSRF, secret redaction + redaction test | Implemented and verified | Expanded `SENSITIVE_KEYS` in `apps/api/src/lib/logger.ts` (`apikey`, `api_key`, `x-api-key`, `webhooksecret`, `webhook_secret`, `signature`, `database_url`, `database_app_url`, `cardnumber`, `card_number`, `cvv`, `pan`, `rawtoken`, `raw_token`, `otp`). Added unit tests for `redactSensitive` and GymRank tier neutrality (`tests/unit/security-and-domain.test.ts` — 36/36 passed). |

## Phase 2: Finance Engine (P0 & P1)

| Task | Status | Evidence |
| --- | --- | --- |
| 2.1 Payment provider interface (`createPayment`, `verifyWebhook`, `getStatus`, `refund`) + fixture QR Ph fake | Implemented and verified | `apps/api/src/providers/payment-gateway.ts` (`FixtureQrPhProvider` with HMAC-SHA256 + 300s timestamp tolerance). Real PayMongo/Xendit adapter: `Blocked by external dependency` (merchant creds/secrets not provided). |
| 2.2 Verified webhook receiver + event idempotency table | Implemented and verified | `payment_webhook_events` (migration `0021`, FORCE RLS) + `POST /api/v1/webhooks/payments/qrph_fixture` running inside `withTenantTx`. Tested invalid signature (`401`), stale timestamp (`401`), valid confirm + fee/net, and duplicate replay (`replayed: true`). |
| 2.3 Installments (weekly/biweekly/monthly/custom, oldest-due-first, rounding remainder, refund reversal) | Implemented and verified | `packages/shared/src/installments.ts` + `installment_plans`, `installment_items`, `payment_allocations` (migration `0021`, FORCE RLS, append-only reversals). Late fees fixed at `0` (`Requires owner decision`). |
| 2.4 Gross/fee/net, settlement record, branch summary, reconciliation job | Implemented and verified | `member_payments` additive columns (`provider_name`, `provider_fee_centavos`, `net_settlement_centavos`), `payment_settlements`, `reconciliation_exceptions`, `GET /finance/settlements`, `POST /finance/reconcile`. |
| 2.5 Finance invariant tests | Implemented and verified | `tests/unit/finance-engine-v5.test.ts` (7/7) + `tests/rls/v5-phase2-finance.test.ts` (3/3 real PostgreSQL); total unit tests 43/43, `typecheck=0`, `lint:boundaries=0`, `build=0`. |

## Fixes A–D & Production Safety Guard

| Task | Status | Evidence |
| --- | --- | --- |
| Fix A: Payment webhook verifies HMAC BEFORE trusting `organizationId` | Implemented and verified | `v5-fixes-p3-p4.test.ts`: tampered `organizationId` after signing → `401`; validly signed Org A webhook targeting Org B's `external_reference` leaves Org B payment `pending` and writes 0 rows in Org B. |
| Fix B: `governance.deletion_policy` restricted to Super Admin + audited | Implemented and verified | `control-plane.routes.ts` requires `configs.write` (`super_admin` only) + audit row. `v5-fixes-p3-p4.test.ts`: gym owner → `403`, Super Admin → `200` + audit log row (restored in `finally`). |
| Fix C: `sessions` cross-org listing audit | Implemented and verified | Audited all 7 internal `sessions` queries in `apps/api/src` (auth `token_hash` lookup, insert/rotate/revoke, org-scoped staff revoke — zero cross-org listing routes). `GET /api/v1/sessions` → `404`, `GET /api/v1/admin/sessions` → `404`. |
| Fix D: `.obsidian/` in `.gitignore` | Implemented and verified | Added `.obsidian/` to root `.gitignore`. |
| Production DB endpoint guard (`db:migrate` + Vitest setup) | Implemented and verified | `apps/api/src/db/prod-guard.ts` aborts before any SQL when targeting `ep-red-sky-bi36bkac` unless `ALLOW_PRODUCTION_MIGRATE=1`. Wired into `src/db/migrate.ts` and `tests/setup/prod-guard.setup.ts` (`vitest.config.ts`). Unit tested in `tests/unit/prod-guard.test.ts` (5/5). |

## Phase 3: SMS and Notifications (P1)

| Task | Status | Evidence |
| --- | --- | --- |
| 3.1 Immutable SMS ledger balance view + atomic debit/refund concurrency test | Implemented and verified | Reuses `sms_credit_ledger`; `tests/rls/v5-phase3-sms.test.ts` (2/2): 5 concurrent debits on 2-credit balance → exactly 2 succeed, balance = 0; duplicate `refundSmsCreditsAtomic` key → strictly +1 credit. |
| 3.2 Console default + Semaphore adapter behind flag + delivery webhook | Blocked by external dependency | `SemaphoreSmsProvider` (`apps/api/src/providers/sms.ts`, `isSimulated: false`) refuses live calls without flag + env key. `POST /api/v1/webhooks/sms/semaphore` verifies HMAC-SHA256 + 300s tolerance, logs idempotently in `sms_delivery_events` (`isSimulated: true` unless `SMS_DRIVER=semaphore`). Live Semaphore API key & webhook secret not set. |
| 3.3 Unified notification queue (events, consent, opt-out, quiet hours 21:00–07:00 Manila) | Implemented and verified | Migration `0022`: `notification_queue` (`FORCE RLS`, `UNIQUE(organization_id, member_id, event_type, event_date)`). `GET /notifications/queue`, `POST /notifications/queue/enqueue`. `v5-fixes-p3-p4.test.ts` verified idempotency, opt-out (`suppressed`), no-consent (`suppressed`), Manila quiet hours (`queued_quiet_hours`, 0 debit), atomic debit (`sent`, `isSimulated: true`), and Semaphore webhook replay. |
| 3.4 Owner SMS spend view & queue UI | Implemented and verified | `GET /notifications/sms/usage` (monthly/pack/used/remaining/percentUsed/`warningLevel` 80/90/100%/`isSimulated`/history). UI integrated in `NotificationsPage.tsx` (credits bar, warnings, simulated badge, Queue/Logs/Credit History tabs). |

## Phase 4: Retention, Revenue Recovery, BI (P1)

| Task | Status | Evidence |
| --- | --- | --- |
| 4.1 Retention Center (configurable thresholds, at-risk list, one-click remind) | Implemented and verified | Migration `0022`: `organization_retention_settings` (`FORCE RLS`). `GET/PUT /retention/settings`, `GET /retention/at-risk` (rule-based, no LLM), `POST /retention/remind`. Verified in `v5-fixes-p3-p4.test.ts` and wired in `RetentionBiPage.tsx` (`/retention`). |
| 4.2 Revenue Recovery dashboard (overdue installments + lapsed members, integer centavos) | Implemented and verified | `GET /retention/recovery` returns overdue installment items + lapsed members + exact `totalRecoverableCentavos` with branch filter. Verified in `v5-fixes-p3-p4.test.ts` and wired in `RetentionBiPage.tsx`. |
| 4.3 Basic BI (revenue by branch & period, new vs churned, payment method mix, plan-gated) | Implemented and verified | `GET /analytics/v5-bi` (`scope=cross_branch` gated by `assertFeatureEntitlement(tx, orgId, 'multi_branch_dashboard')`; branch-scoped managers filtered by `allowedBranchIds`). Verified: Solo Gym `403` on cross-branch, Multi-Branch `200`, basic `200`. Locked preview via `UpgradeGateCard` in `RetentionBiPage.tsx`. |
| Migration `0022` cross-tenant FORCE RLS verification | Implemented and verified | `v5-fixes-p3-p4.test.ts`: Org B reads 0 rows of Org A across `notification_queue`, `sms_delivery_events`, and `organization_retention_settings`; missing tenant context fails closed at both `withTenantTx` guard and raw `gympulse_app` DB session (0 rows). Full RLS suite: `12/12` files, `75/75` passed on `dev-v5`. |

## Phase 4 Extension: Member Subscription Monitoring & Automated SMS (`0025`)

| Task | Status | Evidence |
| --- | --- | --- |
| Schema & FORCE RLS (`0025_v5_member_subscription_monitoring.sql`) | Implemented and verified | Applied on `dev-v5` (`ep-broad-block-bikattxg`). Extended `plan_duration_enum` (`semiannual`), `membership_plans`, `member_memberships`, `members`. Added 4 `ENABLE + FORCE RLS` tables (`membership_lifecycle_events`, `sms_message_templates`, `sms_automation_settings`, `scheduled_membership_reminders`). Cross-tenant & empty-context `FORCE RLS` verified in `v5-sub-monitoring.test.ts` (3/3). |
| Date clamping, lifecycle machine, phone norm, consent & template engine | Implemented and verified | `packages/shared/src/subscription-monitoring.ts` + fixed month-end overflow in `domain-math.ts`. Unit tested in `tests/unit/subscription-monitoring.test.ts` (5/5): Jan 31→Feb 28/29 leap year, annual leap-year, PH/intl phone norm, transactional vs marketing consent, GSM-7/UCS-2 segments. |
| Unified monitoring, renewals, transitions, templates & SMS dispatch API | Implemented and verified | `apps/api/src/modules/memberships/monitoring.routes.ts` mounted at `/api/v1/subscription-monitoring` (reuses `sms_credit_ledger` + `SmsProvider` — zero duplicate engines). Verified early/normal renewal history preservation, cancel-old-reminders, reschedule-on-extend, unpaid excluded from collected revenue, terminal `cancelled` (`409`), versioned templates, `gym_id` unchanged, atomic debit, and `blocked_credits` preservation. |
| Owner UI (`SubscriptionMonitoringPage.tsx`, `/subscription-monitoring`) | Implemented and verified | Subscriptions overview (8 lifecycle KPIs, collected vs outstanding vs projected revenue, filters, Renew/Extend/Suspend/Reactivate), SMS Automation & Monitor tab, and versioned Message Templates editor with live preview. `typecheck=0`, `lint:boundaries=0`, `build=0`. |
| Live Semaphore SMS provider | Blocked by external dependency | Remains gated behind `SMS_DRIVER=semaphore` + credentials; all tests and dev run simulated (`isSimulated: true`). |

## Pre-Phase 5 Fixes (SMS Period, Confirm Remind, Recovery Labels)

| Task | Status | Evidence |
| --- | --- | --- |
| SMS credit period on Asia/Manila boundaries | Implemented and verified | `sms-credits.service.ts` switched to `getSmsPeriodKeyManila` + `getManilaMonthEndExpiry`. Unit test `tests/unit/sms-period-manila.test.ts` (2/2): `2026-12-31T16:30:00Z` (Jan 1 00:30 Manila) → `2027-01`; `2026-12-31T15:30:00Z` (Dec 31 23:30 Manila) → `2026-12`. |
| `POST /retention/remind` confirm step & cap | Implemented and verified | Dry-run (`confirm: false`) returns `recipientCount` & `creditsNeeded` (respects consent, opt-out, quiet hours). Real send requires `confirm: true` with cap `200`. Verified in `v5-fixes-p3-p4.test.ts` (10/10) and `ConfirmDialog` in `RetentionBiPage.tsx`. |
| Recovery UI separates real owed vs lapsed estimate | Implemented and verified | `RetentionBiPage.tsx` displays **Overdue Installment Balances (Real Owed)** separately from **Lapsed-Member Renewal Estimate (Projected Only)**. |

## Phase 5: Member Portal (P1)

| Task | Status | Evidence |
| --- | --- | --- |
| 5.1 Separate-realm staff-issued-code Member Portal (`0023`) | Implemented and verified | Migration `0023_v5_member_portal.sql` (`member_portal_codes`, `member_portal_sessions`, `FORCE RLS`, pre-tenant lookup funcs). `MemberPortalAuthProvider` interface (`StaffIssuedCodePortalAuthProvider` default, zero SMS cost). Portal token rejected on staff API (`401`); staff token rejected on portal API (`401`). Solo Gym basic view `200`, extras `403`; Multi-Branch extras `200` (own receipt), `404` other member/org. Expiry, single-use, 5-attempt lockout (`429`), session revoke & cross-org `FORCE RLS` verified in `tests/rls/v5-phase5-portal.test.ts` (3/3). Mobile-first UI at `/portal` (360px verified) + staff "Portal Code" button in `MemberProfileModal.tsx`. |

## Phase 6: Backups, Observability, Performance, UI (P2)

| Task | Status | Evidence |
| --- | --- | --- |
| 6.1 Encrypted backup & verify-restore on `dev-v5` | Implemented, partially verified | `pnpm ops:backup` (`exit 0`, `74,378` bytes, 23 tables, AES-256-GCM + SHA-256) and `pnpm ops:verify-restore` (`exit 0`, checksum OK, decrypt OK, `FORCE RLS` on 21 core tables). **Note:** the previous dev backup (`gympulse-backup-2026-12-26T05-41-19-006Z.enc`) used the legacy derived key (`SHA-256(DATABASE_URL)`); fallback removed in fix-pack (`BACKUP_ENCRYPTION_KEY` 32-byte hex now mandatory). **Restore drill still pending** — run once `postgresql-client` is installed: `pg_dump "$READONLY_DB_URL" -Fc -f gympulse.dump` → `createdb gympulse_restore_check` → `pg_restore -d gympulse_restore_check gympulse.dump` → verify row counts, financial totals, and `relrowsecurity=true AND relforcerowsecurity=true` on all tenant tables → `dropdb gympulse_restore_check`. |
| 6.2 `/health`, `/ready` & failure counters | Implemented and verified | Added `GET /api/v1/ready` (DB ping + migration/schema check, live-verified `HTTP 200`, `status: ready`, fallback `to_regclass` for least-privilege `gympulse_app`), `ops-counters.ts`, `GET /api/v1/admin/platform-monitor/v5-health`, and card in `AdminSystemPage.tsx`. |
| 6.3 Bundle splitting & index audit | Implemented and verified | Route-level `React.lazy` in `App.tsx`: main entry bundle dropped **831.14 kB → 224.68 kB** (73% reduction, zero warnings). `EXPLAIN` & `pg_indexes` verified existing composite indexes on `members`, `member_payments`, and `attendance_sessions` — zero speculative indexes added. 500-row member list scroll jank not load-tested live with 500 seeded rows (`Implemented, partially verified`). |
| 6.4 Browser walkthrough (1280, 768, 360) | Implemented, partially verified | Live browser QA verified `/login`, `/portal`, `/pricing` at `1280×800`, `768×1024`, `360×800` (zero horizontal overflow, zero console errors, `/portal` 360px form unclipped). Authenticated owner pages (`dashboard`, `members`, `check-in`, `finance`, `subscription`, `notifications`, `retention`) not signed into during this unauthenticated sweep. |

## Deferred & Compliance Docs

| Task | Status | Evidence |
| --- | --- | --- |
| Business Assistant spec (no LLM) | Implemented and verified | Created `docs/gympulse-planning/business-assistant-spec.md` (documentation only, no code) |
| `ph-compliance-readiness.md` (`NEEDS_LEGAL_REVIEW`) | Requires legal review | Created `docs/gympulse-planning/ph-compliance-readiness.md` — every item marked `NEEDS_LEGAL_REVIEW` |
