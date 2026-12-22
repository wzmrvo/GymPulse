# GYMPULSE Hardware-Independent Access Decision API (v4.1 — P1)

> **Scope:** Used by the web scanner now and designed as a stable contract for future RFID readers, QR turnstiles, or kiosk controllers. No hardware integration is built in this release.

## 1. Endpoint

`POST /api/v1/access/decide` (tenant-isolated, CSRF-protected, idempotent via `Idempotency-Key` header or body `idempotencyKey`).

### Request Body
```json
{
  "branchId": "uuid",
  "memberId": "uuid (optional)",
  "qrToken": "string (optional)",
  "gymId": "GYM-000001 (optional)",
  "timestamp": "ISO-8601 datetime (optional, defaults to server now)",
  "provisional": false,
  "idempotencyKey": "string (optional)"
}
```

### Response Body
```json
{
  "data": {
    "decisionId": "uuid",
    "decision": "allow | deny",
    "reasonCode": "ok | expired | frozen | wrong_branch | duplicate_window | unpaid_policy | org_suspended | not_found",
    "message": "Staff-readable explanation",
    "provisional": false,
    "memberId": "uuid | null",
    "replayed": false
  }
}
```

## 2. Guarantees

- **Never blocks check-in for plan or quota limits.** Only membership validity, freeze window, branch access scope, duplicate scan window (5 min default), credential lookup, or organization suspension (`org_suspended`) can deny entry.
- **Audit Log:** Every decision is written to `access_decisions` (FORCE-RLS tenant table #41).
- **Offline Provisional Mode (Option A):** Clients may submit `provisional: true` during offline sync; server re-validates authoritative membership state upon receipt.
- **History Endpoint:** `GET /api/v1/access/decisions` returns the latest 50 decisions for the organization (owner / branch manager only).
