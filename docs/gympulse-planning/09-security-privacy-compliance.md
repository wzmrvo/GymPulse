# GYMPULSE — Security, Privacy & Philippine Compliance

> **NOT LEGAL ADVICE.** This document provides engineering controls and a checklist of questions for a licensed Philippine privacy or tax professional (`RA 10173` / BIR / NTC context). Complete professional review of `P1, P2, P5, T1` **before storing any real member or financial data** (including the S1 pilot).

## 1. Security Controls Baseline (Section 8)

| Control Area | Baseline Standard (MVP / S1) |
|---|---|
| **Staff Authentication** | Email + strong password; hashed using salted CSPRNG KDF (benchmark PBKDF2/scrypt CPU cost on Workers Free 10 ms limit; use Argon2id on Node/Docker S2); MFA/TOTP column ready (`users.mfa_enabled`) required for `super_admin` before S2 |
| **RBAC + Scope** | Server-side middleware enforces role, granular staff capability flags, `organization_id`, and `assigned_branches` (`06`) |
| **Tenant Isolation & RLS** | Four-layer defense: session binding + RBAC + `FORCE RLS` (`SET LOCAL`) + composite FKs (`05`) |
| **Secure Sessions** | Server-stored SHA-256 hashed opaque tokens; HttpOnly, `Secure`, `SameSite=Lax`; idle + absolute expiration; revoke on logout/password change/role demotion |
| **CSRF Protection** | Synchronizer `X-CSRF-Token` header + strict `Origin`/`Referer` check on all state-changing cookie-auth requests |
| **Rate Limiting** | Per-IP, per-user, and per-org limits on auth, QR scan, offline sync, and export endpoints |
| **Input Validation & Encoding** | Strict Zod schemas, allowlisted sort/filter fields, parameterized SQL only, React/HTML output escaping, strict CSP headers |
| **Secrets Management** | Environment variables / Cloudflare Secrets / AWS Secrets Manager (S2); zero secrets in Git; separate keys per environment |
| **Encryption** | TLS 1.2+/1.3 in transit everywhere (HTTPS required for camera QR scan); AES-256 at rest on DB, object storage, and GPG/age-encrypted off-provider backups |
| **Secure File Upload & Retrieval** | Private bucket only; validate magic bytes (not extension only); enforce MIME allowlist & max size; random UUID keys; server-authorized `/files/{id}` retrieval; `X-Content-Type-Options: nosniff` |
| **Malware Scanning Strategy** | S0/S1 MVP: restrict uploads to images/PDF with strict magic-byte validation + size caps + `Content-Disposition: attachment` on non-image downloads (`malware_scan_status`). S2: async ClamAV/cloud scan worker quarantining infected files before serving |
| **QR Token Controls** | 256-bit CSPRNG, SHA-256 hashed in DB, zero PII, revocable, regenerable, server-validated, rate-limited (`ASM-12`) |
| **Audit Logging** | Append-only `audit_logs` (`UPDATE`/`DELETE` revoked); captures actor, role, org/branch, action, entity, before/after (redacted), reason, request ID, timestamp |
| **Migration Safety** | Forward-only versioned SQL migrations; expand-and-contract for breaking changes; tested against clean DB + backup restore before prod |
| **Dependency Monitoring** | GitHub Dependabot alerts + lockfiles + CI audit check; minimal dependency footprint |
| **Security Testing** | Automated `T-SEC-*` cross-tenant suite on every PR/release; pre-S1 manual IDOR/CSRF/upload review; periodic pen-test at S2+ |

## 2. Threat Model — All 12 High-Risk Workflows (Section 8)

