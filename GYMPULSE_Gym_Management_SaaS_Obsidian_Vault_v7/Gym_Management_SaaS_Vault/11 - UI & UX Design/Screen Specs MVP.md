---
title: Screen Specs MVP
type: screen-spec
status: recommended
created: 2026-12-21
---

# Screen Specs MVP

> [!important] Status
> **RECOMMENDED.** Screens expose rules defined elsewhere in the vault; where a rule is unresolved, the screen shows a configurable setting or a placeholder, never a guessed policy. The backend enforces every permission shown here.

Legend: **Roles** O = Owner, M = Branch Manager, S = Staff. States listed apply to every screen: loading, empty, error, offline, no permission.

## S01 Sign in
- Email or username and password; forgot password; clear error text; no member login (R11).
- Roles: O, M, S. Rate-limited; show lockout message.

## S02 Today (home)
- **Purpose:** answer "how is my gym today" in 5 seconds.
- **Content:** stat cards (people inside now, check-ins today, today's revenue gross / net, new members), "Expiring this week" list with Renew button, "Unpaid" list, onboarding checklist until complete, quick actions (Check in, Add member, Take payment).
- **Roles:** O, M (branch scope), S (limited: no revenue unless permitted).
- **Rules:** revenue labeled gross and net (R25); counts show unique visitors vs sessions clearly (R28).
- **Empty:** first-day state shows the checklist.

## S03 Check-in (scanner)
- **Purpose:** fastest path at the counter.
- **Content:** camera viewfinder, torch, "Enter Gym ID or name" always visible, last 5 check-ins, connection pill.
- **Result overlay:** standardized states in [[Design System Spec]]. Check-out is an explicit action, not a toggle (R16).
- **Offline:** scans are queued with a local ID and shown as "Saved" until validated on sync (R18). Rejected items appear in a review list.
- **Roles:** O, M, S.
- **Failure:** camera permission denied explains how to enable it and offers manual entry (R19).

## S04 Members list
- Search (name, Gym ID, phone), filter chips (Active, Expiring, Expired, Frozen, Unpaid), sort, add button.
- Phone: card list; desktop: table. Within permitted branch scope.
- **Empty:** "No members yet. Add your first member."

## S05 Add member
- **Minimum fields:** full name and phone (optional if the gym chooses). Optional: photo, birth date, notes.
- Duplicate-name warning before saving (R14); Gym ID generated automatically.
- After save: offer "Assign plan and take payment" on the same sheet; offer "Issue ID".
- Do not collect health data in the MVP (see [[../08 - Security & Privacy/Philippine Compliance Checklist]], P9).

## S06 Member profile
- Header: photo or initials, name, Gym ID, status chip, quick actions (Renew, Take payment, Freeze, Show ID).
- Tabs: Overview, Membership, Attendance, Payments, ID.
- Edits restricted to O, M and permitted S; every edit audited (R11).
- Never reachable by Gym ID alone without staff login (R13).

## S07 Assign, renew, freeze membership
- Plan picker (name, duration, price, branch access), start date, payment in the same flow (optional).
- **Freeze sheet:** start date, end date or "until further notice" if the gym allows, reason, shows the new expiry before confirming; approval step if required by setting. Values come from settings ([[../03 - Core Modules/Membership Freeze and Hold Rules]]).
- Renewal prefilled from the last plan.

## S08 Take payment
- Choose member or walk-in, amount (prefilled from plan), method (cash, GCash, bank transfer, other, per gym settings), reference number field when relevant.
- **Staff must confirm payment received** before it is recorded as paid; selecting a method alone does not confirm (R20).
- Creates a receipt (share, print). Prevent double submit. Label receipts as receipts, not "official receipts" until compliance is confirmed.

## S09 Payments and daily summary
- List with filters (date, method, branch, staff). Refund button only for permitted roles; requires reason and confirmation; shows effect on net revenue.
- **Daily summary:** Gross, Refunds, Net, Expenses, expected cash to count, by method; "Close day" confirms.
- Expenses: add with category and note; categories are configurable (accounting scope unresolved).

## S10 Plans
- List and edit membership plans and the walk-in rate: name, duration, price, branch access, freeze allowed.
- Price changes affect new sales only; existing memberships keep their record.

## S11 Digital ID
- Preview of the ID card; Share, Download PDF or image, Print layout (bond paper, photo paper, PVC size).
- Regenerate QR requires confirmation and states that the old QR stops working; revoke has the same rule ([[../03 - Core Modules/Digital Gym ID and QR]]).

## S12 Staff and roles
- Invite staff, assign role and branch scope, deactivate. Role changes need confirmation and are audited.
- Launch roles: Owner, Branch Manager, Staff (RC3). Permissions shown in plain language ("Can take payments", "Can refund").

## S13 Settings
- Gym profile (name, logo, contact, address, hours, timezone, currency).
- Payment methods accepted.
- **SMS reminders:** on or off, schedule, message preview showing no Gym ID or amounts, consent wording to show members, sender status. States clearly that SMS has a cost if applicable ([[../03 - Core Modules/Reminders and Notifications]]).
- Freeze rules and grace period (configurable values).
- Language.

## S14 Help
- Onboarding checklist, short guides, FAQ search, "Contact support".
- Tutorials, recommendations and alerts are visually distinct.

## S15 System states
- Offline banner and sync center (pending, accepted, rejected, needs review).
- 404, 500, session expired, no permission (explains whom to ask).
- Subscription messages (later): informational only; never blocks core attendance or data access (R32, R33).

## Later screens (outline only)
Reports and analytics, branch management and switcher, subscription and billing, GymRank (opt-in, aggregate only), parent reporting, Super Admin app, full Learning Center.

## Accessibility and test hooks

Every screen needs: keyboard path, labeled controls, announced results, stable test IDs. Acceptance criteria belong in the test strategy produced by the planning run.

## Related

[[UI UX Master Plan]] · [[Design System Spec]] · [[Frontend Implementation Handoff]] · [[../03 - Core Modules/Gym Owner Portal]]
