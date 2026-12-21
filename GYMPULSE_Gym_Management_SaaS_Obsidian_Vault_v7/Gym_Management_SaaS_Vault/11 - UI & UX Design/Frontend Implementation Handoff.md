---
title: Frontend Implementation Handoff
type: engineering-guide
status: recommended
created: 2026-12-21
---

# Frontend Implementation Handoff

> [!important] Status
> **RECOMMENDED, not approved (D-038).** Written so that Cursor can implement the UI consistently once the owner approves the stack and the planning run is reviewed. Do not start building before the approvals in [[../10 - Decision Register/Recommended Decisions Batch 1]].

## 1. Recommended stack

| Concern | Recommendation | Why |
|---|---|---|
| Language | TypeScript (strict) | Matches RC1 backend recommendation; shared types |
| Framework | React with a Vite-based single-page app (or Next.js if server rendering is needed later) | Large ecosystem; fits Cloudflare Pages |
| Styling | Tailwind CSS with design tokens as CSS variables | Fast, consistent, easy to theme |
| Components | Accessible headless primitives (Radix UI, or shadcn/ui built on it) | Keyboard and screen-reader behavior built in |
| Data fetching | TanStack Query | Caching, retries, optimistic updates, offline-friendly |
| Forms | React Hook Form with Zod | Shared validation schemas with the backend |
| Routing | React Router or framework router | Role-aware route guards |
| i18n | i18next or equivalent; English and Filipino catalogs | D-039 |
| PWA | Service worker, web manifest, IndexedDB queue | Offline check-in ([[../03 - Core Modules/Offline Attendance and Sync]]) |
| QR scanning | Browser camera library (for example `BarcodeDetector` with a fallback library) | Needs HTTPS; manual fallback always |
| Charts (later) | A lightweight chart library | Not in MVP |
| Tests | Vitest, Testing Library, Playwright, axe for accessibility | See section 6 |

Alternatives to weigh: Vue or Svelte (smaller bundles, smaller hiring pool). Record the choice in the decision register. Verify current versions and licenses before adoption.

## 2. Non-negotiable frontend rules

1. **No business rules in the frontend.** Membership validity, attendance validity, payment confirmation, entitlements, totals and permissions are decided by the backend (R38). The UI displays results and sends intent.
2. **Hiding is not security.** Use permission data from the backend only to shape the UI; every action is re-checked server-side.
3. **Never trust or send a client-chosen `organization_id` for authorization.** The session decides the tenant.
4. **No secrets in the client bundle.** No QR token derivation, no scoring, no pricing logic.
5. **No sensitive data in URLs, logs, analytics or local storage** beyond the offline queue, which must be minimal, scoped to the branch and cleared on logout.
6. **Idempotent submits** for payments, refunds and check-ins: generate a client request ID, disable repeat taps.
7. **All text through the translation layer.** No hard-coded strings.
8. **Money handled as integers (centavos) or a decimal library**, never floating point.
9. **Dates stored and sent in UTC with the gym's timezone applied for display.**

## 3. Suggested structure

```
apps/web/
  src/
    app/            routes, layouts, role guards
    features/       members, membership, checkin, payments, plans, staff, settings, onboarding, help
    components/     design-system components only (no feature logic)
    lib/            api client, auth, permissions, i18n, offline queue, money, dates
    styles/         tokens.css, tailwind config
    test/           fixtures, mocks
```

Each feature owns its screens, hooks, API calls and tests. Components in `components/` are generic and documented.

## 4. API contract expectations

- Typed client generated from the API contract produced by the planning run (`08-api-inventory`).
- Standard error shape with a code the UI maps to a friendly message.
- Pagination and filtering parameters as defined by the API.
- The server returns the current user's permissions and branch scope for UI shaping.
- Sync endpoint is idempotent and returns accepted, rejected and needs-review items with reasons.

## 5. Performance budgets (placeholders to validate)

- Check-in route: initial JavaScript under about 200 KB compressed; interactive within about 3 seconds on a mid-range Android phone on a slow 4G profile.
- Scan-to-result: about 2 seconds on a good connection; immediate "Saved" feedback offline.
- Lazy-load Reports, Settings and print layouts. Subset fonts. Compress images; member photos resized on upload.
- Verify with Lighthouse and real-device testing.

## 6. Quality gates

- **Accessibility:** automated axe checks per screen plus manual keyboard and screen-reader passes.
- **Component tests:** every design-system component, all states.
- **End-to-end (Playwright):** register member, take payment, issue ID, check in by QR and by ID, duplicate check-in, expired member, frozen member, offline then sync, role differences (Staff cannot refund), branch scope.
- **Visual regression** on key screens (later).
- **Security tests:** frontend cannot reach another tenant's data by editing URLs or IDs (paired with backend tests).
- **Device matrix:** a low-end Android phone, a mid-range tablet, current Chrome, Safari and Edge.

## 7. Rules for AI coding agents (Cursor)

- Read [[Design System Spec]], [[Screen Specs MVP]] and the binding rules before generating UI.
- Use tokens and existing components; do not invent colors or one-off styles.
- Build one screen or component per task, with tests.
- Do not change backend contracts silently; flag mismatches.
- Do not add dependencies without listing name, purpose, license and size.
- Do not guess unresolved business rules; render a configurable setting or a clear placeholder.
- Keep changes small and reviewable; update docs when behavior changes.

## 8. Handoff checklist (before building starts)

- [ ] D-038 to D-041 decided.
- [ ] Planning run output reviewed (API inventory, permissions matrix).
- [ ] Clickable mockups tested with owners and revised.
- [ ] Tokens finalized as `tokens.css`.
- [ ] Copy deck in English and Filipino reviewed by a native speaker.

## Related

[[UI UX Master Plan]] · [[Design System Spec]] · [[Screen Specs MVP]] · [[../07 - Architecture & Infrastructure/Technology Architecture]]
