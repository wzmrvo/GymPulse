# GYMPULSE — Backup, Recovery & Operations Plan

**Core Principle (`CONFIRMED`):** Free tiers are acceptable for development (`S0`) and a small, consented pilot (`S1`) **only if every gate below passes**. Free is never a production SLA guarantee.

## 1. Environment & Infrastructure Stages

| Stage | Allowed Data | Hosting Posture | Required Controls |
|---|---|---|---|
| **S0 Development** | Fake / seeded data ONLY (zero real PII/payments) | Local Docker (Postgres 16 + MinIO) + free tiers (`Pages`, `Workers`, `Neon SG Free`, `MockSmsProvider`) | No credit card needed (`D-042`); CI tests |
| **S1 Pilot** | Real data for **1–3 consenting gyms** | Free tiers acceptable ONLY if all 7 S1 Gates pass (`Neon SG` + off-provider backup + approved storage/SMS) | Pilot agreement, nightly encrypted backup, verified restore test, no card data |
| **S2 Production** | Any paying customer | Paid, supported tiers (`Neon Launch/Scale` or `AWS RDS SG`, `ECS/Fargate`, `S3/R2`) | Approved budget (`D-029`), automated PITR, alerting, uptime SLA |
| **S3 Growth** | Scaling multi-branch & franchise networks | Multiple API instances, dedicated workers/queues, caching, read replicas, partitioning | Formal capacity planning & pen-testing |
| **S4 Enterprise** | Contractual SLA / regulated orgs | Multi-region DR, dedicated DB/VPC where justified (`D-032`) | Only when revenue & contracts justify |

## 2. Mandatory Gate Before S1 Pilot (ALL 7 Required)

- [ ] **G1 — Re-verify Free-Tier Terms:** Re-check Cloudflare Pages/Workers, Neon, and storage provider terms on the go-live date for commercial use, data location, pause/sleep, and backup/PITR limits. Record URLs & date.
- [ ] **G2 — Off-Provider Automated Encrypted Backup:** Nightly logical `pg_dump` encrypted and stored **outside the primary DB provider** (separate provider/account).
- [ ] **G3 — Verified Clean-DB Restore Test:** Execute the 7-step runbook (§4) into a clean database; row counts match and `T-SEC-*` suite passes against the restored copy.
- [ ] **G4 — Written Pilot Agreement:** Signed by each consenting gym (1–3 max) detailing pilot scope, limitations, and data roles.
- [ ] **G5 — Privacy Notice & SMS Consent Wording:** Ready for front-desk display/capture + professional review of `P1, P2, P5, T1` (`09`).
- [ ] **G6 — Incident Contact & Procedure:** Named primary operator + backup contact, escalation path, and 72-hour breach triage checklist (§6).
- [ ] **G7 — Zero Raw Card Data Verified:** Schema, API, and logs checked to confirm zero card PAN/CVV fields anywhere.

## 3. S1 → S2 Exit Triggers (`D-029`, `D-030`)

Move to paid S2 infrastructure (one component at a time — DB first) when **any** trigger occurs:
1. A gym pays or commits to paying for GYMPULSE.
2. Free-tier usage approaches caps (e.g., Neon 1 GB storage / 100 CU-hr, Workers 100k req/day / 10 ms CPU, R2 10 GB) OR a provider alters free terms. *(Exact % alert threshold: owner sets under `D-030`.)*
3. Cold starts, pauses, or downtime affect a live gym front desk.
4. More than 3 gyms OR a multi-branch gym goes live.
5. Free backup/PITR guarantees (e.g., Neon 6h) become insufficient for retention obligations (`D-025`).
6. Enterprise/franchise agreements require contractual availability or stricter residency.
7. A privacy/security review mandates controls unavailable on free tiers.

## 4. Backup Architecture (`PROPOSED` / `ASM-07` — Pending `D-028`)

