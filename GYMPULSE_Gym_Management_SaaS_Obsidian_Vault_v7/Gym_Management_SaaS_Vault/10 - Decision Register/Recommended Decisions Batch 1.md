---
title: Recommended Decisions Batch 1
type: decision-register
status: recommended
created: 2026-12-21
---

# Recommended Decisions Batch 1

> [!important] Nothing here is approved
> These are recommendations for the product owner to approve, change, or reject. Per [[Open Decisions and Approval Log]], an AI recommendation is not an approval. When you decide, update the register and the [[../99 - Archive & Change Log/Change Log]].

Goal: unblock the [[../01 - Product Strategy/MVP Scope and Phasing]] with the fewest decisions.

## Recommendations

| ID | Decision | Recommendation | Reason | Trade-off | Decision needed from owner |
|---|---|---|---|---|---|
| D-001 | Backend language | **TypeScript** across frontend and backend | One language, fits the Cloudflare Workers candidate, large hiring pool | Heavy analytics later may want a Python worker | Approve or choose another |
| D-003 | Tenant model | **Shared PostgreSQL**, `organization_id` on every tenant row, RLS plus backend checks, cross-tenant tests | Already the vault's direction; cheapest to start | RLS must be designed and tested carefully | Approve; then draft schema and RLS |
| D-006 | Roles at launch | **Owner, Branch Manager, Staff, Super Admin** only | Matches single gyms and small chains; parent/brand roles come with franchise sharing | Permission matrix still needs writing per action | Approve the four roles |
| D-009 | Prices | **Defer** until market research | No evidence yet | Delays billing design | Set research deadline |
| D-016 | Payment gateway | **Defer** until owner interviews; MVP records payments manually | Gym-to-member payments are manual in MVP | Online payments come later | Approve deferral |
| D-021 | Freeze rules | Use the defaults in [[../03 - Core Modules/Membership Freeze and Hold Rules]] | Avoids inconsistent staff handling | Numbers are placeholders | Set the numbers |
| D-028 | Backups | Nightly, off-provider, restore test before pilot | See [[../07 - Architecture & Infrastructure/Backup Restore and Hosting Exit Plan]] | Small cost possible | Approve targets |
| D-030 | Exit from free hosting | Use the exit triggers in the same note | Prevents surprise outages | Needs a budget (D-029) | Set the budget |
| D-036 | Offline attendance | **Option A (provisional, validate on sync)** | Simplest safe approach | Offline scans are not trusted until sync | Approve option |

## Approved so far in this batch

| ID | Decision | Date | Note |
|---|---|---|---|
| D-035 | First notification channel is **SMS** | 2026-12-21 | Provider, cost, templates still open. See [[../03 - Core Modules/Reminders and Notifications]] |

## Not covered here

D-002 (provider combination), D-004, D-005, D-007, D-010 to D-015, D-017 to D-020, D-022 to D-027, D-029, D-031, D-032 remain open. Most are post-MVP, except D-002, D-004 (at least the MVP subset), D-025, D-026 and D-029, which should be revisited before the pilot.
