# Philippines Compliance Readiness — GYMPULSE (`NEEDS_LEGAL_REVIEW`)

> [!IMPORTANT]
> Every item below carries **`NEEDS_LEGAL_REVIEW`**. This document is an engineering checklist only — **not** legal advice, compliance certification, or tax approval.

## 1. Data Privacy Act of 2012 (RA 10173) — `NEEDS_LEGAL_REVIEW`
- **Privacy Notice:** Clear notice explaining why member names, contact details, attendance, photos, and payment records are collected. (`NEEDS_LEGAL_REVIEW`)
- **Consent Collection:** Explicit SMS opt-in recorded with timestamp and source (`sms_consent`, `sms_consent_at`, `sms_consent_source`). Review wording for electronic consent validity. (`NEEDS_LEGAL_REVIEW`)
- **Data Subject Requests (Access / Rectification / Erasure):** Stage A supports profile edits, soft-delete, anonymization requests (`member_erasure_requests`), and CSV export. Review SLA deadlines and identity verification requirements. (`NEEDS_LEGAL_REVIEW`)
- **Retention Schedules:** Confirm minimum and maximum retention periods for member records, attendance history, payment ledgers, and audit logs before enabling any automated purge. (`NEEDS_LEGAL_REVIEW`)
- **Breach Response:** Document 72-hour NPC notification workflow and internal incident escalation contacts. (`NEEDS_LEGAL_REVIEW`)
- **Processors & Sub-Processors:** List hosting (Neon/Cloudflare/Vercel/etc.), SMS provider (e.g., Semaphore), and payment processors (e.g., PayMongo/Xendit) in Data Processing Agreements. (`NEEDS_LEGAL_REVIEW`)

## 2. SMS & Electronic Communications — `NEEDS_LEGAL_REVIEW`
- **Opt-Out Handling:** Transactional vs. promotional SMS rules, STOP/opt-out enforcement (`sms_opted_out_at`), sender ID registration with NTC/telecoms. (`NEEDS_LEGAL_REVIEW`)
- **Quiet Hours:** Default `21:00–07:00 Asia/Manila` implemented as an `ASSUMED` safeguard; verify allowable hours for reminders. (`NEEDS_LEGAL_REVIEW`)
- **No Sensitive Body Content:** Current expiry SMS excludes Gym ID, amounts, balances, and raw phones. (`NEEDS_LEGAL_REVIEW`)

## 3. Financial Records & BIR Receipt Requirements — `NEEDS_LEGAL_REVIEW`
- **Acknowledgement vs. Official Receipt:** GYMPULSE currently labels generated records as **Payment Records / Acknowledgements** — **not** BIR-registered Official Receipts or Sales Invoices. (`NEEDS_LEGAL_REVIEW`)
- **Tax / VAT / EOPT Act Compliance:** Confirm whether gyms require accredited POS/CAS registration or separate official invoices issued outside GYMPULSE. (`NEEDS_LEGAL_REVIEW`)
- **Ledger Immutability & Retention:** `DELETE /api/v1/finance/payments/:id` returns `403`; permanent deletion of `member_payments` via `0017`/`0018` is blocked by default via `governance.deletion_policy` (`0019`). Confirm BIR book-of-accounts retention duration. (`NEEDS_LEGAL_REVIEW`)

## 4. Brand & Trademark Clearance — `NEEDS_LEGAL_REVIEW`
- **GYMPULSE Name & Logo:** Unverified against IPOPHL trademark database and domain registries. (`NEEDS_LEGAL_REVIEW`)
- **Third-Party Gym Brands:** Public profiles must clearly disclaim that GYMPULSE does not own, endorse, or represent third-party franchise brands. (`NEEDS_LEGAL_REVIEW`)
