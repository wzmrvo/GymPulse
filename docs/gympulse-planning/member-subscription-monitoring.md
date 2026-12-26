# GYMPULSE — Member Subscription Monitoring & Automated SMS (Phase 4 Extension)

## Overview
Built cleanly on top of the existing GYMPULSE `memberships`, `finance`/`installments`, `sms_credit_ledger`, `notifications`, and `providers/sms` modules — zero duplicate membership, payment, or SMS engines.

## Migration `0025_v5_member_subscription_monitoring.sql`
- Extends `plan_duration_enum` with `semiannual`.
- Extends `membership_plans` with owner-configurable metadata (`description`, `benefits_json`, `included_services_json`, `renewal_eligible`, `cancellation_policy`, `payment_requirements`).
- Extends `member_memberships` with `lifecycle_state`, `payment_arrangement`, `price_snapshot_centavos`, `discount_centavos`, `next_billing_date`, `renewal_of_id`, `previous_plan_id`, `agreement_notes`, `agreement_staff_id`, cancellation metadata.
- Extends `members` with `phone_normalized`, `phone_verified_at`, `transactional_sms_enabled`, `marketing_sms_consent`, `marketing_sms_consent_at`, `marketing_sms_consent_source`, `last_sms_activity_at`.
- Adds 4 `ENABLE + FORCE ROW LEVEL SECURITY` tenant tables (all granted least-privilege to `gympulse_app`):
  1. `membership_lifecycle_events` (append-only history)
  2. `sms_message_templates` (versioned per org & event, `is_current`)
  3. `sms_automation_settings` (1 row per org, `Asia/Manila` default)
  4. `scheduled_membership_reminders` (supports `cancelled_renewed`, `cancelled_ineligible`, `rescheduled`, `blocked_credits`, `queued_quiet_hours`)

## Business Rules & State Machine
- **Durations:** `daily`, `weekly`, `monthly`, `quarterly`, `semiannual`, `annual`, `custom` — month-end & leap-year clamping via `addMonthsClamped` (e.g., `2026-01-31 + 1mo = 2026-02-28`, `2024-01-31 + 1mo = 2024-02-29`).
- **Payment Arrangements:** `prepaid`, `recurring`, `installment`, `partial`, `custom_agreement` — separate from membership validity; unpaid renewals never count as collected revenue.
- **Lifecycle States:** `pending_activation`, `active`, `expiring_soon`, `expired`, `renewal_pending`, `frozen`, `suspended`, `cancelled` (`cancelled` is terminal; server rejects invalid transitions with `409`).
- **Renewals:** create a new `member_memberships` row linked via `renewal_of_id`, preserve full history, cancel pending reminders for the old period (`cancelled_renewed`), and schedule reminders for the new period. Duplicate renewal attempts replay idempotently.
- **Consent & SMS Rules:** phone number alone never implies consent. Transactional vs marketing consent are tracked separately; opt-out blocks everything. All dispatches reuse `sms_credit_ledger` (`debitSmsCreditsAtomic`, `refundSmsCreditsAtomic`) and `SmsProvider` (Console/Mock simulated default; Semaphore gated behind flag + credentials). Insufficient credits preserve reminders as `blocked_credits` for safe retry after top-up.
- **Gym ID Stability:** updating name, plan, phone, or consent never mutates `gym_id` or regenerates QR tokens.

## API Routes (`/api/v1/subscription-monitoring`)
- `GET /dashboard`, `POST /renew`, `POST /memberships/:id/transition`
- `GET /members/:memberId/summary`, `PATCH /members/:memberId/sms-preferences`
- `GET/PUT /automation/settings`, `GET /templates`, `PUT /templates/:eventType`, `POST /templates/preview`
- `POST /reminders/dispatch`, `GET /sms/monitor`

## UI Routes
- `/subscription-monitoring` (`SubscriptionMonitoringPage.tsx`, sidebar link `Renewals & SMS`): Subscriptions, SMS Automation & Monitor, and Message Templates tabs.
