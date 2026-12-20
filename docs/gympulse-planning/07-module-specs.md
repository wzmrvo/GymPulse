# GYMPULSE — Core Module Specs, Workflows & UX Design

## 1. Organization & Branch Registration (`R1`–`R5`, `R10`, `ASM-16`)

- **Local Gym Registration:** Creates `organizations` + designated Main Branch (`branches.is_main = true`, `R3`) + Owner `users` & `organization_memberships` (`role = 'owner'`). Sets default timezone (`Asia/Manila`), currency (`PHP`), and placeholder `policy_config_json`.
- **Branded / Independent Franchisee Registration:** Creates a **separate** `organizations` tenant and subscription; optional `brand_id` label only (`R5`). Linking to a parent/brand org happens post-MVP via verified invite code/opaque org ID + parent approval — **never** by searching org names (`R10`).
- **Additional Same-Owner Branch:** Owner creates directly inside authenticated Studio (OR manager submits `branch_addition_requests` → Owner verifies & approves → new `branches` row created under existing `organization_id`, keeping all member IDs & history intact — `R4`).

## 2. Member Lifecycle (`R11`–`R14`, `ASM-17`)

- **Create:** Authorized Owner/Staff enter `full_name`, `home_branch_id`, optional `phone_e164`, optional photo, `sms_consent` (+ source). System checks `normalized_name` inside same org; if duplicate matches exist, **warns staff** (never auto-merges, `R14`).
- **Identity:** Server assigns immutable UUID `member_id` and sequential org-unique human-readable `gym_id` (e.g., `IH-000125`). `gym_id` stays unchanged across name edits, plan changes, QR regeneration, and profile updates (`R12`).
- **Edit / Archive:** Owner/Staff only (`R11`). Sensitive field edits write `audit_logs` before/after snapshots (redacting raw phone numbers). Archiving preserves historical attendance & financial records.

## 3. Membership & Freeze/Hold Lifecycle (`R21`, `R22`, `ASM-06`, `ASM-18`)

```mermaid
stateDiagram-v2
    [*] --> pending : Plan assigned (awaiting start/payment)
    pending --> active : Activated
    active --> frozen : Freeze approved (monthly+, 7-30d placeholder)
    frozen --> active : Unfreeze (expiry += actual frozen days)
    active --> grace : Past current_end_date (within grace_days)
    grace --> active : Renewed
    grace --> expired : Past grace_end_date
    active --> expired : grace_days = 0 & past current_end_date
    active --> cancelled : Cancelled by Owner
    expired --> active : Renewed
```

- **Durations (`R21`):** `daily`, `weekly`, `monthly`, `quarterly`, `annual`, `custom` (`duration_days > 0`). Validity uses exact calendar dates in branch timezone (`ASM-18`).
- **Branch Access (`R21`):** `single`, `selected` (`member_membership_branches`), or `all` within the owning organization only.
- **Freeze/Hold Configurable Placeholders (`R22`, `ASM-06`):** Allowed on monthly+ plans (`freeze_allowed = true`); min 7 days; max 30 days/term; max 2 separate freezes/term (placeholder); ₱0 default fee (separate payment if configured); approved by `owner` or `branch_manager`; **back-dating requires `owner` + mandatory reason**. Active check-in must be closed first. While `frozen`: check-ins rejected, SMS reminders suppressed, frozen days excluded from attendance/GymRank. On manual/early/scheduled unfreeze: `current_end_date += actual_frozen_days`. All changes audited.

## 4. Explicit Check-In & Check-Out (`R16`, `R17`, `R19`, `R20`, `ASM-11`)

```mermaid
sequenceDiagram
    participant S as Front-Desk Staff (PWA)
    participant A as API Server
    participant DB as PostgreSQL (RLS)
    S->>A: POST /attendance/check-in (qr_token OR gym_id, branch_id, idempotency_key)
    A->>DB: Resolve member via QR hash or gym_id (scoped to org_id)
    DB-->>A: Member + active membership + allowed branches + open sessions
    A->>A: Validate: member active, not frozen, branch allowed, no active check-in
    alt Unfinished prior session (>12h stale)
        A-->>S: 409 STALE_SESSION_EXISTS (prompt staff to flag/close with reason)
    else Active session exists
        A-->>S: 409 ALREADY_CHECKED_IN
    else Membership expired / frozen / wrong branch
        A-->>S: 422 CHECKIN_DENIED (explicit reason code)
    else Valid
        A->>DB: INSERT attendance_sessions (status=checked_in, server check_in_at)
        A-->>S: 201 Checked In (minimal member summary)
    end
```

