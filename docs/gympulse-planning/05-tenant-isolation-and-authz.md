# GYMPULSE — Tenant Isolation & Authorization Design

**Core Rule (`R2`, `R8`, `R9`, `ASM-02`):** A bug in any single layer must NOT expose another tenant's data. GYMPULSE uses **four independent enforcement layers** (defense in depth).

## 1. Four-Layer Defense-in-Depth Architecture

```mermaid
flowchart LR
    Req["Incoming HTTP Request"] --> L1["Layer 1: AuthN Session<br/>Verified user_id + org_id"]
    L1 --> L2["Layer 2: Backend RBAC & Scope<br/>Ignore/Reject client org_id;<br/>Check role, capability & branch_id"]
    L2 --> L3["Layer 3: PostgreSQL FORCE RLS<br/>SET LOCAL app.current_organization_id<br/>Non-superuser role gympulse_app"]
    L3 --> L4["Layer 4: Composite Foreign Keys<br/>(organization_id, entity_id)<br/>Blocks cross-tenant links"]
```

1. **Layer 1 — Session Binding:** On login, the server resolves the user's active `organization_memberships` record and stores the verified `organization_id` in the server-side `sessions` table. Requests carry an opaque HttpOnly session token (never a client-editable `organization_id` header).
2. **Layer 2 — Backend AuthZ Middleware:** Extracts `ctx.orgId`, `ctx.role`, `ctx.capabilities`, and `ctx.allowedBranchIds` from the verified session + DB lookup. Any `organization_id` in a request body/query is **ignored or rejected with `403 TENANT_CONTEXT_MISMATCH`**. Requests targeting a `branch_id` outside `ctx.allowedBranchIds` (for `branch_manager` or `staff`) return `403 BRANCH_ACCESS_DENIED`.
3. **Layer 3 — PostgreSQL `FORCE ROW LEVEL SECURITY`:** Every query executes inside `withTenantTx(ctx, fn)`, which runs `SET LOCAL app.current_organization_id = $1` (transaction-scoped so pooled connections NEVER leak context across requests). The runtime DB role `gympulse_app` is non-superuser and has `NOBYPASSRLS`. Even if a developer forgets a `WHERE organization_id = ...` clause, PostgreSQL returns zero cross-tenant rows.
4. **Layer 4 — Composite Foreign Keys:** Every child table references its parent via `(organization_id, parent_id)` (e.g., `member_payments(organization_id, branch_id) -> branches(organization_id, id)`). A bug attempting to attach Org B's `branch_id` to Org A's payment fails immediately at the database constraint layer.

## 2. RLS Policy Examples

**Standard Tenant Table (`members`, `attendance_sessions`, `member_payments`, etc.):**
- `USING (organization_id = app_current_org_id() OR app_is_super_admin())`
- `WITH CHECK (organization_id = app_current_org_id() OR app_is_super_admin())`
- Missing/unset `app.current_organization_id` evaluates `app_current_org_id()` to `NULL`, and `uuid = NULL` is `FALSE` → **fail-closed (0 rows returned)**.

**Audit Log (`audit_logs`):**
- Regular tenants see only their own rows where `is_platform_event = false`.
- `gympulse_app` has `SELECT, INSERT` only (`UPDATE` and `DELETE` revoked).

**Super Admin Break-Glass Inspection (`R34`):**
- Normal Super Admin endpoints (`plans`, `org directory metadata`) NEVER bypass tenant RLS to dump member PII.
- Viewing a specific tenant's private records requires calling a dedicated audited break-glass flow:
  1. Super Admin submits `target_organization_id` + mandatory `justification` (ticket/incident ID, min 15 chars).
  2. Server writes an immutable `audit_logs` row (`is_platform_event = true`, `action = 'super_admin.tenant_inspect'`, `reason = justification`).
  3. Only inside that scoped request transaction does the server set `SET LOCAL app.is_super_admin = 'true'` with a short read-only TTL.

## 3. Tenant-Aware Background Jobs (`R27`, `R37`)

