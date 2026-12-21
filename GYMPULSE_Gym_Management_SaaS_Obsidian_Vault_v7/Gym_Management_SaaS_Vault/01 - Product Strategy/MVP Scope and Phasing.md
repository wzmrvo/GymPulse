---
title: MVP Scope and Phasing
type: product-spec
status: recommended
created: 2026-12-21
---

# MVP Scope and Phasing

> [!important] Status
> **RECOMMENDED, not approved.** This note narrows the nine-phase [[../09 - Delivery & Governance/Development Roadmap]] into a first sellable product. Implementation still requires explicit product-owner approval (see Home, constraint 12).

## Goal of the MVP

Let **one to three real gyms** run daily operations on GYMPULSE instead of a spreadsheet or notebook, and learn what they would pay for.

A gym owner will judge the MVP on: *Can I register a member, see if they are paid up, check them in quickly, and see today's money?*

## In the MVP

| Area | Included | Notes |
|---|---|---|
| Foundation | Organization, branches, staff/owner login, four roles | Schema supports multiple branches from day one; UI can stay simple. See [[../10 - Decision Register/Recommended Decisions Batch 1]] |
| Tenant isolation | `organization_id` on every tenant row, RLS, cross-tenant tests | Non-negotiable. See [[../02 - Organization & Tenancy/Tenant Isolation and Data Ownership]] |
| Members | Create, edit, search, archive; Gym ID | See [[../03 - Core Modules/Member Management and Identity]] |
| Memberships | Plans, assign, renew, expiry tracking, grace period | Freeze handled by [[../03 - Core Modules/Membership Freeze and Hold Rules]] |
| Attendance | QR check-in/out, manual Gym ID fallback, offline queue | See [[../03 - Core Modules/Attendance Management]] and [[../03 - Core Modules/Offline Attendance and Sync]] |
| Digital ID | PDF and image of ID with QR, regenerate and revoke QR | See [[../03 - Core Modules/Digital Gym ID and QR]] |
| Finance (basic) | Membership and walk-in payments, receipts, refunds, expenses, daily revenue | Gym-to-member only. No online gateway required; record cash, GCash and bank transfer manually |
| Reminders | SMS expiry and renewal reminders | See [[../03 - Core Modules/Reminders and Notifications]] |
| Owner dashboard | Active members, today's check-ins, today's revenue, expiring memberships | Minimal version of [[../03 - Core Modules/Gym Owner Portal]] |
| Help | Short in-app guides for the above | Full Learning Center later |
| Safety | Audit log for sensitive actions, backups, restore test | See [[../07 - Architecture & Infrastructure/Backup Restore and Hosting Exit Plan]] |

## Explicitly out of the MVP

- GymRank and platform-wide leaderboards (needs enough participating gyms to mean anything).
- Parent/brand reporting and franchise data sharing.
- Automated SaaS subscription billing and payment gateway. During the pilot, billing is manual or free.
- Super Admin storage tools and permanent deletion workflows. Pilot support can use controlled manual procedures with an audit trail.
- Deep analytics, branch comparison dashboards, materialized reporting.
- Add-ons, promotions, plan-tier entitlements engine (a simple on/off feature flag is enough).
- Member login, member self-service, public directory.
- Email and push notifications (SMS first).
- Multi-region or paid infrastructure.

## Phase mapping

| MVP phase | Roadmap phases it draws from | Exit criteria |
|---|---|---|
| M1 Foundation | Phase 1 | Cross-tenant access tests pass; roles enforced on backend |
| M2 Daily operations | Phase 2, part of 4 | A gym can register members, assign memberships, and check in by QR or Gym ID |
| M3 Money and reminders | Phase 3, part of 5 | Payments, receipts, refunds, daily revenue match a manual test day; SMS reminders delivered |
| M4 Pilot | Part of 9 | Restore test passed; 1 to 3 gyms using it for at least 30 days with consent |

Do not begin a phase because the previous one has code. Require acceptance criteria and owner review.

## Acceptance criteria (draft examples)

- Staff from Organization A cannot read, edit, or list any record of Organization B, including by guessing IDs or changing `organization_id` in a request.
- Knowing a Gym ID does not reveal a member profile to an unauthenticated person.
- A duplicate check-in is rejected; a checkout without an active check-in is rejected.
- Scanning the same QR twice in a row does not create two valid sessions.
- A revoked QR token fails validation.
- A branch manager sees only assigned branches.
- Refund reduces net revenue and keeps the original branch.
- An offline check-in syncs once, not twice, when connectivity returns.
- Restoring last night's backup into a clean database reproduces yesterday's member and payment counts.

## After the MVP (in priority order, to be re-evaluated with pilot feedback)

1. Subscription billing and entitlements.
2. Branch and organization analytics.
3. GymRank (opt-in, simple first formula).
4. Franchise/parent reporting.
5. Super Admin storage and deletion tooling.
6. Learning Center depth.

## Related

[[Product Vision and Scope]] · [[Confirmed Requirements vs Proposals]] · [[Market and Pricing Research Plan]]
