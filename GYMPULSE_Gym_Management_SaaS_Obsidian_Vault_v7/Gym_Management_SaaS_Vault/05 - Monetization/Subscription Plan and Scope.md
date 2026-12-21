---
title: Subscription Plan and Scope
type: business-model
status: proposed
created: 2026-12-22
---

# Subscription Plan and Scope

Peso prices, add-ons and retention design: [[Subscription Pricing Proposal PHP]] (proposed).

> [!important] Status
> **PROPOSED, not approved.** No prices are set here. The tier direction below comes from the product owner's latest notes; branch boundaries are illustrative. Extends [[Subscription Model]] and [[Trial and Subscription Lifecycle]].

## 1. Owner direction (carried in from the owner's notes)

- One subscription per **Gym Organization**, never per branch.
- The price **rises as the business grows**, but an owner is never punished with a second subscription for expanding.
- **Ownership and business scale decide the tier. Brand does not.** A local name and an established brand are priced the same way.
- Pricing = **base plan + branch fees + add-ons**, all configurable by Super Admin with no backend code change.
- Franchise: one owner with three locations = one organization and one subscription. Three different owners = three organizations and three subscriptions. A brand owner may have a separate platform agreement for franchise-wide reporting; it never merges subscriptions.

## 2. Tiers (names PROPOSED)

| Tier | Who it is for | Illustrative branches (D-010, owner decides) |
|---|---|---|
| **Local** | One independently operated gym, usually one location | 1 |
| **Growth** | Growing business with several branches under the same owner | 2 to 5 |
| **Network** | Larger business or regional network with many branches | 6 to 25 |
| **Enterprise** | Large organizations needing extensive controls, custom terms | 26 or more, custom agreement |

This replaces the earlier tier name "Global" with **Enterprise**, as in the owner's notes. The illustrative boundaries fit the owner's examples (1, 3, 5, 12 and 50 branches) and are not final.

## 3. Price formula

```
Monthly total = Base(plan)
              + max(0, branches − included_branches(plan)) × branch_fee(plan)
              + Σ add-ons
Annual total  = Monthly total × 12 × (1 − annual discount)
```

All values are Super Admin settings. Add-on types: extra branches, extra storage, extra staff, SMS credits, integrations, support level.

### Price guard rules (testable, no prices needed)

| # | Rule |
|---|---|
| G1 | Adding a branch never forces a second subscription. |
| G2 | Total price never goes down when a branch is added (the business pays more as it grows). |
| G3 | Price per branch never goes up as the branch count grows (volume discount). |
| G4 | **Best fit:** the owner is always quoted the cheapest eligible plan for their branch count, so nobody pays more on a lower tier than the next tier would cost. |
| G5 | Three branches on Growth cost less than three separate Local subscriptions would. |
| G6 | Annual price is no more than 12 times the monthly price. |
| G7 | Brand or gym name has no effect on price. |

### How to choose the numbers (inputs still needed)

1. **Cost floor** per organization: hosting and storage, SMS, payment gateway fees, support time.
2. **Owner interviews:** what gyms pay now and what feels too expensive ([[../01 - Product Strategy/Market and Pricing Research Plan]]).
3. **Competitor prices**, from cited public sources only.
4. Draft two or three price points per tier, test with owners and in the pilot, then record under D-009.

## 4. What differs between tiers

Never paywall (R32, R33): security, member records, core attendance, basic finance, data retrieval and export, expiry grace. These stay on every tier.

| Dimension | Local | Growth | Network | Enterprise |
|---|---|---|---|---|
| Included branches | 1 | few | many | custom |
| Staff and storage allowance | set per tier | set per tier | set per tier | custom |
| Member cap | **none or very high** (do not punish growth) | same | same | same |
| Insights | single-gym | consolidated and branch comparison | same plus advanced | custom |
| SMS reminders | included credits, top-up add-on | more | more | custom |
| Parent/franchise reporting | no | no | optional add-on | included, by agreement |
| Support | standard | standard | priority | dedicated |
| Custom branding, audit export | no | no | optional | yes |

GymRank participation is open to every tier, and tier must never influence score (R30).

## 5. Scope by stage

| Stage | What is in |
|---|---|
| **A. Pilot (now)** | Plans visible, 30-day trial, quotas unlimited, no charges. Super Admin sets plan per organization. Billing is manual |
| **B. Launch billing** | Price calculator with best-fit quote; manual then gateway payments (D-016); billing records and SaaS invoices (separate from gym-to-member payments); lifecycle states with real behavior; trial and renewal reminders; compliance review of SaaS invoicing |
| **C. Growth** | Annual plans, discounts and promotions, add-on store, SMS credit top-ups, enterprise agreements, parent platform agreement, usage reporting |
| **Not in scope** | Per-branch full subscriptions, brand-based pricing, deleting data on expiry, charging without consent |

**Lifecycle behavior (proposed):** trial, active, past due, grace, suspended. Suspension limits new activity (for example adding branches or SMS) but **never blocks attendance, data viewing, export, or reactivation**, and never deletes data.

## 6. Check against the repository (read-only review)

I read `github.com/wzmrvo/GymPulse` (commit "implement M5-M7 enterprise platform…"). I did not run the app or its tests.

**Already built:** configurable plans with prices, branch, staff, member and storage limits, trial days, analytics and support levels (`subscription_plans`); per-organization overrides; add-ons and discounts tables; quota checks when creating branches, staff, members and uploading files (empty limit means unlimited); a Super Admin plans page; billing record table; storage alert thresholds; "preserve data on expiry" policy; GymRank configured so tier does not bias score.

**Gaps against this plan**

| # | Finding | Suggested fix |
|---|---|---|
| 1 | Five plans are seeded: local, growth, network, **global** and enterprise. Global and Enterprise overlap | New migration that archives `global`; keep Enterprise. Do not edit old migrations |
| 2 | All four original plans share the same entitlements (everything on), and Enterprise uses different keys | Define one shared key list and set per tier |
| 3 | `assertFeatureEntitlement` exists but I found no route that calls it, so entitlements are not enforced | Call it on gated features (Insights depth, parent reporting, advanced analytics) |
| 4 | `additional_branch_price` is stored but never used to compute a price | Add a price calculator and best-fit plan function with the G1 to G7 tests |
| 5 | Status values (grace, past due, suspended) exist but I found no code that changes behavior by status | Add the lifecycle rules in section 5, tested |
| 6 | Staff count appears to include the owner, and it is unclear what counts toward the member cap | Decide and document what counts |
| 7 | Tier names and "Global" still appear in the planning docs in `docs/gympulse-planning` | Update to Enterprise after approval |

## 7. Decisions

| ID | Decision | Recommendation |
|---|---|---|
| D-008 | Tier names | Local, Growth, Network, Enterprise (replaces Global) |
| D-010 | Included branches per tier | Use the illustrative boundaries until pilot data |
| D-011 | Extra branch pricing | Per-tier branch fee with volume discount, guard rules G1 to G7 |
| D-014 | Member cap | None or very high on every tier |
| D-017 | Analytics entitlements | Consolidated Insights from Growth up |
| D-042 | Best-fit quote rule (G4) and lifecycle behavior (section 5) | Approve as written |
| D-009, D-012, D-013, D-016 | Prices, storage, overage, gateway | Stay open until market research and the cost floor are done |

## Related

[[Subscription Model]] · [[Trial and Subscription Lifecycle]] · [[../10 - Decision Register/Open Decisions and Approval Log]] · [[../06 - Platform Administration/Super Admin Platform]]
