# GYMPULSE Data Governance Stages (v4)

## Stage A — Implemented & Verified in v4

1. **Financial Immutability:** `DELETE /api/v1/finance/payments/:id` explicitly returns `403 PAYMENT_DELETE_FORBIDDEN`. Corrections must use refunds or financial adjustments.
2. **Soft-Delete & Restore:** `members`, `stored_files`, and `attendance_sessions` support `deleted_at`, `deleted_by`, `delete_reason`, and owner restore via `/api/v1/data-governance/*`.
3. **Permanent Member Anonymization:** Requires soft-delete first, typed `DELETE`, audit reason (≥10 chars), and **server-verified 5-second countdown** (`countdownStartedAt`). Scrubs PII while preserving payment records and attendance counts.
4. **Member Erasure Request Log:** Persisted in `member_erasure_requests` (FORCE-RLS) for owner review.
5. **Organization Closure Request:** Marks `organizations.lifecycle_status = 'pending_deletion'` for Super Admin review. **Never deletes tenant data automatically.**
6. **Owner Data Management UI:** `/data-management` displays GB storage breakdown, Deleted Items tabs, anonymization countdown modal, erasure request form, and closure request workflow.

## Stage B — Documented Only (Not Yet Implemented)

- Automated legal-hold flagging engine per member/organization.
- Scheduled retention expiry sweepers for temporary uploads and old CSV exports (preview + dry-run required).
- Automated encrypted tenant data export bundles (JSON + CSV + files archive) before closure.
- Two-person Super Admin approval workflow for permanent organization destruction post-retention window.

## Stage C — Documented Only (Enterprise / Regulated Scale)

- Cryptographic erasure (per-tenant KMS encryption key destruction).
- Immutable WORM audit log archiving to cold object storage.
- Automated Data Subject Access Request (DSAR) self-service fulfillment pipeline.

## Legal & Compliance Placeholders (`NEEDS_LEGAL_REVIEW`)

- `NEEDS_LEGAL_REVIEW`: Philippine Data Privacy Act (RA 10173) erasure exceptions for financial/tax retention obligations.
- `NEEDS_LEGAL_REVIEW`: Minimum statutory retention years for payment records and gym liability waivers in the Philippines.
- `NEEDS_LEGAL_REVIEW`: Data breach notification timelines and NPC registration thresholds.
