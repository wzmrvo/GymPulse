# GYMPULSE Billing & Subscription Lifecycle (v4)

> **Status:** Launch billing runs strictly on `ManualBillingProvider` (no real payment gateway calls, no auto-charging).

## 1. Subscription States

`preview` → `pending_payment` → `trialing` → `active` → `grace` → `past_due` → `read_only` → `suspended` → `expired` / `cancelled`.

- **Zero Automatic Deletion:** Expired, suspended, or read-only workspaces preserve all member, attendance, financial, and audit data indefinitely and remain CSV-exportable.
- **Sequential Numbering:** `ManualBillingProvider` generates sequential SaaS invoice/receipt numbers via PostgreSQL sequences `saas_invoice_seq` (`INV-YYYY-NNNN`) and `saas_receipt_seq` (`RCPT-YYYY-NNNN`).
- **Disclaimer:** Payment acknowledgements are NOT official BIR tax receipts (`NEEDS_LEGAL_REVIEW`).

## 2. Billing Nudges Engine

`billing-nudges.service.ts` evaluates configurable prompts stored in `platform_configs['billing.nudges']` using pure `quoteForPlan()` math:
- Trial day 20 annual savings reminder
- Post-3rd monthly payment nudge
- Monthly receipt savings banner
- 30-day and 7-day annual renewal reminders

Respects per-org cooldown and monthly cap. Dismissals persist in `billing_nudges` (FORCE-RLS tenant table).

## 3. Proration, Self-Serve Cancel/Downgrade & Price Version Locking

- `subscription_plans.price_version` increments automatically whenever Super Admin updates monthly price, annual price, or extra-branch tiers.
- Annual subscriptions lock their pricing snapshot for 12 months (`price_locked_until`).
- Mid-cycle upgrades compute credits via `calculateProratedUpgrade()`.
- **Self-Serve Cancel (`POST /api/v1/subscription/cancel`):** No support ticket required. Schedules cancellation at end of current period, sets `cancel_at_period_end = true`, falls back to `read_only` with all data preserved. UI offers free CSV export first.
- **Self-Serve Downgrade (`POST /api/v1/subscription/downgrade`):** Schedules lower plan / fewer branches at renewal via `pending_plan_id` / `pending_plan_effective_at`, returning overage warnings without deleting data or deactivating staff.
- **Super Admin Lifecycle (`POST /api/v1/admin/platform-monitor/organizations/:id/lifecycle`):** Separate `suspend`, `archive`, and `restore` actions with required audit reason (≥10 chars); never deletes tenant data.

## 4. Open Decisions (`NEEDS_OWNER_DECISION` / `NEEDS_LEGAL_REVIEW`)

- `NEEDS_OWNER_DECISION`: Annual refund policy and mid-year downgrade credit policy.
- `NEEDS_OWNER_DECISION`: Grace period duration before transitioning `grace` → `read_only`.
- `NEEDS_LEGAL_REVIEW`: Philippine tax invoice / official receipt formatting, VAT/non-VAT thresholds, and e-receipt compliance (BIR).
- `NEEDS_OWNER_DECISION`: Selecting production payment gateway (e.g., PayMongo / Xendit / Dragonpay) for GCash, Maya, and QR Ph.
