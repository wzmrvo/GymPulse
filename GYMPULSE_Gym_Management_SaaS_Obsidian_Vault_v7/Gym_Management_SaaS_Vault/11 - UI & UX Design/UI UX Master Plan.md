---
title: UI UX Master Plan
type: design-plan
status: recommended
created: 2026-12-21
---

# UI/UX Master Plan

> [!important] Status
> **RECOMMENDED, not approved.** Visual identity, framework and language choices are listed as decisions D-038 to D-041 in [[../10 - Decision Register/Open Decisions and Approval Log]]. No business rule is decided here; screens only expose rules already in the vault. Details: [[Design System Spec]], [[Screen Specs MVP]], [[Frontend Implementation Handoff]].

## 1. Who we design for

Gym owners and front-desk staff in the Philippines. They are busy, often not technical, standing at a counter with a phone or tablet, sometimes on weak internet. They judge the product on one question: **"Can I see who is paid up, check people in fast, and know today's money?"**

| Persona | Context | Needs most | Design implication |
|---|---|---|---|
| **Owner-operator** (single gym) | Phone first, desktop at night | Today's numbers, who is expiring, who owes | A "Today" home screen that answers in 5 seconds; plain words |
| **Front-desk staff** | Tablet or phone at the counter, queue forming | Fast check-in, take payment, register walk-ins | Scanner-first screen, huge result feedback, minimal typing |
| **Branch manager** | Tablet and desktop | Staff activity, branch revenue, corrections | Branch-scoped views, approvals queue |
| **Multi-branch owner** | Desktop | All branches at a glance, then drill down | Branch switcher appears only when there is more than one branch |
| **Super Admin** (internal) | Desktop | Platform operations | Separate app, post-MVP |

## 2. Design principles

1. **Front desk first.** The most frequent task (check-in) must take about two seconds and one tap.
2. **Answer, then explain.** Lead with the number or status, details one tap deeper.
3. **Plain words.** "Expiring soon", "Unpaid", "Frozen", not system terms. Filipino and English supported.
4. **Simple until it grows.** A single-gym owner never sees branch, franchise, or organization concepts (rule R4). They appear when a second branch exists.
5. **Never make staff guess.** Every result has a clear color, icon and sentence (success, expired, frozen, wrong branch, already checked in, revoked QR, saved offline).
6. **Money is unambiguous.** Gross, refunds, net and expenses are labeled separately; never call revenue "profit" (R25).
7. **Offline is visible, not scary.** A calm status pill shows connection and pending sync (R18).
8. **Safe by design.** Destructive or sensitive actions need confirmation, a reason, and respect permissions. Hiding a button is not security; the backend decides (R38).
9. **Accessible by default.** WCAG 2.2 AA, 44 px minimum touch targets, never color alone.
10. **Light and fast.** Works on low-end Android phones.

## 3. Information architecture

**Owner and Branch Manager (desktop sidebar, tablet rail, phone bottom bar)**

| Item | MVP | Contents |
|---|---|---|
| Today | Yes | Daily summary, expiring list, unpaid list, quick actions |
| Check-in | Yes | Scanner, manual Gym ID search, recent check-ins |
| Members | Yes | List, search, add, member profile |
| Payments | Yes | Record payment, receipts, refunds, expenses, daily summary |
| Plans | Yes | Membership plans and walk-in rate |
| Reports | Later | Analytics, branch comparison |
| Staff | Yes | Staff accounts and roles |
| Settings | Yes | Gym profile, payment methods, SMS reminders, branches (later), subscription (later) |
| Help | Yes | Guides, onboarding checklist |
| GymRank | Later | Opt-in competition |

**Phone bottom bar (5 items):** Today, Members, **Check-in (center, prominent)**, Payments, More.
**Front-desk Staff** sees only what their permissions allow: typically Check-in, Members, Payments.
**Branch switcher:** top-left, visible only when the organization has two or more branches.
**Global search:** one box that finds members by name, Gym ID or phone (within permitted scope).

## 4. Key flows and targets

Targets are design goals to test, not guarantees.

