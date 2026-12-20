# GYMPULSE — Later Phases Outline (Post-MVP Design & Data Hooks)

**Scope Rule:** Outline-level design only (`Section 5`). **Zero invented prices, branch counts, storage GB quotas, SMS bundles, or finalized GymRank formulas.** All monetary/quota values stay empty/configurable until the owner decides (`14-decision-register.md`).

## 1. SaaS Subscriptions, Trials & Entitlements (`R23`, `R31`–`R33`)

- **Proposed Tiers (NOT Final):** `Local` (independent single-location), `Growth` (multi-branch), `Network` (established chains), `Global` (large/international). Prices, branch counts, add-on rates, staff caps, and storage allowances remain **`UNRESOLVED`** (`D-008`–`D-014`).
- **Proposed Trial (NOT Final):** 30-day higher-tier trial, one per verified organization, starts at workspace activation, notices at `7, 3, 1` days remaining, zero automatic charge without explicit consent, customer data preserved after expiry (`D-015`).
- **10 Lifecycle States (`R33`):** `trial` → `active` → `renewal` / `upgrade` / `downgrade` → `past_due` → `grace` → `suspension` → `cancellation` → `reactivation`.
- **Non-Paywalled Core (`R32`):** Never paywall essential security, basic member access, core attendance, basic finance, or customer data retrieval/export/reactivation. Backend enforces all entitlements — hiding a UI button is never security.
- **Data Hooks in M1–M4:** `organizations.feature_flags_json` (simple MVP flags); outline tables `subscription_plans`, `organization_subscriptions`, `saas_invoices`, `saas_payments` (strictly separate from `member_payments`), `entitlement_overrides`.

## 2. Storage Control Center & Quotas (`R31`, `R35`)

- **Quota Model:** Organization-wide allowance with branch-level usage visibility; storage add-ons allow expansion without forcing a tier upgrade. **Backups and temporary storage are tracked separately** from tenant quotas.
- **Over-Quota Behavior (4-Step — NO Auto-Delete):** (1) Notify org, (2) Explain usage breakdown by branch/category, (3) Offer upgrade or storage add-on, (4) Restrict *new* uploads only if needed. Never delete financial, attendance, or member records.
- **Data Hooks in M1–M4:** `stored_files` records `organization_id`, `branch_id`, `size_bytes`, `entity_type`, `retention_class`, `expires_at`, `deleted_at`; outline table `storage_usage_snapshots`.

## 3. 7-Stage Permanent Deletion Workflow (`R35`)

`Detection → Analysis → Review → Approval → Deletion → Verification → Audit`

| Classification | Examples | Auto-Delete? | Required Controls |
|---|---|---|---|
| **Safe Candidates** | Expired temp files, abandoned multipart fragments, verified orphan blobs | Eligible after grace rule | Confirm zero DB reference + not under `legal_holds` |
| **Conditional Candidates** | Old generated exports/PDFs, obsolete documents, expired logs, aged backups | Policy-gated (`D-025`) | Retention check + Super Admin review/approval |
| **Protected Records** | Financial transactions, attendance history, audit logs, legally retained records | **NEVER** | Hard-blocked by role grants & workflow gate |

**Physical Storage Note:** Deleting a DB row does NOT immediately reclaim disk space (requires `VACUUM`/compaction), and deleting an object must account for object versioning, read replicas, and encrypted backup expiration.
**Data Hooks in M1–M4:** `stored_files.retention_class`, outline tables `legal_holds` and `deletion_requests`, `deletion_stage_enum`.

## 4. Deep Business Analytics & Historical Snapshots (`R28`, `R29`)

- Internal to each organization (private financials & branch comparisons).
- Preserves raw events; aggregates nightly into `daily_branch_metrics` (materialized views / reporting tables) to avoid full-table scans.
- Always distinguishes **Unique Visitors** (distinct `member_id`) from **Total Sessions** (valid accepted check-ins).
- **Data Hooks in M1–M4:** Immutable event tables (`attendance_sessions`, `member_payments`, `member_refunds`, `operating_expenses`) with `branch_id` + `is_test_record` flag; outline table `daily_branch_metrics`.

