---
title: Subscription Pricing Proposal PHP
type: monetization
status: proposed
---

# Subscription Pricing Proposal (PHP)

Status: **PROPOSED. Not approved. Hypotheses to validate with gym owners before launch.**
Builds on [[Subscription Plan and Scope]] (formula, guard rules G1 to G7) and [[Subscription Model]]. Prices are monthly, in PHP, and VAT treatment is to be confirmed with an accountant (no legal or tax conclusion is made here).

## 1. What the numbers are anchored on

| Anchor | Finding | Source type |
|---|---|---|
| Gym member fees (PH) | Barangay and independent gyms about P500 to 1,500 per month; low-cost P600 to 1,000; mid-range P1,200 to 2,000; premium P2,000 to 2,500 | search snippets, approximate |
| Gym software in PH | One listing shows fitness booking software "starting at" P3,000 per month and P4,500 per month per location | single listing, weak evidence |
| Global gym software | Perfect Gym from about EUR 129 per month per club; Wellyx from about USD 149 per month | vendor pages |
| SMS | Semaphore about P0.50 to 0.56 per text before VAT; others about P1 | provider pages |
| Payment gateways | PayMongo: GCash about 2.5%, QR Ph about 1.3 to 1.5%, cards 3.5% + P15. HitPay QR Ph about 1% (P20 min). Maya GCash about 2% | provider pages, may change |
| Our hosting floor | Cloudflare Workers Paid is a USD 5 per month minimum per account. Neon Launch has no monthly minimum: USD 0.106 per CU-hour plus USD 0.35 per GB-month storage | provider pricing pages |
| Exchange rate | about P61 to 62 per USD (sources conflict) | approximate |

Reading: a Local gym with 150 members paying about P1,000 grosses about P150,000 per month. A P1,290 subscription is under 1% of that. That is the pricing principle: **keep the fee a small, easily justified share of the gym's revenue, and well below imported tools (about P7,000+ per month).**

## 2. Proposed price table

| | **Local** | **Growth** | **Network** | **Enterprise** |
|---|---|---|---|---|
| For | One independent gym | Owner with 2 to 5 branches | Chains and franchise operators, 6 to 25 branches | 26+ branches, brand platforms, special contracts |
| Monthly base | **P1,290** | **P2,490** | **P5,990** | From **P21,590** (custom-quoted) |
| Annual (10 months paid) | P12,900 | P24,900 | P59,900 | Contract |
| Branches included | 1 | 2 | 6 | 26 |
| Extra branch, monthly | not available (upgrade) | P990 (up to 5) | P790 (up to 25) | P590 |
| Active members (soft cap) | 300 | 1,500 | 8,000 | Custom |
| Staff accounts | 5 | 20 | 100 | Custom |
| SMS credits included per month | 150 | 500 | 2,000 shared | Custom |
| File storage | 5 GB | 25 GB | 100 GB | Custom |
| Trial | 30 days, no card | 30 days | 30 days | Pilot by agreement |

Worked totals (best-fit quote): 1 branch P1,290. 2 branches P2,490. 3 branches P3,480 (3 separate Local would be P3,870). 5 branches P5,460. 6 branches P5,990. 10 branches P9,150. 25 branches P21,000. 26 branches P21,590.

Guard rules check (run on the table with a script, 60 branch counts): total never drops when a branch is added (G2), per-branch price never rises (G4), 3 branches on Growth is cheaper than 3 Local (G5), annual is below 12 times monthly (G6). Brand and name do not enter the formula (G7). Enterprise is a list reference; actual contracts are negotiated and must not break G2 and G4.

## 3. Add-ons (all configurable by Super Admin)

| Add-on | Proposed price | Note |
|---|---|---|
| SMS pack 500 | P450 (P0.90 each) | cost about P0.55 to 0.65 incl. VAT, estimate |
| SMS pack 2,000 | P1,600 (P0.80 each) | |
| SMS pack 10,000 | P7,000 (P0.70 each) | |
| Extra staff seat | P100 per month | above plan limit |
| Extra storage 10 GB | P99 per month | R2 storage cost is a few pesos |
| Setup and data import | P1,500 to 5,000 one time | optional service, replaces spreadsheets and old software |
| Online payments (GCash, Maya, QR Ph) | **No platform fee**; gateway fee passes through at cost | keeps it simple and trustworthy |

## 4. What each plan contains (and what is never gated)

**Never gated, on every plan:** check-in and QR Digital ID, memberships and payments, member records, data export, backups, and data retention after expiry (D-rule: never delete customer data). A plan limit must **never block a member at the door**; limits only warn the owner (warn at 80%, allow 10% grace, then ask to upgrade).

**Local (P1,290): run the gym without notebooks.**
- Check-in scanner, member profile, take payment, plans and packages
- Expiry and renewal SMS reminders (the main revenue-recovery feature)
- Unpaid and expiring lists, daily "Today" dashboard, simple revenue report
- Digital ID with the gym's logo, receipts, Excel/CSV export