- **No Toggle:** Check-in (`POST /attendance/check-in`) and Check-out (`POST /attendance/check-out`) are separate explicit endpoints. Duplicate checkout or checkout without active session returns `409`/`422`.
- **Manual Fallback (`R19`):** Authenticated staff can always search/enter `gym_id` when camera/QR is unavailable.
- **Corrections (`R16`):** `owner`/`branch_manager` edits write an immutable `attendance_corrections` row with full `previous_snapshot`, `new_snapshot`, and mandatory `reason`.
- **Payment Separation (`R20`):** Active membership check-ins never trigger per-visit charges. Walk-in payments are recorded & confirmed separately.

## 5. Offline Attendance & Sync (`R18`, `ASM-04`, `ASM-10`, `ASM-13`)

```mermaid
stateDiagram-v2
    [*] --> queued_local : Scan while offline (IndexedDB + idempotency_key)
    queued_local --> syncing : Online / Sync Now
    syncing --> accepted : Valid member/plan/branch/token & drift <= 15m & age <= 24h
    syncing --> needs_review : Drift > 15m OR age > 24h OR stale conflict
    syncing --> rejected : Revoked QR / frozen / expired / wrong branch / cross-tenant
    needs_review --> accepted : Manager approves (audited)
    needs_review --> rejected : Manager rejects with reason (audited)
```

- **Option A (`ASM-04`, `PROPOSED`)** stores `device_captured_at`, `server_received_at`, `is_offline = true`, `clock_drift_seconds`, and `idempotency_key`. Replaying the same batch returns the original disposition with **zero duplicates**. Only `accepted` records count toward reports & GymRank. Nothing is silently dropped; `rejected` and `needs_review` populate a manager review queue.
- **Option B Trade-Off:** Encrypted local roster snapshot gives offline pass/fail answers, at the cost of delta-sync complexity, revocation lag, and sensitive personal data resting on staff phones. Deferred unless pilot demands it.
- **Walk-in Payments (`ASM-13`):** Online-only confirmation in MVP.

## 6. Digital Gym ID & QR Issue / Regenerate / Revoke (`R13`, `R15`, `ASM-12`, `ASM-17`)

- **Card Fields:** Gym logo & branding, gym name, member full name, Gym ID (`IH-000125`), QR code (opaque random token only — **zero PII**), membership type, expiry date (if applicable), optional photo.
- **Token Security:** 256-bit CSPRNG token → SHA-256 hash stored in `member_qr_tokens.token_hash`. Default 1 active token per member (`ASM-12`). Regenerate atomically revokes the prior token with reason (`lost_card`, `compromised`, `reissue`). A lost phone/card never requires creating a new member record.
- **Delivery & Print:** Vector SVG / client-assisted PNG & PDF export + bond/photo/PVC print layouts (CR80 85.6×53.98 mm preset). Downloaded and shared directly by Owner/Staff (`ASM-17`) — no public unauthenticated URL.

## 7. Payments, Receipts, Refunds & Expenses (`R20`, `R23`–`R26`, `ASM-15`)

- **Strictly Separate Domain (`R23`):** Gym-to-member payments (`member_payments`) are isolated from GYMPULSE SaaS billing (`saas_payments`).
- **Manual Confirmation Workflow (MVP):** Selecting `cash`, `gcash`, or `bank_transfer` saves `status = 'pending'`. Only explicit staff confirmation (`confirmed_by_user_id`, `paid_at`) sets `status = 'confirmed'` and generates an internal `receipt_number` (`R20`). Zero raw card PAN/CVV fields anywhere (`R24`).
- **Receipt Disclaimer (`ASM-15`, pending `T1`):** Generated receipts MUST display **"Payment Record / Acknowledgement (Not an Official Receipt)"**.
- **Refunds & Math (`R25`):** Partial or full refunds reference `original_payment_id`, retain original `branch_id`, require mandatory `reason`, and cannot exceed remaining refundable balance.
  - `Net Revenue = Gross Confirmed Revenue − Refunds`
  - `Operating Profit = Net Revenue − Operating Expenses`
  - Never label gross payments as "profit". Distinguish gross, refunds, net, expenses, taxes/liabilities (when applicable), and operating profit.