## 5. GymRank Platform Competition (`R30` — NO Finalized Formula)

- Platform-wide gym-versus-gym competition across **daily, weekly, monthly, and yearly** periods. Strictly separate from internal private analytics.
- **Proposed Categories (NOT Final):** Most Active Members (unique valid visitors), Most Gym Visits (valid sessions), Member Engagement (active visitors ÷ eligible active memberships), Attendance Consistency.
- **Recommended Participation:** Opt-in (`gymrank_enrollments.opted_in`), verified gyms only, **subscription tier must NEVER affect score**.
- **Privacy Guarantee:** Displays approved aggregate gym-level metrics ONLY — never member names, phones, individual attendance, payments, or finances.
- **Anti-Manipulation:** Verified gyms & valid members; repeated scans cannot inflate scores (one active session at a time + optional daily cap per member TBD); excludes `cancelled`, `rejected`, `needs_review`, `is_test_record`, and `frozen` days; consistent timezone cutoffs (open under `D-018`); zero manual owner score editing; Super Admin controls verification, eligibility, disqualification, and disputes.
- **Neutral Scoring Options (For Owner Selection Later — `D-018`, `D-019`):**

| Option | Approach | Pros | Cons / Trade-Off |
|---|---|---|---|
| **Option 1 — Volume-Based** | Rank by total valid sessions or unique visitors | Dead simple to explain and audit | Heavily favors large gyms over small neighborhood gyms |
| **Option 2 — Rate / Engagement Normalized** | Rank by active visitors ÷ eligible active memberships (with minimum threshold) | Fair across gym sizes; rewards retention | Needs strict min-member threshold & anti-gaming against purging inactive members |
| **Option 3 — Size-Tiered Leaderboards** | Separate brackets (e.g., Small / Medium / Large) scored by consistency + volume | Fair peer comparison without hiding real volume | More complex to configure and requires transparent bracket boundaries |

- **Data Hooks in M1–M4:** `attendance_sessions.is_test_record`, `sync_status = 'accepted'`, `membership_freezes`; outline tables `gymrank_enrollments`, `gymrank_periods`, `gymrank_scores`.

## 6. Parent / Brand & Franchise Reporting (`R5`–`R7`, `R26`)

- Independent franchisee orgs stay isolated tenants. Relationships live in `organization_relationships` (candidate types: `parent_company`, `brand`, `franchise`, `licensee`, `management`, `reporting` — **not final**, `D-004`).
- Sharing happens solely through explicit, scoped, revocable, audited `data_sharing_grants` pointing to pre-aggregated summary categories (`aggregate_attendance`, `revenue_summary`, `royalty_summary` TBD). Zero PII or itemized transactions by default.
- **Data Hooks in M1–M4:** `organizations.brand_id` (label only), outline tables `organization_relationships` and `data_sharing_grants`.

## 7. Full Learning Center, Extra Channels & Super Admin Console

- **Learning Center (Core Non-Premium):** Expand M3 basic guides into video walkthroughs, annotated screenshots, interactive checklists, and troubleshooting tied to app version.
- **Additional Channels:** Email and Push added post-MVP behind the same provider-independent notification architecture.
- **Super Admin Console (`Admin`):** Separate protected interface covering overview, organizations, brands/branches, relationships, plans/pricing, entitlements, payments, trials, data management, storage control center, permanent deletion, backup/recovery, infra monitoring, platform analytics, GymRank management, support, and audit logs.
- **Platform Metrics:** MRR, active organizations, churn, failed payments, trial conversion, storage consumption, infrastructure cost, gateway fees, support cost, maintenance cost, and operating margin.