| Component | Mechanism | Schedule | Encryption & Access | Target / Retention (`PROPOSED` Placeholder) |
|---|---|---|---|---|
| **PostgreSQL Database** | Logical `pg_dump --format=custom --no-owner` via scheduled external runner (e.g., GitHub Actions) | Nightly (off-peak Asia/Manila, e.g., 02:00 PST) | Encrypted with `age` or GPG public key (decryption key stored **offline** by owner); pushed to separate provider/account (e.g., AWS S3 / Backblaze B2 / separate account) | **RPO:** 24h pilot (tighten at S2) · **RTO:** 1 working day · **Retention:** placeholder 30 daily copies (`D-028`) |
| **Object Storage (IDs, photos, receipts)** | Bucket versioning + weekly/nightly encrypted mirror outside primary bucket | Daily/weekly delta | Encrypted at rest; version history tracked separately from tenant quota (`R35`) | Matches `D-028` / `D-025` |
| **Backup Access Control** | Restricted to Owner + 1 named operator | Always | Every download/restore event audited; backups **count as personal data** under RA 10173 | Purge expired copies per retention & deletion rules |

*Budget note (`A3`):* In S0 test the dump/encrypt/restore scripts locally against Docker PostgreSQL at ₱0. Before S1, confirm off-provider storage fits a zero-cost free tier or obtain explicit owner budget approval.

## 5. Restore Test Runbook (Pre-Pilot & Monthly During Pilot)

1. **Select Latest Archive:** Fetch the most recent nightly encrypted backup and verify SHA-256 checksum.
2. **Decrypt Securely:** Decrypt inside an isolated local/ephemeral environment using the offline private key (never upload decrypted dump to public CI artifacts).
3. **Provision Clean Database:** Spin up a fresh, empty PostgreSQL 16 instance and apply runtime roles/extensions (no pre-existing rows).
4. **Restore:** Execute `pg_restore --clean --if-exists --no-owner` and record total wall-clock elapsed time (compare against RTO target).
5. **Verify Row Counts & Sums:** Compare exact counts against source for `organizations`, `branches`, `members`, `member_memberships`, `attendance_sessions`, `member_payments`, `member_refunds`, `audit_logs`, plus confirmed payment centavo totals.
6. **Run Tenant-Isolation Suite:** Point automated `T-SEC-01`..`T-SEC-12` suite at the restored DB; all RLS policies must be `ENABLE` + `FORCE` and pass 100%.
7. **Log & Destroy Temp Copy:** Record date, backup ID, elapsed duration, pass/fail result, and fixes in the ops log; securely destroy the temporary restored DB containing personal data.

*Also re-run after any schema migration that changes table structure or backup format.*

## 6. Monitoring, Alerting & Spending Guardrails

- **Spending Caps (`A3`):** Zero paid auto-renewals. Enable Cloudflare **Spend Management** caps & alerts if any paid service is ever approved (note: async metering can briefly overshoot; returns HTTP `1103` when hit — `VERIFIED`). Track Neon CU-hr & DB size via weekly check / API alert.
- **Health & Error Signals:** Uptime ping on `GET /api/v1/health` (note: frequent pings keep Neon awake and **burn 100 CU-hr/mo free quota** — check carefully!), structured error-rate logging (`request_id`, zero PII), slow-query threshold, offline sync `rejected`/`needs_review` spike, SMS failure-rate alert, **dead-man alert if nightly backup misses >26 hours**.

## 7. Incident Response Outline

| Severity | Example | Target Response | Immediate Action |
|---|---|---|---|
| **P0 — Critical** | Cross-tenant data leak, unauthorized DB access, confirmed breach | Immediate | Isolate affected route/key, revoke compromised sessions/tokens, preserve logs, **start 72-hour RA 10173 / NPC Circular 16-03 triage** with Owner & legal counsel (`P5`) |
| **P1 — High** | Total outage, failed backups >2 days, broken QR check-in across gyms | < 2 hours | Roll back deploy / activate restore runbook, notify pilot gym owners manually |
| **P2 — Medium** | SMS delivery failing, elevated `needs_review` sync errors, Neon cold-start spike | < 1 business day | Inspect provider status, pause failing queue, retry safely via idempotency keys |
| **P3 — Low** | Non-blocking UI bug, print layout glitch | Next release | Log issue, document workaround |

**Post-Incident:** Within 5 business days of P0/P1, write a blameless post-mortem covering root cause, timeline, affected orgs (no PII), and preventive regression tests.
