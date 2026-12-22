# GYMPULSE Onboarding Wizard & CSV Member Import (v4.1)

## 1. Guided 6-Step First-Run Wizard (`/onboarding`)

Backed by `GET /api/v1/onboarding/wizard` and `POST /api/v1/onboarding/wizard/step`, with state persisted in `onboarding_progress` (FORCE-RLS tenant table #39).

Steps (target: gym ready in under 15 minutes):
1. **Gym Profile & Hours** (`/organization`)
2. **Membership Plans & Prices** (`/memberships`)
3. **Add First Staff Account** (`/staff` — owner never uses a seat)
4. **Import Members (CSV)** (`/onboarding`)
5. **Print or Share QR Digital IDs** (`/members`)
6. **First Payment & Reminder** (`/finance` — console SMS provider only)

Trial milestones surfaced to Owner & Super Admin:
- `fiveMembersImported` (`≥ 5` non-deleted members)
- `firstQrCheckIn` (`≥ 1` non-test valid attendance session)
- `firstReminderSent` (`≥ 1` notification log row)
- `firstPaymentRecorded` (`≥ 1` confirmed member payment)

Optional done-for-you service: `setup_import` add-on (`PHP 1,500–5,000` one-time).

## 2. CSV Member Import API (`/api/v1/members/import/*`)

Backed by `member_import_jobs` (FORCE-RLS tenant table #40).

| Endpoint | Purpose |
|---|---|
| `GET /template` | Downloads `gympulse-member-import-template.csv` |
| `POST /dry-run` | Column mapping, row-by-row validation, in-file & DB duplicate detection, soft-cap check, persists dry-run job |
| `POST /commit` | Idempotent commit via `Idempotency-Key` / `idempotencyKey`; creates members with stable `GYM-XXXXXX` IDs; refuses silent over-quota imports (`409 IMPORT_EXCEEDS_SOFT_CAP`) unless `allowSoftGrace: true` |
| `GET /jobs` | Lists recent dry-run and commit import jobs |
| `GET /jobs/:id/errors?format=csv` | Downloads JSON or CSV error report for any import job |