| # | High-Risk Workflow | Threat / Attack Vector | Impact | Preventive & Detective Controls | Test ID |
|---|---|---|---|---|---|
| 1 | **Changing `org_id`/`branch_id` in requests** | IDOR, parameter tampering, header spoofing | Critical (cross-tenant leak) | Ignore/reject client `org_id`; session binding; `FORCE RLS`; composite FKs | `T-SEC-01`..`04` |
| 2 | **QR scan & validation** | Brute-force guessing, replayed revoked card, cross-org scan | High (unauthorized entry) | 256-bit CSPRNG, hash lookup, rate limit, instant revoke, org-scoped RLS, photo verify prompt | `T-SEC-06`, `T-M2-08`..`10` |
| 3 | **Offline sync** | Replay twice, manipulated device clock, stolen staff phone | High (inflated stats / PII leak) | Idempotency keys, server re-validation, drift/age `needs_review`, Option A (no full roster at rest) | `T-SEC-07`, `T-M2-16`..`19` |
| 4 | **Payments & refunds** | Double-click charge, fake "paid" status, unauthorized refund, card storage | High (financial loss / PCI) | Idempotency keys, explicit `confirmed` gate, append-only ledger, refund cap + role gate, zero card cols | `T-M3-02`..`08` |
| 5 | **Member profile edits** | Silent tampering, Gym ID swap, unauth profile lookup | Medium–High (fraud / privacy) | Auth'd staff only, immutable `id` & `gym_id`, `audit_logs` before/after | `T-SEC-05`, `T-M2-03`..`06` |
| 6 | **Staff role changes** | Self-escalation to `owner`, leaving org ownerless, stale session | Critical (privilege escalation) | `owner`-only gate, block self-demotion of last owner, revoke sessions on demotion, audit | `T-M1-07`, `T-M1-08` |
| 7 | **Parent reporting** *(Post-MVP)* | Parent scraping unshared franchise PII/finances | High (privacy breach) | Separate aggregate view, explicit revocable `data_sharing_grants`, zero base RLS bypass | `T-SEC-09`, `T-POST-08` |
| 8 | **Exports & downloads** | Guessing file IDs, bulk exfiltration by low-priv staff | High (mass PII leak) | Private bucket, RLS on `stored_files`, role-gated exports, rate limit, audit log | `T-SEC-08`, `T-M1-08` |
| 9 | **Entitlement changes** *(Post-MVP)* | Frontend bypass or unauthorized plan override | Medium (revenue loss) | Backend entitlement check only (`R32`/`R38`); audited `entitlement_overrides` | `T-POST-01`, `T-POST-02` |
| 10 | **Permanent deletion** *(Post-MVP)* | Accidental/malicious wipe of financial/audit/legal-hold data | Critical (irreversible loss) | 7-stage workflow, protected-class block, legal hold check, 2-step approval, no DB `DELETE` grant | `T-POST-10` |
| 11 | **Super Admin access** | Unjustified browsing or compromised admin account | Critical (all-tenant breach) | Break-glass mandatory ticket/reason, logged BEFORE read, MFA required pre-S2, short TTL | `T-SEC-12`, `T-M1-09` |
| 12 | **SMS sending** | Spam/cost abuse, PII leak in SMS/logs, sending after opt-out/freeze | Medium–High (cost / legal) | Consent + opt-out + freeze check, zero Gym ID/amounts in body, masked phone logs, dedupe key, rate/budget cap | `T-SEC-10`, `T-M3-09`..`13` |

## 3. Audit Log Design & PII Minimization (`R27`, `R39`)

- **Logged Events:** `auth.login_failed`, `auth.role_changed`, `branch.request_decided`, `member.updated`, `member.archived`, `qr.regenerated`, `qr.revoked`, `membership.frozen`, `membership.unfrozen`, `attendance.corrected`, `attendance.sync_reviewed`, `payment.confirmed`, `refund.created`, `adjustment.created`, `export.requested`, `sms.consent_changed`, `super_admin.tenant_inspect`.
- **Redaction Rule:** NEVER store passwords, session tokens, raw QR tokens, full phone numbers, or card data in `audit_logs.before_json`/`after_json` or general application stdout logs. Log `phone_changed: true` or masked `+639******1234` instead.

## 4. Philippine Privacy, SMS & Tax Compliance Question Checklist

