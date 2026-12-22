# GYMPULSE Subscription Pricing & Entitlements (v4)

> **Status:** `PROPOSED` — Commercial values are seeded as editable defaults in PostgreSQL (`subscription_plans` and `platform_configs`) and are NOT finalized until approved by the product owner (`NEEDS_OWNER_DECISION`).

## 1. Canonical Plans & Alias Resolution

The repository uses three canonical primary tiers enforced by migration `0012` and extended by `0015`:

| Canonical DB Key | Display Name | Badge Seal | Monthly (PHP) | Annual 10-for-12 (PHP) | Included / Max Self-Serve Branches | Extra Branch Rate (Monthly) |
|---|---|---|---:|---:|---:|---|
| `solo_gym` | Solo Gym | Black `#111827` | ₱1,290 | ₱12,900 | 1 / 1 | N/A |
| `multi_branch` | Multi-Branch | Blue `#0066FF` | ₱2,490 | ₱24,900 | 2 / 5 | +₱990/mo (branches 3–5) |
| `enterprise` | Enterprise | Gold `#D4AF37` | ₱5,990 | ₱59,900 | 6 / 25 | +₱790/mo (7–25), +₱590/mo (26+) |

Legacy prompt aliases are mapped via `normalizePlanCode()` in `packages/shared/src/quote-engine.ts`:
- `local` → `solo_gym`
- `growth` → `multi_branch`
- `network`, `global` → `enterprise`

## 2. Golden Quote Verification Table (Monthly PHP)

All quotes are computed purely by `quote()` / `quoteForPlan()` using integer centavos:

| Branches | Optimal Plan | Monthly Charge | Annual (10-for-12) | Annual Savings |
|---:|---|---:|---:|---:|
| 1 | `solo_gym` | ₱1,290.00 | ₱12,900.00 | ₱2,580.00 |
| 2 | `multi_branch` | ₱2,490.00 | ₱24,900.00 | ₱4,980.00 |
| 3 | `multi_branch` | ₱3,480.00 | ₱34,800.00 | ₱6,960.00 |
| 5 | `multi_branch` | ₱5,460.00 | ₱54,600.00 | ₱10,920.00 |
| 6 | `enterprise` | ₱5,990.00 | ₱59,900.00 | ₱11,980.00 |
| 10 | `enterprise` | ₱9,150.00 | ₱91,500.00 | ₱18,300.00 |
| 25 | `enterprise` | ₱21,000.00 | ₱210,000.00 | ₱42,000.00 |
| 26+ | `enterprise` | ₱21,590.00 (at 26) | ₱215,900.00 | ₱43,180.00 |

## 3. Entitlements & Quotas (Non-NULL Explicit Values)

- **Owner Seat Rule (`ASSUMED`):** The `owner` role NEVER consumes a staff seat (`AND role <> 'owner'`).
- **Per-Extra-Branch Growth:**
  - `multi_branch`: `+3` staff seats, `+5 GB` storage, `+0` SMS credits per branch beyond 2.
  - `enterprise`: `+4` staff seats, `+5 GB` storage, `+100` SMS credits per branch beyond 6.
- **Active Member Definition (`packages/shared/src/active-member.ts`):** Counted if NOT deleted/archived AND holds a valid non-day-pass membership, OR a frozen membership inside its freeze window, OR a valid non-test check-in within `subscriptions.policy.activeMemberWindowDays` (default 30 days). Prospects, leads, day-pass-only visitors, expired, deleted, and archived members are excluded. Explain view available at `GET /api/v1/subscription/active-members-explain`.
- **Active Member Soft Cap:** Never blocks check-ins, receipts, or existing member renewals. Uses warning (80%), grace (100%–110%), and upgrade prompt states.
- **Report History:** `solo_gym` 3 mo, `multi_branch` 12 mo, `enterprise` 36 mo.
- **Audit Log Retention:** `solo_gym` 0 days (security events retained regardless), `multi_branch` 30 days, `enterprise` 365 days.
- **Access Profiles:** `solo_gym` 2 locked (Owner, Staff), `multi_branch` 4 editable, `enterprise` 10 editable.

## 4. Pricing Guard Rules (G1–G7)

Validated on every Super Admin `POST /api/v1/admin/subscriptions/plans` edit across 1–60 branches (`validatePricingGuards()`). Violations return HTTP `400 PRICING_GUARD_VIOLATION`.

- **G1–G4:** Monotonic total price, monotonic effective per-branch price, smooth tier transitions, and no tier inversion where fewer branches cost more than more branches.
- **G5:** 3 branches on `multi_branch` (₱3,480) must cost less than 3 `solo_gym` plans (₱3,870).
- **G6:** Annual price never exceeds `12 × monthly`.
- **G7:** Extra branch rates never exceed base included per-branch economics.

## 5. Open Decisions (`NEEDS_OWNER_DECISION`)

- Final Enterprise launch pricing (₱5,990/mo vs prior ₱7,990/mo draft).
- Exact public launch trial duration and whether reverse trial is enabled by default.
- Official launch announcement date & grandfathering window for early adopters.