- Background jobs NEVER run under a global `BYPASSRLS` role for tenant work.
- Every queued job envelope includes: `job_id`, `job_name`, `organization_id`, `branch_id` (optional), `idempotency_key`, `enqueued_by`, and `enqueued_at`.
- Before executing business logic, the worker:
  1. Loads the organization record and verifies it is not permanently disabled.
  2. Opens a transaction with `SET LOCAL app.current_organization_id = job.organization_id`.
  3. Executes strictly scoped queries (e.g., reminder scheduling only sees that single organization's memberships).
- Scheduled fan-out jobs (e.g., nightly reminder scheduler) use a lightweight dispatcher query returning only active `organization_id` list, then enqueue one isolated per-org job per tenant.

## 4. Object Storage Key Scheme & Retrieval Security (`R9`, `R24`)

- **Key Format:** `tenants/{organization_id}/{scope}/{entity_type}/{entity_id}/{random_uuid}.{ext}`
  - Org-level asset (logo): `tenants/{org_id}/org/logo/{org_id}/{uuid}.png`
  - Branch asset (expense receipt): `tenants/{org_id}/branches/{branch_id}/expense_receipt/{expense_id}/{uuid}.jpg`
  - Member asset (photo / Digital ID): `tenants/{org_id}/branches/{home_branch_id}/member_photo/{member_id}/{uuid}.webp`
- **Access Rules:**
  - Private bucket only; **public bucket access and directory listing disabled**.
  - Filenames never contain member names, Gym IDs, or phone numbers.
  - Downloads go through authenticated `GET /api/v1/files/{file_id}` → verifies session `org_id` + branch scope + RLS lookup on `stored_files` → streams bytes or redirects to a short-lived signed URL (e.g., 60s TTL).
  - Direct upload URLs (if used later) are scoped server-side to an exact pre-allocated key, max byte size, and MIME allowlist.

## 5. Cross-Organization Parent / Franchise Reporting Model (Post-MVP — `R5`, `R6`, `R7`)

- Base tenant tables NEVER relax RLS for a parent or brand organization.
- Independent franchisee orgs explicitly grant sharing via `data_sharing_grants` (linked to an approved `organization_relationships` row), listing exact `allowed_categories` (e.g., `aggregate_attendance`, `revenue_summary`).
- Parent dashboards query a **separate reporting service / pre-aggregated summary view** scoped strictly to active, non-revoked grants.
- Member PII (names, phones, Gym IDs, individual attendance) and itemized transactions remain **excluded by default**.
- Revoking a grant takes effect immediately on the next query and writes an immutable `audit_logs` entry.

## 6. Cross-Tenant Attack Test Matrix (`T-SEC-*`)

| Test ID | Attack Scenario | Expected Defense | Expected Result |
|---|---|---|---|
| `T-SEC-01` | Org A staff calls `GET /members/{orgB_member_id}` (path IDOR) | Layer 2 + Layer 3 RLS | `404 NOT_FOUND` (zero leakage of existence) |
| `T-SEC-02` | Org A staff sends `POST /members` with `"organization_id": orgB_id` in body | Layer 2 strips/rejects body `org_id` | `403 TENANT_CONTEXT_MISMATCH` (or forced to Org A) — zero rows created in Org B |
| `T-SEC-03` | Org A Branch 1 Manager requests `GET /finance/summary?branch_id=orgA_branch2_id` | Layer 2 branch-scope check | `403 BRANCH_ACCESS_DENIED` |
| `T-SEC-04` | Org A user calls `POST /branches` / `branch_addition_requests` targeting Org B's name/ID | Layer 2 + Layer 3 + `R10` no name-search attach | `403`/`404` — cannot attach to Org B |
| `T-SEC-05` | Unauthenticated caller hits any member/Gym ID endpoint (`IH-000125`) | Layer 1 AuthN + no public lookup (`R13`) | `401 UNAUTHORIZED` / `404` |
| `T-SEC-06` | Org A staff scans Org B member's valid QR token | Layer 3 RLS on `member_qr_tokens` | `404 QR_INVALID` (never leaks Org B member name/status) |
| `T-SEC-07` | Org A staff sends offline sync batch containing Org B `branch_id` or `member_id` | Layer 2 + Layer 3 + composite FK | Item `rejected` with generic `INVALID_CONTEXT` — zero Org B rows touched |
| `T-SEC-08` | Org A user guesses Org B `stored_files.id` or `object_key` | Private bucket + RLS check on `/files/{id}` | `404 NOT_FOUND` |
| `T-SEC-09` | Parent/Brand Org queries franchisee's member list or unshared revenue | Separate reporting path + `data_sharing_grants` | `403 SHARING_NOT_GRANTED` |
| `T-SEC-10` | Background SMS job runs without `organization_id` set | Fail-closed RLS (`NULL` = `FALSE`) | 0 rows returned; job fails cleanly & alerts |
| `T-SEC-11` | Direct DB query as `gympulse_app` with unset `app.current_organization_id` (simulating SQL bug) | Layer 3 `FORCE RLS` fail-closed | 0 rows returned from every tenant table |
| `T-SEC-12` | Super Admin attempts tenant data inspection without `justification` | Break-glass validator (`R34`) | `400 JUSTIFICATION_REQUIRED`; valid call logs `audit_logs` |
