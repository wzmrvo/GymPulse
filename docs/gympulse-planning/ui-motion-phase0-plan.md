# GYMPULSE — UI & Motion Phase 0 Audit & Plan (`feat/ui-motion`)

**Branch:** `feat/ui-motion` (branched from `feat/v5-hardening-finance` at `606aa48`)
**Mode:** Phase 0 Audit & Plan ONLY (no UI edits or 500-member seeding performed yet; awaiting approval).
**Skill read & applied:** `design-motion-principles` (`SKILL.md` + `workflows/audit.md`).

---

## 1. Context Reconnaissance

- **Project type:** Multi-tenant Gym Business Operating System (operational SaaS dashboard + mobile-first Member Portal + QR Kiosk).
- **Stack:** React 18 + Vite 6 + CSS custom properties (`apps/web/src/styles.css`, 4,221 lines) + `lucide-react` (zero Framer Motion / GSAP dependency; lean CSS-first bundle at `224.68 kB` main entry chunk).
- **Existing motion inventory:**
  - Tokens defined in `styles.css`: `--duration-fast: 120ms`, `--duration-base: 180ms`, `--duration-slow: 240ms`, `--duration-brand: 620ms`, `--ease-out: cubic-bezier(0.2, 0.8, 0.2, 1)`, `--ease-enter: cubic-bezier(0.22, 1, 0.36, 1)`.
  - Keyframes (7 total): `surfaceEnter`, `pageEnter`, `backdropEnter`, `shimmer`, `ecgTraceReveal`, `ecgSweepLoader`, `drawerSlideIn`.
  - Infinite animations (2 total — both legitimately transient): `ecgSweepLoader` (loading spinner) and `shimmer` (skeleton). Zero decorative infinite status pulses.
  - Mandatory accessibility guard present: `@media (prefers-reduced-motion: reduce)` (`styles.css:4178`) collapses animation/transition durations and scroll behavior.
  - Signature brand mark (`BrandLogo.tsx`): one-shot `ecgTraceReveal` on auth screens + hover ripple on sidebar lockup; `BrandPulseLoader` for lazy route fallbacks.
- **Measured UI surface counts:**
  - `229` conditional render branches (`&& (` / `? <`) across TSX files.
  - `16` dialog/modal markers (`modal-backdrop` / `role="dialog"`).
  - `9` stateful tab switches (`setTab(` / `setActiveTab(`).
  - `47` CSS `transition:` / `animation:` rules.

---

## 2. Proposed Designer Weighting (`design-motion-principles`)

| Lens | Weight | Rationale |
| --- | --- | --- |
| **Emil Kowalski** (Restraint, speed, frequency gate) | **Primary** | High-frequency daily desk tool (`dashboard`, `members`, `attendance`, `finance`). Keep routine interactions ≤ 180ms or instant; never animate keyboard actions. |
| **Jakub Krehel** (Subtle production polish) | **Secondary** | Shipped commercial polish for dialogs, toasts, sidebar collapse, tab swaps, and Member Portal (`/portal`). Target 180–280ms GPU-only `transform`/`opacity` transitions. |
| **Jhey Tompkins** (Expressive delight) | **Selective** | Restricted to empty states, onboarding completion, and `BrandLogo` ECG signature reveal — never on data tables or finance forms. |

---

## 3. Motion & Performance Gaps Found (Audit)

1. **Modal & Dialog Exit Snaps (Important — Jakub):**
   - `ConfirmDialog.tsx`, `MemberProfileModal.tsx`, and inline modals unmount instantly (`if (!open) return null`) with enter animation only. Add lightweight CSS exit/enter state helper (no Framer Motion bloat needed).
2. **Toast Dismissal Snap (Important — Jakub):**
   - `Toast.tsx` filters toasts out of state immediately with no slide/fade-out transition on auto-dismiss or click close.
3. **Tab Panel Content Snaps (Important — Emil/Jakub):**
   - `NotificationsPage.tsx`, `RetentionBiPage.tsx`, `MemberProfileModal.tsx`, and `FinancePage.tsx` swap tab panels with zero subtle opacity/translate settle (`pageEnter` is route-level only).
4. **SMS Progress Bar Layout Transition (Minor — Performance):**
   - `NotificationsPage.tsx:202` animates `width` (`transition: 'width 200ms ease'`). Swap to GPU-composited `transform: scaleX(...)` with `transform-origin: left` to avoid layout recalculation.
5. **500-Member List Pagination & Render Scaling (Important — Performance):**
   - `MembersPage.tsx` requests `/members` without a `"Load More"` cursor button (`nextCursor`) or search debounce. Before deciding on virtualization, Phase 1 will seed **500 members strictly on `dev-v5`** (never production) and measure actual scroll/render FPS & DOM count.
6. **Signed-In Owner Responsive QA Gap (Required):**
   - Previous browser QA covered public routes (`/login`, `/portal`, `/pricing`). Signed-in owner pages (`dashboard`, `members`, `check-in`, `finance`, `subscription`, `notifications`, `retention`, `portal` signed-in pass) have NOT yet been walked at `1280×800`, `768×1024`, and `360×800`.

---

## 4. Proposed Execution Plan (Awaiting Approval)

1. **Phase 1 — Motion Polish (CSS-first, 0 new deps):**
   - Subtle CSS-only tab-panel settle (`.tab-panel-enter`, `150ms`, `opacity`/`translateY(2px)`).
   - Smooth toast enter/exit (`transform`/`opacity`, `180ms`) in `Toast.tsx`.
   - Switch `NotificationsPage.tsx` progress bar from `width` to `transform: scaleX(...)`.
   - Add crisp enter/exit state on `ConfirmDialog.tsx` and keep keyboard/Escape instant.
   - Verify `prefers-reduced-motion: reduce` disables all new motion.
2. **Phase 2 — `dev-v5` 500-Member Seed & `/members` Performance Check:**
   - Seed a dedicated **dev-v5 test org** with **500 synthetic members** (strictly guarded by `assertSafeDatabaseTarget` — NEVER production!).
   - Verify `/members` cursor pagination (`Load More` wired to `nextCursor`), search debounce (`250ms`), scroll smoothness, and render timing. Add row windowing only if profiling shows jank.
3. **Phase 3 — Signed-In Owner & Member Portal Live Browser QA (`1280`, `768`, `360`):**
   - Walk every required page using seeded `dev-v5` test data:
     - `dashboard` (`/`), `members` (`/members`), `check-in` (`/attendance`), `finance` (`/finance`), `subscription` (`/subscription`), `notifications` (`/notifications`), `retention` (`/retention`), and signed-in `portal` (`/portal`).
   - Fix any horizontal overflow, clipped controls, overlapping badges, or dark/light contrast issues found.
   - Clean up temporary seeded test rows after QA (or leave labeled dev-only fixture if requested).
4. **Phase 4 — Verification Gates & Final Report:**
   - Run `pnpm typecheck`, `pnpm lint:boundaries`, `pnpm test:unit`, `pnpm build` (confirm main chunk stays `< 500 kB`), and relevant RLS tests.
   - Commit cleanly per phase on `feat/ui-motion` (no push, no merge).

**Status:** STOPPED after Phase 0 as instructed. Ready to begin Phase 1 upon approval (or weighting adjustment).
