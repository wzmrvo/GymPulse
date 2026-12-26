# Deferred Spec: Business Assistant (Typed Query Service — No LLM)

**Status:** Deferred (documentation only; **do not build** in v5).
**Design constraint:** Zero LLM calls, zero paid AI APIs, deterministic permission-checked typed query service only.

## 1. Purpose
Let Gym Owners and Branch Managers ask common operational questions through a structured picker or typed intent matcher backed directly by existing PostgreSQL reporting queries.

## 2. Allowed Typed Queries (Read-Only, Org & Branch Scoped)
| Intent Key | Parameters | Underlying Source | Required Entitlement |
| --- | --- | --- | --- |
| `active_members_count` | `branchId?` | `evaluateActiveMember` | Core (all plans) |
| `expiring_soon_list` | `days` (`7`/`14`/`30`), `branchId?` | `member_memberships` | Core (all plans) |
| `outstanding_installments` | `overdueOnly?`, `branchId?` | `installment_items` | Core (all plans) |
| `revenue_summary` | `period` (clamped by plan report window) | `calculateFinanceSummary` | Plan `revenue_report` |
| `branch_comparison` | `period` | `analytics` module | `multi_branch_dashboard` |

## 3. Security & Privacy Rules
- Every query runs strictly inside `withTenantTx({ orgId, userId })` with `assertBranchScope`.
- Never return raw phone numbers, passwords, tokens, or another organization's rows.
- Return structured JSON + exact date range + source query label (e.g., `"Based on confirmed payments, Asia/Manila"`).

## 4. Other Deferred Items (Documented Only)
- Automatic recurring card/e-wallet auto-debit (depends on provider approval + merchant agreement).
- Payroll, HR, and employee shift scheduling.
- Retail POS & supplement inventory management.
- RFID / turnstile hardware integrations beyond the existing `/api/v1/access/decide` interface.