**Growth (P2,490): grow beyond one branch.**
- Everything in Local, plus consolidated multi-branch dashboard
- Staff roles and permissions, branch-level reports, audit trail
- Member transfer between branches, promo and discount codes
- Automated win-back messages for lapsed and inactive members
- Online payment links (GCash, Maya, QR Ph)
- Monthly "Value report": reminders sent, renewals recovered, unpaid collected

**Network (P5,990): control a chain.**
- Everything in Growth, plus cross-branch membership (member uses any branch)
- Franchise and chain reports, custom roles, scheduled report emails
- Exports and API access, full audit log
- Priority chat support (target response in 4 business hours) and assisted onboarding
- Quarterly review call

**Enterprise (from P21,590): brand and large-scale programs.**
- Everything in Network, plus uptime commitment and named contact
- Brand-level platform agreement for franchise-wide reporting that never merges subscriptions (each owner keeps their own)
- Custom integrations (for example door or turnstile hardware), single sign-on if needed, custom contract and invoicing

## 5. Retention design (why owners keep paying)

1. **Show the money back every month.** The Value report ("reminders sent, renewals recovered, unpaid collected") is the strongest retention lever. If the report says the system recovered more than it costs, cancelling feels irrational. Illustrative only: if reminders bring back 5 of 200 members at P1,000, that is P5,000 against a P1,290 fee.
2. **History is the moat.** Attendance, payment and member history live in the system, and members carry a QR Digital ID. Keep export always available (honest and trust-building), but make staying easier than rebuilding.
3. **Price grows only when the business grows.** No per-member fee and no punishment for success. Moving up a tier lowers the per-branch price.
4. **Annual plan: 2 months free** (10 paid). Offer at the first successful renewal reminder, not at signup.
5. **Pause instead of cancel.** On downgrade or expiry the account goes read-only after the grace period, data is kept, and reactivation restores everything. A cheaper "hold" fee could be tested later (not proposed now).
6. **Fair and predictable.** Price lock for 12 months on annual, 60-day notice for any price change, no surprise overage charges.
7. **Churn early warning for the Super Admin.** Flag tenants with no staff login for 14 days, falling check-ins, or failed payment, and have a human reach out.
8. **Local support in Filipino and English**, and a real onboarding (import members, print QR cards) in the first week. Most small-gym churn happens before the system is part of the daily routine.

## 6. Unit economics (rough, to be validated)

- Fixed platform cost at start: Workers Paid USD 5 (about P305) plus a small Neon database (low tens of USD) is roughly **P1,000 to 2,000 per month in total**, so a handful of paying Local gyms covers infrastructure. Free tiers apply while usage is small.
- Marginal cost per Local tenant: included SMS about P95 at the high estimate, storage negligible, so **gross margin well above 90% before support time and payment fees**.
- Collecting the subscription itself: QR Ph about 1% to 1.5%, GCash about 2.5%, cards about 3.5% + P15 (plus VAT on the fee). On P1,290 that is about P15 to 70.
- Biggest real costs: your support and onboarding time, and SMS if packs are under-priced.
- Break-even is a people-cost question, not an infrastructure one. Example only: if monthly operating cost incl. support were P60,000, about 30 Growth-equivalent gyms would be needed. Fill in the real figure.

## 7. Risks and how to test

- Competitor evidence for PH gym software is thin (one listing). **Run 10 to 15 owner interviews** using a willingness-to-pay question set (too cheap, cheap, getting expensive, too expensive) per tier. See [[../01 - Product Strategy/Market and Pricing Research Plan]].
- Local at P1,290 may be too high for barangay gyms charging P500 to 800. Option to test: a P790 "Lite" Local (1 branch, 100 members). Not added until interviews support it.
- Founding offer (for example the first 20 gyms get the price locked for 24 months) is a marketing choice that needs approval.
- SMS price depends on the provider and on sender ID registration; recheck before launch.
- Gateway fees and exchange rates move; re-verify before publishing prices.

## 8. Repo implementation notes (for Cursor, read-only finding)

The repo seeds the four plans with NULL prices and identical entitlements. To realize this proposal: store the values above in `subscription_plans` (price, annual price, extra-branch price, member, staff, storage limits), differentiate entitlements by tier, compute totals from base plus branch fees plus add-ons, add SMS credit ledger and packs, make quota guards soft (warn, grace, never block check-in), and wire `assertFeatureEntitlement` into routes. All values must remain configurable by Super Admin with no code change.

## 9. Decisions

| ID | Decision | Status |
|---|---|---|
| D-043 | PHP price table in section 2 | PROPOSED, validate with owner interviews |
| D-044 | Add-on prices and SMS pass-through margin | PROPOSED |
| D-045 | Never block members at the door; soft limits only | RECOMMENDED |
| D-046 | No platform fee on gateway payments | RECOMMENDED |
| D-047 | Annual = 10 months paid; trial 30 days no card | PROPOSED |

Related: [[Trial and Subscription Lifecycle]].
