---
title: Trial and Subscription Lifecycle
type: business-rules
status: proposed
---

# Trial and Subscription Lifecycle

## Proposed trial

A proposed 30-day higher-tier trial:

- One trial per verified organization.
- Begins at workspace activation.
- Notifications at 7, 3, and 1 days remaining.
- No automatic charge without explicit consent.
- Preserve customer data after expiry.

Exact trial tier and post-trial behavior remain unresolved.

## Lifecycle states

Implemented states in `organization_subscriptions` (CHECK constraint enforced in PostgreSQL via migration `0011`):

- `preview` — isolated pre-activation workspace preview started from `/pricing` → `/register` (idempotent via `registrationKey` / `idempotency_key`, zero charges, no paid entitlements). Owners can switch plans in-place via `PATCH /api/v1/subscription/selection` without creating duplicate organizations or subscriptions.
- `pending_payment` — manual payment reference submitted via `POST /api/v1/subscription/submit-payment-request`; logs a pending invoice and awaits Super Admin confirmation without auto-activating.
- `trialing` — active trial period (default 30 days).
- `active` — activated (including manual confirmation via `POST /api/v1/admin/subscriptions/organizations/:orgId/activate`), locking `pricing_snapshot_json` and setting 12-month `price_locked_until` for annual terms.
- `grace` — grace period after due date.
- `past_due` — payment overdue.
- `suspended` — temporarily restricted; customer data preserved.
- `expired` — expired; members, attendance, finance read access and CSV export preserved.
- `cancelled` — cancelled; customer data preserved.

Every lifecycle transition writes an append-only row to tenant-RLS table #32 **`subscription_history`** (`ENABLE + FORCE ROW LEVEL SECURITY`; `gympulse_app` granted `SELECT, INSERT` only — no `UPDATE`/`DELETE`).

## Required safeguards

- Clear billing state (top preview/pending banner in Studio layout).
- No surprise charges or auto-activation on preview/registration.
- No automatic permanent deletion on expiry or suspension.
- Data export and recovery path on every plan.
- Defined grace period.
- Backend entitlement checks (`assertFeatureEntitlement` / quota checks).
- Audit subscription changes in both `subscription_history` and `audit_logs`.

## Unresolved

- Trial tier finalization and trial eligibility verification.
- Post-trial feature restrictions.
- Grace period length.
- Mid-year downgrade and annual refund policies (kept configurable until approved).
- Suspension behavior details.
