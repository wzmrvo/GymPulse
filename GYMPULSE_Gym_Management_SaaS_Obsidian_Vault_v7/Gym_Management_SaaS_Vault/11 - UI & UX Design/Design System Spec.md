---
title: Design System Spec
type: design-system
status: recommended
created: 2026-12-21
---

# Design System Spec

> [!important] Status
> **RECOMMENDED working palette and tokens.** Final brand identity (D-040) is not approved and the GYMPULSE name is not trademark-cleared. Contrast ratios below were computed against WCAG 2.x.

## 1. Color tokens

| Token | Hex | Use | Contrast note |
|---|---|---|---|
| `ink-900` | #0F172A | Primary text | 16.7:1 on page background |
| `ink-950` | #0B1220 | Sidebar background | White text 18.7:1 |
| `slate-600` | #475569 | Secondary text | 7.6:1 on white |
| `slate-500` | #64748B | Placeholder, captions (large or non-essential only) | 4.8:1 on white |
| `bg-page` | #F6F7F9 | App background | |
| `surface` | #FFFFFF | Cards, sheets | |
| `border` | #E2E8F0 | Dividers, inputs | |
| `primary-700` | #0F766E | Buttons, links, active nav | White text 5.5:1 |
| `primary-800` | #115E59 | Pressed, strong emphasis | White text 7.6:1 |
| `primary-100` | #CCFBF1 | Selected rows, soft highlight | Text `primary-800` 6.7:1 |
| `pulse-500` | #FF5A4E | Accent fills, highlights, charts only. **Not for text on white** (3.1:1). Use `ink-900` text on it (5.8:1) | |

**Status colors** (always pair with icon and word, never color alone):

| Status | Text / icon | Soft background | Meaning |
|---|---|---|---|
| Success `#15803D` | `#166534` | `#DCFCE7` | Active, paid, checked in |
| Warning `#B45309` | `#92400E` | `#FEF3C7` | Expiring soon, unpaid balance |
| Danger `#B91C1C` | `#991B1B` | `#FEE2E2` | Expired, rejected, revoked |
| Info `#1D4ED8` | `#1E40AF` | `#DBEAFE` | Frozen, information |
| Neutral `#334155` | `#334155` | `#E2E8F0` | Pending sync, archived |

All text and soft-background pairs above meet 4.5:1 (computed 6.4 to 7.2).

**Dark mode:** not in MVP. Tokens are defined as CSS variables so a dark theme can be added later.

## 2. Typography

- Font: **Inter** with system fallback (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). Self-host and subset for speed. Supports English and Filipino text.
- Numerals: **tabular** for money, counts and tables.
- Scale (px / line): 12/16 caption, 14/20 secondary, 16/24 body (minimum for inputs, avoids phone zoom), 18/28 section, 22/30 page title, 28/36 stat, 40/44 hero number, 56/60 check-in result.
- Weights: 400 body, 500 labels, 600 headings and buttons.
- Maximum line length 70 characters for help text.

## 3. Spacing, shape, elevation

- 4 px base grid: 4, 8, 12, 16, 24, 32, 48.
- Radius: 8 inputs and chips, 12 cards, 16 sheets, full for avatars and pills.
- Elevation: cards use border plus very light shadow; sheets and dialogs one stronger shadow. No heavy drop shadows.
- Layout: phone single column (16 px margins); tablet two panes (list and detail); desktop sidebar 240 px plus content max width 1280 px.
- Breakpoints: 0 to 639 phone, 640 to 1023 tablet, 1024 and up desktop.

## 4. Components

| Component | Rules |
|---|---|
| Button | Primary (teal), secondary (outline), destructive (red), ghost. Minimum height 44 px, 48 px on the front-desk screens. Loading state disables repeats (important for payments). One primary per view |
| Input | Visible label above, helper text, error text with icon. Phone (+63), money (₱), date and search variants |
| Status chip | Icon + word + soft background. Set: Active, Expiring, Expired, Frozen, Unpaid, Paid, Pending sync, Rejected |
| Stat card | Big number, label, optional change since yesterday, tap to drill down |
| List row | Avatar or initials, name, Gym ID, status chip, one key detail; whole row tappable |
| Table | Desktop only; becomes cards on phone; sortable, filter chips, sticky header |
| Bottom sheet / modal | Sheet on phone, dialog on desktop; focus trap; Escape closes |
| Scanner viewfinder | Square frame, torch toggle, manual-entry button always visible, permission-denied help |
| Check-in result overlay | Full-width color panel, icon, member name and photo, status sentence, membership expiry, one next action; auto-dismiss on success after a short delay, stays on failure until tapped |
| Offline pill | "Online", "Offline: 3 saved, will sync", "Syncing", "Needs review (2)" |
| Digital ID card | Gym logo and name, member name, Gym ID, QR, plan, expiry (see [[../03 - Core Modules/Digital Gym ID and QR]]); light and print-safe versions |
| Stepper / checklist | Onboarding progress, resumable |
| Empty state | Simple illustration or icon, one sentence, one action |
| Toast | Confirmation that does not block; errors that need action use inline messages, not toasts |
| Skeleton | Used instead of spinners for lists and cards |
| Confirm dialog | For refund, revoke QR, archive, role change; states consequence; sensitive actions ask for a reason |

## 5. Check-in result states (standardized)

| State | Color | Sentence (example) | Next action |
|---|---|---|---|
| Checked in | Success | "Welcome, Ana. Active until 30 Jan." | Auto-dismiss |
| Already checked in | Info | "Ana is already inside since 5:42 PM." | Check out |
| Membership expired | Danger | "Expired on 12 Dec." | Renew |
| Membership frozen | Info | "Frozen until 5 Jan." | View |
| Unpaid balance (if gym rule blocks) | Warning | "Balance due." | Take payment |
| Wrong branch | Warning | "Not valid at this branch." | View plan |
| QR revoked or unknown | Danger | "This QR is no longer valid." | Search by name |
| Saved offline | Neutral | "Saved. Will be verified when online." | Continue |

Messages are examples; final wording is part of the Filipino and English content review.

## 6. Accessibility requirements

- WCAG 2.2 AA minimum: contrast, focus visible, keyboard operable, labels, error identification, target size at least 24 px (we use 44 px).
- Status never by color alone (icon and text).
- Respect reduced motion; success feedback also has sound and vibration that can be turned off.
- Screen-reader names for icon buttons; live regions announce check-in results.
- Forms keep entered data on error. Do not time out front-desk screens unexpectedly.
- Test with a screen reader, keyboard only, 200% zoom, and a low-end Android device.

## 7. Content and voice

- Short, kind, direct. Verbs on buttons: "Add member", "Take payment", "Renew".
- Use gym language: member, plan, check in, walk-in, expires.
- Errors say what happened and how to fix it. Never blame the user.
- No marketing tone inside operational screens.
- Money: "Gross", "Refunds", "Net", "Expenses". Do not use "Profit" for gross.

## 8. Iconography and imagery

One consistent outline icon set (for example Lucide), 20 or 24 px. Member photos optional; initials avatars by default. No stock photo clutter in the operational UI.

## Related

[[UI UX Master Plan]] · [[Screen Specs MVP]] · [[Frontend Implementation Handoff]]
