# GYMPULSE — Roles & Permissions Matrix

> **STATUS: `PROPOSED` — AWAITING OWNER APPROVAL (`D-006`, `ASM-03`).**
> Members have **no login account or password** (`R11`). Launch roles in M1–M4: **Super Admin**, **Organization Owner**, **Branch Manager**, **Gym Staff** (`RC3`). **Parent/Brand Administrator** and dedicated **Support Personnel** arrive post-MVP.

## 1. Role Definitions & Scopes

| Role | Phase | Scope | Description |
|---|---|---|---|
| **Owner** (`owner`) | M1 | `organization` (all branches owned by org) | Full control of own tenant: branches, staff, plans, members, finance, settings, exports |
| **Branch Manager** (`branch_manager`) | M1 | `assigned_branches` | Manages daily operations, staff oversight (non-owner), attendance, freezes (non-backdated), branch-scoped finance |
| **Gym Staff** (`staff`) | M1 | `assigned_branches` (capability-gated) | Front-desk execution governed by explicit capability flags (`can_register_member`, `can_scan`, `can_manage_membership`, `can_record_payment`, `can_generate_id`) |
| **Super Admin** (`super_admin`) | M1 (basic) / Post-MVP (full) | `platform` | Manages plans, quotas, entitlements, gateways, GymRank, monitoring. **Tenant private records only via justified, audited break-glass (`R34`)** |
| **Parent/Brand Admin** (`parent_brand_admin`) | Post-MVP | `shared_aggregates` | Views ONLY explicitly granted summary/KPI categories from linked independent orgs (`R6`) |
| **Support Personnel** (`support`) | Post-MVP | `platform` (ticket-scoped, read-only) | Controlled, time-boxed, audited troubleshooting (handled by `super_admin` during pilot) |

## 2. Permission Matrix (`Role × Module × Action × Scope`)

Legend: **Org** = own organization · **Br** = assigned branch(es) · **Own** = own created/personal records · **Cap** = requires explicit staff capability flag · **Apr** = requires secondary approval or Owner-only · **BG** = audited break-glass only · **Shr** = approved shared aggregates only · **—** = denied.

*Actions covered (Section 6):* `view`, `create`, `edit`, `archive`, `delete`, `approve`, `refund`, `export`, `manage_settings`, `manage_staff`, `manage_subscription`, `freeze`.

| Module | Role | view | create | edit | archive | delete | approve | refund | export | manage_settings | manage_staff | manage_subscription | freeze |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Organization & Profile** | Owner | Org | — | Org | — | — | Org | — | Org | Org | — | — | — |
| | Branch Mgr | Org (basic) | — | — | — | — | — | — | — | — | — | — | — |
| | Staff | Org (basic) | — | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Branches** | Owner | Org | Org | Org | Org | — | Org (req) | — | Org | Org | — | — | — |
| | Branch Mgr | Br | Org (req) | Br (hours) | — | — | — | — | — | — | — | — | — |
| | Staff | Br | — | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Staff & Roles** | Owner | Org | Org | Org | Org | — | Org | — | Org | — | Org | — | — |
| | Branch Mgr | Br | — | — | — | — | — | — | — | — | — | — | — |
| | Staff | Own | — | Own (pwd) | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Members & Digital ID/QR** | Owner | Org | Org | Org | Org | — | Org | — | Org | — | — | — | — |
| | Branch Mgr | Br / Org* | Br | Br | Br | — | — | — | Br | — | — | — | — |
| | Staff | Br / lookup | Cap | Cap | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Memberships & Plans** | Owner | Org | Org | Org | Org | — | Org | — | Org | Org | — | — | Org (incl. back-date) |
| | Branch Mgr | Br (plans: Org) | Br (assign) | Br (assign) | — | — | Br (freeze) | — | Br | — | — | — | Br (no back-date) |
| | Staff | Br | Cap (assign) | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Attendance & Offline Sync** | Owner | Org | Org | Org (corr w/ reason) | — | — | Org (sync rev) | — | Org | Org | — | — | — |
| | Branch Mgr | Br | Br | Br (corr w/ reason) | — | — | Br (sync rev) | — | Br | — | — | — | — |
| | Staff | Br | Cap (scan/ID) | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Finance (Gym-to-Member)** | Owner | Org | Org | — (append-only) | — | — | Org | Org | Org | Org | — | — | — |
| | Branch Mgr | Br | Br | — | — | — | Br (disc) | Apr | Br | — | — | — | — |
| | Staff | Own (shift) | Cap (record) | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | BG | — | — | — | — | — | — | — | — | — | — | — |
| **Notifications (SMS)** | Owner | Org | Org | — | — | — | — | — | Org | Org | — | — | — |
| | Branch Mgr | Br | — | — | — | — | — | — | — | — | — | — | — |
| | Staff | — | — | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | Meta/BG | — | — | — | — | — | — | — | — | — | — | — |
| **Audit Logs** | Owner | Org | — | — | — | — | — | — | Org | — | — | — | — |
| | Branch Mgr | Br (ops) | — | — | — | — | — | — | — | — | — | — | — |
| | Staff | — | — | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | Platform / BG | — | — | — | — | — | — | Platform | — | — | — | — |
| **Subscription (Post-MVP)** | Owner | Org | — | — | — | — | — | — | Org (inv) | — | — | Org (upgrade/cancel) | — |
| | Branch Mgr / Staff | — | — | — | — | — | — | — | — | — | — | — | — |
| | Super Admin | Platform | Platform | Platform | Platform | — | Platform | Platform | Platform | Platform | — | Platform | — |
| **Parent Reporting (Post-MVP)** | Owner | Org (grants) | Org (grant) | — | Org (revoke) | — | Org | — | — | Org | — | — | — |
| | Parent/Brand Admin | Shr | — | — | — | — | — | — | Shr | — | — | — | — |
| **Permanent Deletion (Post-MVP)** | Super Admin | Platform | Platform | — | — | **Apr (2-step)** | **Apr** | — | — | Platform | — | — | — |

*\*Branch Managers/Staff see members whose `home_branch_id` is assigned OR who have an active membership permitting check-in at that branch (minimal profile fields during scan).*

## 3. Sensitive Actions Requiring Separate Permission or Secondary Approval

| Sensitive Action | Required Authority / Gate | Audit Requirement |
|---|---|---|
| **Member payment refund** (`member_refunds`) | `owner` or `branch_manager` with explicit `can_refund` flag (`PROPOSED`) | Reason, original payment link, branch retained, immutable audit |
| **Financial adjustment** (`financial_adjustments`) | `owner` only | Signed delta, mandatory reason, linked entity |
| **Back-dated membership freeze** (`R22`) | `owner` only | Mandatory reason, old & new expiry logged |
| **Attendance correction** (`R16`) | `owner` or `branch_manager` | Full `previous_snapshot` + `new_snapshot` + reason |
| **Offline `needs_review` resolution** (`R18`) | `owner` or `branch_manager` | Approver ID, decision (`accepted`/`rejected`), reason |
| **Staff role change / capability escalation** | `owner` only (cannot self-demote last owner) | Before/after role & capabilities JSON |
| **Bulk data export (CSV/PDF)** | `owner` (or `branch_manager` branch-scoped) | Export event, filter scope, row count |
| **Super Admin tenant record inspection** (`R34`) | `super_admin` break-glass only | Mandatory ticket/reason, time-limited, `is_platform_event = true` |
| **Permanent deletion** (`R35`, post-MVP) | 7-stage workflow + legal-hold & retention check + dual/owner sign-off | Deletion verification & tamper-resistant audit |
