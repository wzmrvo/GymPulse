# GYMPULSE

Multi-tenant gym management for independent gyms and multi-branch operators. Owners and staff run members, memberships, QR check-in, payments, and day-to-day branch operations from one workspace. A platform super admin console sits beside the gym workspace.

**Status:** early product (`0.1.0`). Local development is the supported path. Trademark, domain, and company-name clearance for the GYMPULSE name are still unverified.

## What it does

- Register a gym, set the organization profile, and manage branches
- Invite staff with role-based access: owner, branch manager, and staff
- Keep a member directory with a stable gym ID, photo, and QR gym ID
- Sell and track membership plans, including freeze and hold
- Check members in and out, including a public branch kiosk and an offline scan queue
- Record cash, GCash, and bank-transfer payments, refunds, and expenses
- Send membership reminders through a mock SMS provider in development
- Show an owner dashboard, GymRank, audit logs, and in-app help
- Operate the platform from a separate super admin console

Gym-to-member payments are separate from any future GYMPULSE subscription billing. Generated payment records are acknowledgements, not official receipts.

## Stack

| Piece | Choice |
| --- | --- |
| Monorepo | pnpm workspaces |
| Web | React 18, Vite, React Router |
| API | Hono on Node, with a Cloudflare Workers entry |
| Shared contracts | TypeScript + Zod (`packages/shared`) |
| Database | PostgreSQL 16 with row-level security |
| Local extras | Docker Compose (Postgres, MinIO, API) |
| Storage / SMS | Local filesystem and a mock SMS driver in development |

Tenant isolation is enforced in the API and in Postgres (`FORCE ROW LEVEL SECURITY` on the non-superuser `gympulse_app` role).

## Repository layout

```text
apps/web        Vite React app
apps/api        Hono API, migrations, tests, ops scripts
packages/shared Zod schemas, roles, and shared types
docs/           Product and architecture planning notes
```

## Requirements

- Node.js 20 or newer
- pnpm 12 (`packageManager` is `pnpm@12.29.0`)
- PostgreSQL 16 (local install or Docker)
- Docker, only if you use `docker-compose.yml`

## Local setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy the environment template and fill in your database URLs:

   ```bash
   cp .env.example .env
   ```

   On Windows PowerShell: `Copy-Item .env.example .env`

3. Start Postgres if you are not using a hosted database:

   ```bash
   docker compose up -d postgres
   ```

4. Apply migrations and create the runtime database role:

   ```bash
   pnpm db:migrate
   pnpm db:bootstrap-role
   ```

   Put the printed `DATABASE_APP_URL` into `.env`. The API uses that role so row-level security stays on.

5. Build shared types, then start the API and web app in two terminals:

   ```bash
   pnpm --filter @gympulse/shared build
   pnpm dev:api
   pnpm dev:web
   ```

6. Open [http://localhost:5173](http://localhost:5173). The web dev server proxies `/api` to the API on port `8787`.

Create a platform operator with:

```bash
pnpm admin:seed -- --email you@example.com --password "change-me-now" --name "Platform Admin"
```

The password must be at least 10 characters and include a letter and a number. Gym owners register from `/register`.

Health check: `GET http://localhost:8787/api/v1/health`

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev:api` | API with reload on port `8787` |
| `pnpm dev:web` | Vite app on port `5173` |
| `pnpm build` | Build shared, API, and web |
| `pnpm typecheck` | Typecheck all packages |
| `pnpm test` | Unit tests and row-level security tests |
| `pnpm db:migrate` | Apply SQL migrations |
| `pnpm db:bootstrap-role` | Create the `gympulse_app` runtime role |
| `pnpm admin:seed` | Create or update a super admin |
| `pnpm ops:backup` | Encrypted database backup |
| `pnpm ops:verify-restore` | Restore drill against a backup |

## Security notes

- Do not commit `.env`, `.env.local`, `backups/`, or `.local-storage/`.
- `DATABASE_URL` is the admin connection used by migrations. `DATABASE_APP_URL` is what the API should run as.
- QR tokens are random secrets. The database stores a hash, not the raw token.
- Development SMS does not send real messages.

## Planning docs

Product rules, data model, API inventory, and the security notes live in [`docs/gympulse-planning`](docs/gympulse-planning). Those notes were written before the application code and some status lines there still say planning-only. The code in `apps/` and `packages/` is the current implementation.

## License

No license has been chosen yet. All rights reserved until one is added.