## 8. SMS Reminders & Notifications (`R27`, `ASM-14`)

- **Channel:** SMS only (`A2`). Built behind `SmsProvider`; runs `MockSmsProvider` in S0/M3 until owner approves provider/budget (`D-035`).
- **Proposed Schedule (Placeholders):** `7 days before`, `3 days before`, `day of expiry` (sent inside branch local send window, e.g., `09:00–18:00`).
- **Strict Rules:** Check `sms_consent = true`, `sms_opted_out_at IS NULL`, and membership `status <> 'frozen'`. Content contains first/short name, gym name, expiry date ONLY — **no Gym ID, no amounts, no balances, no health data**. Deduplicated via `UNIQUE(organization_id, schedule_step_key)`. Masked phone (`+639******1234`) in `notification_logs`; zero raw phone numbers in general application logs. Failed sends show in staff/owner view after bounded retries.

## 9. UX Principles, Role Experiences & Owner Portal Scope

**Design System Principles:** Clear top/side navigation; WCAG AA accessible contrast; responsive desktop/tablet/phone layouts (touch-friendly scanner UI on mobile); explicit **empty, loading, and error states** (including Neon wake-up retry hint & offline banner); confirmation dialogs for destructive/sensitive actions (revoke QR, refund, archive, back-dated freeze); fast search & filter controls; **progressive disclosure** so single-branch gyms never see franchise/enterprise menus.

| Role | Primary Experience / Layout |
|---|---|
| **Owner (`Studio`)** | Consolidated dashboard, branch switcher (hidden when 1 branch), finance summary, plans, staff, profile, reports, Learning Center |
| **Branch Manager** | Assigned-branch daily ops, sync review queue, freeze approvals, branch-scoped finance, staff schedule visibility |
| **Gym Staff** | Mobile/tablet **scanner-first** home: big Check-In / Check-Out toggle buttons, manual Gym ID search, offline queue indicator, quick walk-in payment record |
| **Parent/Brand Admin** *(Post-MVP)* | Read-only aggregate KPI dashboard showing approved org summaries only |
| **Super Admin (`Admin`)** | Separate platform console route: org metadata, plans, entitlements, monitoring, GymRank, audit logs |

**Owner Portal 15-Module Map:**

| Module | Phase | Notes |
|---|---|---|
| Dashboard | **MVP (M3)** | Active members, today's check-ins, today's net revenue, expiring soon |
| Members | **MVP (M2)** | List, create, edit, duplicate warning, archive, Gym ID |
| Attendance | **MVP (M2)** | Live QR scan, manual check-in/out, offline queue & review queue |
| Memberships | **MVP (M2)** | Plans, assign, renew, expiry/grace, freeze/unfreeze |
| Payments & Finance | **MVP (M3)** | Manual payments, receipts, refunds, expenses, daily revenue |
| Digital ID | **MVP (M2)** | Preview, PDF/PNG download, PVC print layout, regenerate/revoke |
| Gym Profile | **MVP (M1–M3)** | Name, owner, logo, contact, address, hours, branding, plans, walk-in rate, payment methods, currency, timezone, status |
| Staff & Roles | **MVP (M1)** | Invite, assign branches, granular capabilities, archive |
| Notifications | **MVP (M3)** | SMS consent status, toggle, send window, delivery/failure log |
| Learning & Help Center | **MVP (M3 basic) / Post-MVP (full)** | Core non-premium feature! 8-step onboarding (profile → branding → plans → payment methods → first member → Digital ID → first QR check-in → dashboard), FAQs, troubleshooting. Keep **Tutorial**, **Recommendation**, and **Operational Alert** visually distinct and tagged with app version. |
| Reports | **MVP (basic daily) / Post-MVP (deep)** | Daily revenue & attendance logs in M3; historical exports later |
| Organization & Branch Mgmt | **MVP (M1 add branch) / Post-MVP (relationships)** | Single-branch gyms see minimal "Add Branch" button only |
| Subscription & Billing | **Post-MVP** | Plan tier, trial status, invoices, add-ons |
| Storage Usage | **Post-MVP** | Org quota & branch usage breakdown |
| Analytics | **Post-MVP** | Multi-branch comparison, retention, peak hours |