| Flow | Target | Notes |
|---|---|---|
| Check in a member by QR | 1 scan, result in about 2 seconds | Full-screen color result with sound and vibration |
| Check in by Gym ID | Under 10 seconds | Type last digits or name, tap, confirm |
| Register a new member and take payment | Under 60 seconds | Name plus phone is enough; photo optional; plan and payment on one sheet |
| Renew an expiring member | 3 taps from the Today list | Pre-filled plan and price |
| Freeze a membership | Under 30 seconds | Reason, dates, approval if required |
| Close the day | Under 1 minute | Daily summary: gross, refunds, net, expenses, cash to count |
| Issue Digital ID | 2 taps | Share, download PDF or image, or print |
| Onboarding | Under 15 minutes to first real check-in | Checklist, not a long form |

## 5. First-run onboarding (checklist, resumable)

1. Gym profile (name, logo, contact, hours, timezone).
2. Create at least one membership plan and the walk-in rate.
3. Choose accepted payment methods.
4. Add the first member.
5. Issue the first Digital ID.
6. Do the first QR check-in.
7. Turn on SMS expiry reminders (needs consent wording).

Show progress on Today until done. Each step links to a 60-second guide ([[../03 - Core Modules/Learning Center and Help Center]]). Keep tutorials, recommendations and alerts visually different.

## 6. States every screen must handle

Loading (skeleton), empty (with a next action), error (what happened, what to do), offline, no permission (explain and who to ask), success. Specified in [[Screen Specs MVP]].

## 7. Language, currency, time

- English and Filipino (Tagalog) as a proposal (D-039). All text in translation files from day one.
- Currency shown as ₱ with thousands separators; amounts use tabular numerals.
- Dates in the gym's timezone (default Asia/Manila); times 12-hour with AM/PM by default.
- Phone input accepts Philippine formats and stores a normalized number.

## 8. Success measures (for pilot testing)

| Measure | Target to test |
|---|---|
| Owners complete "register member + payment" without help | at least 4 of 5 |
| Median QR check-in time | about 2 seconds on a mid-range phone |
| Owners find "who is expiring this week" | within 10 seconds |
| Staff misread of check-in result | none in 20 trials |
| Onboarding to first check-in | under 15 minutes |
| Accessibility audit | no critical issues |

Run 5 owner sessions on clickable mockups before building ([[../01 - Product Strategy/Market and Pricing Research Plan]]).

## 9. Visual direction

Clean, confident, energetic but calm: dark ink sidebar, light work surface, teal as the trust color, coral "pulse" accent used sparingly for highlights. Rounded cards, generous spacing, large numbers. Full tokens in [[Design System Spec]]. Mockups of seven key screens (Today dashboard, check-in scanner, success and expired results, member profile, take payment, digital ID) are in the Design artifact "GYMPULSE key screens": https://claude.ai/artifact/QS4EQzsZy1fTRWJ1ha1xEa . They use placeholder names, prices and numbers, and have not yet been tested with gym owners.

## 10. Phasing

| Phase | UI work |
|---|---|
| M1 | App shell, login, role-aware navigation, settings skeleton, design system base |
| M2 | Members, member profile, memberships and freeze, check-in scanner and results, Digital ID, offline status |
| M3 | Payments, receipts, refunds, expenses, daily summary, SMS settings, Today dashboard, onboarding checklist |
| M4 | Accessibility and low-end device pass, polish, empty and error states, pilot help content |
| Later | Reports, branches, subscription and billing, GymRank, Super Admin, full Learning Center |

## 11. Decisions needed

| ID | Decision | Recommendation |
|---|---|---|
| D-038 | Frontend stack | React with TypeScript, Tailwind CSS, accessible component primitives, installable web app (PWA). See [[Frontend Implementation Handoff]] |
| D-039 | Launch languages | English and Filipino |
| D-040 | Visual identity (logo, final colors, font) | Use [[Design System Spec]] as a working palette; commission a logo after trademark checks |
| D-041 | Device targets | Mid-range Android phone and tablet first, desktop browsers second |

## Related

[[../01 - Product Strategy/MVP Scope and Phasing]] · [[../03 - Core Modules/Gym Owner Portal]] · [[../03 - Core Modules/Offline Attendance and Sync]]
