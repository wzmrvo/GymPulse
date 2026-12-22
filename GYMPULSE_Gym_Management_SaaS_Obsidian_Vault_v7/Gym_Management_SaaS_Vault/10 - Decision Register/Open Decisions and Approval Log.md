---
title: Open Decisions and Approval Log
type: decision-register
status: active
---

# Open Decisions and Approval Log

Do not invent final values for these items. Record options, recommendation, consequences, owner decision, and date.

## Brand and product naming

| ID | Decision | Status |
|---|---|---|
| D-033 | SaaS working brand name | APPROVED: **GYMPULSE** (2026-12-20). Trademark, domain, company-name, and social-handle clearance remain unverified. |

Proposed product naming: GYMPULSE Studio, GYMPULSE Admin, GYMPULSE ID, GYMPULSE Rank, GYMPULSE Insights, and GYMPULSE Learn. These are working product labels and may be refined without changing the approved umbrella brand.

## Critical architecture decisions

| ID | Decision | Why it matters | Status |
|---|---|---|---|
| D-001 | Final backend language/runtime | Affects hosting, developer workflow, background jobs | UNRESOLVED |
| D-002 | Final free-first provider combination | Affects deployment and provider coupling | UNRESOLVED |
| D-003 | Tenant schema and RLS design | Core security and data model | UNRESOLVED |
| D-004 | Exact organization relationship types | Ownership and reporting model | UNRESOLVED |
| D-005 | Member sharing and transfers | Identity and cross-branch operations | UNRESOLVED |
| D-006 | Full role/permission matrix | Security and operations | UNRESOLVED |
| D-007 | Parent reporting fields and consent controls | Cross-tenant privacy | UNRESOLVED |

## Subscription and commercial decisions

| ID | Decision | Status |
|---|---|---|
| D-008 | Final plan names | APPROVED DIRECTION (M8, 2026-12-22): **Solo Gym**, **Multi-Branch**, **Enterprise** (Chain & Franchise/Brand consolidated into Enterprise; Super Admin can add/edit/archive any custom plan). |
| D-009 | Monthly/annual PHP prices | PROVISIONAL (configured in DB, editable via Super Admin): Solo ₱1,290/mo · ₱12,900/yr; Multi-Branch ₱2,490/mo · ₱24,900/yr; Enterprise ₱7,990/mo · ₱79,900/yr (10-mo annual model). Awaiting final commercial approval. |
| D-010 | Branch allowance per plan | PROVISIONAL (configurable in Super Admin): Solo Gym 1/1; Multi-Branch & Enterprise 1 included, expandable. |
| D-011 | Additional branch pricing | PROVISIONAL (configurable in Super Admin): Multi-Branch ₱495/mo (₱4,950/yr); Enterprise ₱590/mo (₱5,900/yr). Awaiting final approval. |
| D-012 | Storage GB per plan | UNRESOLVED |
| D-013 | Storage overage/add-on policy | UNRESOLVED |
| D-014 | Staff/member/resource limits | UNRESOLVED |
| D-015 | Trial tier and post-trial behavior | PROPOSED: 30-day higher-tier trial |
| D-016 | Payment gateway provider | UNRESOLVED |
| D-017 | Analytics entitlements | IMPLEMENTED (M8, configurable): `solo_value` (Solo Gym), `basic` (Multi-Branch), `advanced` (Enterprise); CSV export kept open on all plans. Final commercial packaging remains configurable. |

## Product and operations decisions

| ID | Decision | Status |
|---|---|---|
| D-018 | GymRank scoring formula | UNRESOLVED |
| D-019 | GymRank thresholds and tie-breakers | UNRESOLVED |
| D-020 | GymRank verification and participation policy | UNRESOLVED |
| D-021 | Membership freeze/hold and proration rules | UNRESOLVED (freeze defaults PROPOSED in [[../03 - Core Modules/Membership Freeze and Hold Rules]]; proration open) |
| D-022 | Refund and accounting scope | UNRESOLVED |
| D-023 | Branch transfer/sale workflow | UNRESOLVED |
| D-024 | Shared staff across organizations | UNRESOLVED |

## Privacy, retention, and infrastructure decisions

| ID | Decision | Status |
|---|---|---|
| D-025 | Data retention periods | UNRESOLVED |
| D-026 | Permanent deletion approval thresholds | UNRESOLVED |
| D-027 | Legal hold process | UNRESOLVED |
| D-028 | Backup frequency and retention | UNRESOLVED |
| D-029 | Production hosting budget | UNRESOLVED |
| D-030 | Migration thresholds from free hosting | UNRESOLVED |
| D-031 | Future production region | PROPOSED: AWS Singapore |
| D-032 | Enterprise dedicated infrastructure policy | UNRESOLVED |

## Added 2026-12-21

| ID | Decision | Status |
|---|---|---|
| D-034 | MVP scope and phasing ([[../01 - Product Strategy/MVP Scope and Phasing]]) | RECOMMENDED, awaiting owner approval |
| D-035 | First notification channel | APPROVED: **SMS** (2026-12-21). Provider, cost model, templates, language remain UNRESOLVED |
| D-036 | Offline attendance approach ([[../03 - Core Modules/Offline Attendance and Sync]]) | RECOMMENDED: Option A (provisional, validate on sync) |
| D-037 | Compliance review items before pilot ([[../08 - Security & Privacy/Philippine Compliance Checklist]]) | UNRESOLVED, needs professional review |

| D-038 | Frontend stack ([[../11 - UI & UX Design/Frontend Implementation Handoff]]) | RECOMMENDED, awaiting owner approval |
| D-039 | Launch languages (English and Filipino proposed) | PROPOSED |
| D-040 | Visual identity: logo, final colors, font ([[../11 - UI & UX Design/Design System Spec]]) | PROPOSED working palette; logo after trademark checks |
| D-041 | Device targets (mid-range Android phone and tablet first) | PROPOSED |

Recommendations for D-001, D-003, D-006, D-009, D-016, D-021, D-028, D-030 and D-036 are in [[Recommended Decisions Batch 1]]. Their status here stays UNRESOLVED until the owner approves.

| D-043 to D-047 | PHP price table, add-ons, soft limits (never block members), no gateway fee, annual and trial ([[../05 - Monetization/Subscription Pricing Proposal PHP]]) | PROPOSED / RECOMMENDED, awaiting owner approval |
| D-042 | Best-fit quote rule and subscription lifecycle behavior ([[../05 - Monetization/Subscription Plan and Scope]]) | RECOMMENDED, awaiting owner approval |

## Approval log template

For every decision, record:

- Decision ID:
- Date:
- Topic:
- Options considered:
- Recommendation:
- Product owner decision:
- Reason:
- Impact on schema/security/cost/UX:
- Related notes:
- Status: UNRESOLVED / APPROVED / REJECTED / SUPERSEDED

## Approval rule

A recommendation is not approved merely because an AI agent proposed it. The product owner must explicitly approve decisions that materially affect ownership, privacy, financial rules, billing, data deletion, or paid infrastructure.