*Context from verified statutory references (`2026-12-21`): **RA 10173** (Data Privacy Act of 2012), **NPC Circular No. 16-03** (72-hour breach notification to NPC & affected data subjects for qualifying SPI/identity-fraud breaches; 5-day full report), **NPC Circular No. 2022-04** (mandatory NPCRS DPO/DPS registration for ≥250 employees OR ≥1,000 individuals' SPI OR high-risk processing; notarized DPO form, annual renewal, 10-day update for DPO/DPS changes). **These are questions for professional review — NOT legal conclusions.***

| # | Area | Question for Philippine Privacy / Tax Professional | Status |
|---|---|---|---|
| `P1` | Data Privacy | Confirm roles: is each gym the Personal Information Controller (PIC) and GYMPULSE the Personal Information Processor (PIP) (or joint controller for GymRank)? | `UNRESOLVED` |
| `P2` | Data Privacy | Is DPO appointment and NPCRS Data Processing System registration mandatory for GYMPULSE and/or pilot gyms under NPC Circular No. 2022-04 thresholds? | `UNRESOLVED` |
| `P3` | Data Privacy | Review member-facing privacy notice & consent wording (collection, photo on ID, SMS reminders) — members have no login, so the gym delivers notice at enrollment. | `UNRESOLVED` |
| `P4` | Data Privacy | Draft/review Data Processing Agreement (DPA) between GYMPULSE and each gym organization. | `UNRESOLVED` |
| `P5` | Data Privacy | Confirm breach notification workflow, internal triage SLA, and 72-hour / 5-day NPC Circular 16-03 duties between gym (PIC) and GYMPULSE (PIP). | `UNRESOLVED` |
| `P6` | Data Privacy | Confirm data subject rights workflow (access, correction, erasure, objection, portability) when a member requests through the gym. | `UNRESOLVED` |
| `P7` | Data Privacy | Define statutory & business retention periods per data category (members, attendance, financial records, audit logs, backups) — feeds `D-025`. | `UNRESOLVED` |
| `P8` | Data Privacy | Assess cross-border storage & edge processing disclosures (Workers global edge, Neon SG `ap-southeast-1`, R2 APAC hint — no strict PH residency). | `UNRESOLVED` |
| `P9` | Data Privacy | Confirm avoiding health/medical/biometric data in MVP keeps processing out of Sensitive Personal Information (SPI) category where possible. | `UNRESOLVED` |
| `P10` | Data Privacy | Confirm contractual & member disclosure requirements for future parent/brand/franchise data sharing. | `UNRESOLVED` (post-MVP) |
| `M1` | SMS | Confirm consent standard and opt-out handling for transactional expiry reminders (`R27`). | `UNRESOLVED` |
| `M2` | SMS | Confirm NTC / carrier Sender ID pre-registration requirements (max 11 chars; SEC/DTI + Mayor's Permit + masking letter). | `UNRESOLVED` |
| `M3` | SMS | Confirm separate opt-in rules if gyms ever send promotional SMS (out of MVP scope). | `UNRESOLVED` |
| `T1` | Tax / Receipts | What receipts/invoices must a gym legally issue to members, and confirm GYMPULSE-generated PDFs are internal records ONLY (never labeled **"Official Receipt"**). | `UNRESOLVED` |
| `T2` | Tax / Receipts | Confirm GYMPULSE's own business registration, VAT/non-VAT status, and invoicing duties for SaaS subscriptions. | `UNRESOLVED` |
| `T3` | Tax / Receipts | Confirm in-product tax handling requirements (VAT, discounts, senior/PWD, accounting exports) — feeds `D-022`. | `UNRESOLVED` |
| `T4` | Tax / Receipts | Confirm gateway/BIR requirements when collecting online SaaS subscription payments later (`D-016`). | `UNRESOLVED` |
| `B1` | Business / Brand | Perform IPOPHL trademark, DTI/SEC business-name, domain, and social-handle clearance for **GYMPULSE** (`D-033`). | `UNRESOLVED` |
| `B2` | Business / Brand | Draft Terms of Service and Acceptable Use Policy for gym customers. | `UNRESOLVED` |
| `B3` | Business / Brand | Confirm contractual basis for GymRank aggregate participation & publication (post-MVP). | `UNRESOLVED` |

## 5. Minimum Compliance Gate Before Pilot (`S1`)

1. **Professional review completed** for at minimum **`P1`, `P2`, `P5`, and `T1`**.
2. Signed **written pilot agreement** with each of the 1–3 gyms defining data roles and scope.
3. Simple **member privacy notice + SMS consent wording** provided to each pilot gym for front-desk display/capture.
4. Written **incident contact & breach escalation procedure** (including 72-hour NPC evaluation trigger).
5. **No "Official Receipt" label** anywhere in UI/PDF outputs; **no raw card data** stored anywhere.
