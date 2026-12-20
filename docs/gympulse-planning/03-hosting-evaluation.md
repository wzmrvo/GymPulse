# GYMPULSE — Hosting, Backend & Provider Evaluation

**Verification Date:** `2026-12-21` (all provider facts below are `VERIFIED` from official documentation retrieved in this run unless explicitly marked `UNVERIFIED`).
**Zero-Spend Mandate (`A3`):** Do not enable paid upgrades, billing, or auto-renewing plans without explicit owner approval.

## 1. Infrastructure & Free-Tier Provider Comparison

| Provider | Free-Tier Limits | Commercial Use Allowed? | Data Location / Residency | Pause / Sleep Behavior | Backups & PITR (Free) | Billing / Card Caveat | Verdict | Source (`2026-12-21`) |
|---|---|---|---|---|---|---|---|---|
| **Cloudflare Pages** (Frontend PWA) | $0/mo; unlimited static requests & bandwidth; 500 builds/mo; 1 concurrent build; 20-min build timeout; 20,000 files/site; 25 MiB/file; 100 custom domains/project; 100 projects; 30-day deploy retention (last 100 + prod kept). Dynamic Functions share Workers quota. | **Yes** (Self-Serve Subscription Agreement & AUP) | Global edge CDN | None for static assets | N/A (Git-backed deploys) | No card required for Free static Pages; no auto-billing | **Recommended (S0/S1)** | [Pages Limits](https://developers.cloudflare.com/pages/platform/limits/), [Pages Functions Pricing](https://developers.cloudflare.com/pages/functions/pricing/) |
| **Cloudflare Workers** (API Runtime) | $0/mo; 100,000 req/day (account-wide, reset 00:00 UTC); 10 ms CPU/req; 128 MB RAM; 50 subrequests/req; 64 MiB bundle; 3 Cron Triggers/Worker (no built-in retries/alerts); limited Hyperdrive; Queues: 10,000 ops/day (64 KB units, 24h retention). Paid: $5/mo (10M req/mo, 30s default CPU, +$0.30/M extra). | **Yes** | Global edge (not strictly pinned to PH/SG — review for PH DPA `P8`) | No cold-start sleep | N/A (stateless) | Free tier errors on limit (no surprise charge); Paid supports Spend Management caps (account-wide, async metering, HTTP 1103) | **Recommended (S0/S1) w/ Docker adapter** | [Workers Pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) |
| **Cloudflare R2** (Object Storage) | Always Free monthly: 10 GB-mo Standard, 1M Class A ops (writes/lists), 10M Class B ops (reads), $0 egress. Paid overage: $0.0185/GB-mo Standard ($0.015 grandfathered pre-2027-01-01 until 2027-03-15), $4.50/M Class A, $0.36/M Class B. | **Yes** | Location Hints (best-effort APAC); strict Jurisdictions limited to `eu`, `us`, `FedRAMP` (**no SG/PH strict jurisdiction**; immutable once set) | None | Versioning supported (count toward storage); no automatic off-provider backup | **Requires credit card on file**; usage above free tier is billed pay-as-you-go with no hard free cutoff | **Defer to S1/card approval (`D-042`)**; use local MinIO in S0 | [R2 Pricing](https://developers.cloudflare.com/r2/pricing/), [R2 Limits](https://developers.cloudflare.com/r2/platform/limits/), [R2 Data Location](https://developers.cloudflare.com/r2/buckets/data-location/) |
| **Neon PostgreSQL** (Primary DB Candidate) | $0/mo; 100 projects; 10 branches/project; 100 CU-hrs/project/mo (0.25–2 CU autoscaling); 1 GB storage/project (20 GB account); 5 GB egress/project/mo; 1-day monitoring. Paid Launch: $0.106/CU-hr, $0.35/GB-mo. Scale: $0.222/CU-hr, $0.35/GB-mo. | **Yes** | Supports AWS Singapore **`aws-ap-southeast-1`** (locked at project creation) | **Auto-suspends after 5 min inactivity** (cannot disable on Free); ~300–500 ms wake; inactive 90+ days subject to cleanup | **6-hour** Instant Restore/PITR history (capped at 1 GB change history) | No credit card required for Free | **Recommended (S0/S1)** + nightly off-provider backup | [Neon Plans](https://neon.com/docs/introduction/plans), [Neon Regions](https://neon.com/docs/introduction/regions) |
| **Supabase PostgreSQL** (Alternative DB) | $0/mo; 2 active projects; 500 MB DB/project; 5 GB egress/mo; 1 GB file storage (50 MB max); 50k MAU; 500k Edge Function invocations/mo. Pro: $25/mo (7-day daily backups). | **Yes** | Supports AWS Singapore **`ap-southeast-1`** | **Auto-pauses after 7 consecutive days** of low/no activity (manual dashboard resume up to 1 yr) | **ZERO** automated backups & **ZERO** PITR on Free; PITR add-on starts ~$100/mo on Pro | No credit card required for Free | **Fallback / Not Primary** (pause & 0-backup risk) | [Supabase Backups](https://supabase.com/docs/guides/platform/backups), [Going Into Prod](https://supabase.com/docs/guides/platform/going-into-prod) |
| **Vercel Hobby** (Excluded Check) | $0/mo; 100 GB Fast Data Transfer, 1M function invocations (capped; pauses on limit). Pro: $20/mo. | **NO — Prohibited** (personal/non-commercial only; violating deployments may be disabled without notice; content may train AI/ML models) | Global edge | N/A | N/A | N/A (commercial requires Pro) | **DISQUALIFIED for Free SaaS** | [Vercel Terms](https://vercel.com/legal/terms), [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) |

*Note on Neon exact billing-overage enforcement & Cloudflare R2 Spend Management availability for R2 specifically: `UNVERIFIED` — re-verify in provider dashboard prior to S1 gate (`10`).*

## 2. Backend Option Comparison (Section 9)

| Criterion | **TypeScript + Hono** (Workers + Node/Bun Docker) — `ASM-01` | **Node.js + NestJS** (Docker) | **Python + FastAPI** (Docker) | **Go + Chi** (Docker) |
|---|---|---|---|---|
| **Developer Experience** | Excellent; single language across frontend/backend, shared Zod types | High structure, verbose DI boilerplate; steep for small MVP | Excellent for APIs & future analytics/ML; Python typing separate from TS UI | Clean, explicit; steeper onboarding if team is JS/TS-first |
| **Free-Tier Viability** | Very high (runs natively on Cloudflare Workers Free + any Docker host) | Poor for serverless free tiers (needs container host; free hosts sleep/restrict) | Poor (not native on Workers; free Python container hosts often sleep — `UNVERIFIED` current terms) | Same as NestJS (container host needed; low RAM footprint) |
| **DB Connectivity** | Good via Neon serverless HTTP/WS driver or Hyperdrive (Workers) & `pg` (Node) | Excellent native `pg` connection pooling | Excellent (`asyncpg` / SQLAlchemy) | Excellent (`pgx` pool) |
| **Background Jobs** | Workers Cron/Queues (S1) → BullMQ/SQS in Docker worker (S2) | Excellent (BullMQ/Temporal/SQS) | Excellent (Celery/ARQ/Dramatiq) | Excellent (Asynq/River/goroutines) |
| **Authentication** | Web Crypto JWT/session cookies + `oslo`/Lucia patterns or `argon2`/PBKDF2 (note Workers CPU limit for Argon2!) | Full ecosystem (Argon2id native, Passport) | Full ecosystem (Argon2id native) | Full ecosystem (bcrypt/argon2 native) |
| **Security Posture** | Strong if parameterized SQL + Zod + RLS + careful Worker CPU crypto tuning | Strong, mature guard/interceptor pipeline | Strong with Pydantic + SQLAlchemy | Strong, minimal dependency surface |
| **Performance** | Very low latency edge routing; **10 ms CPU cap on Workers Free** constrains heavy PDF/crypto | High sustained throughput on containers | Good; CPU-bound tasks need workers | Best sustained throughput & lowest RAM |
| **Portability** | **High** (Web-Standard `Request`/`Response` runs on Workers, Node, Bun, Deno, ECS/Fargate) | High (standard Docker container) | High (standard Docker container) | Very high (single static binary) |
| **Maintenance** | Low (small dependency tree, shared types w/ PWA) | Medium (heavy framework upgrades) | Medium (2 languages in monorepo) | Low–Medium (2 languages in monorepo) |

**Selection Rationale (`ASM-01`, `PROPOSED`):** TypeScript + Hono is NOT chosen merely for its free tier — it delivers single-language velocity with the PWA, tiny bundle size, strong Zod validation, and zero-rewrite portability from Cloudflare Workers (`S0/S1`) to Dockerized Node/Bun on AWS ECS/Fargate (`S2`). **Critical CPU Caveat:** Because Workers Free caps CPU at 10 ms (`VERIFIED`), password hashing (PBKDF2/scrypt parameters) must be benchmarked on Workers before M1 auth is finalized — or offload/upgrade to Workers Paid ($5/mo) before S1 if hashing hits CPU limits.

## 3. Neutral PH Payment Gateway Comparison (Post-MVP — No Purchase Recommendation)

*MVP gym-to-member payments are recorded manually (cash, GCash, bank transfer). Online gateways apply post-MVP (`D-016`). Fees below exclude 12% VAT on the processing fee itself.*

| Provider | Supported Methods (PH) | Published Baseline Fees (`2026-12-21`) | Developer / Platform Fit | Source |
|---|---|---|---|---|
| **PayMongo** | Visa, Mastercard, JCB; GCash, Maya, GrabPay, ShopeePay; QR Ph; online banking (BDO, BPI, UnionBank, Metrobank, Landbank); BillEase | No setup/monthly fee (standard); GCash ~2.23%, Maya ~1.79%, Local Card ~3.125% + ₱13.39, Intl Card ~4.02% + ₱13.39, QR Ph ~1.34%–2.23%, Online Banking ~0.71% or ₱13.39 | Clean REST API, webhooks, Payment Links & Checkout Pages; suited for SME direct collection | [PayMongo Docs](https://docs.paymongo.com), [Pricing](https://www.paymongo.com/pricing) |
| **Xendit PH** | Cards; GCash, Maya; QR Ph; direct debit/online banking; OTC / Dragonpay channels; InstaPay/PESONet payouts | Percentage + fixed fee model varying by method/contract; admin/payout/dispute fees apply (exact SME rate table varies — verify quote) | Strong regional API, recurring direct debit, XenPlatform (split/marketplace), mass payouts | [Xendit Docs](https://docs.xendit.co), [Xendit PH](https://www.xendit.co/en-ph/) |

## 4. Neutral PH SMS Provider Comparison (No Purchase Recommendation)

*`A2` approves SMS as first channel; `ASM-14` keeps S0/M3 on `MockSmsProvider` until owner approves budget/provider (`D-035`).*

| Provider | Type & Routing | Published Baseline Cost (`2026-12-21`) | Sender ID & PH Regulatory Rules | Source |
|---|---|---|---|---|
| **Semaphore** | Local PH SMS gateway | ~₱0.50 / SMS prepaid credit (`~$0.009 USD`) | First Sender ID typically free (extra ~200 credits/mo or 2,000/yr); ~5 business days approval; business association & sample templates required | [Semaphore Docs](https://semaphore.co/docs), [Semaphore](https://semaphore.co) |
| **Twilio** | Global CPaaS | ~$0.241 USD / SMS segment to PH | Mandatory Alphanumeric Sender ID (max 11 chars): SEC/DTI, Business/Mayor's Permit, signed SMS Masking Authorization Letter | [Twilio PH SMS Regulatory](https://www.twilio.com/docs/sms/regulatory/philippines) |
| **Vonage** | Global CPaaS | Volume-tiered usage pricing (exact PH rate: `UNVERIFIED`, request quote) | Mandatory pre-registration via Global Sender ID Portal; Globe blocks A2P long codes; Smart drops public URL shorteners (`bit.ly`) | [Vonage APAC Guide](https://developer.vonage.com) |

**Universal PH Telco Constraints (`VERIFIED`):** Max 11-character Alphanumeric Sender ID; mandatory pre-registration across Globe, Smart, and Dito; generic/telco-mimicking names (`TEST`, `SMS`, `INFO`, `SMART`, `GLOBE`) blocked; avoid public URL shorteners.

## 5. Real-World Gym Ownership Reference Models (`2026-12-21`)

Public FDD summaries and SEC filings demonstrate why GYMPULSE separates `brands`, `organizations` (tenants), `branches`, and `organization_relationships` rather than assuming one owner per brand:

| Brand | Parent Company | Franchised vs Corporate Mix | Typical Royalty Structure | Architectural Lesson for GYMPULSE |
|---|---|---|---|---|
| **Anytime Fitness** | Self Esteem Brands, LLC | ~98% franchised across 2,300+ units | Flat monthly fee model (~$699–$842/mo FDD) | Brand != tenant owner; nearly every location/group is an independent tenant |
| **Gold's Gym** | RSG Group USA Inc. | Hybrid (~70% franchised / ~30% corporate) | ~5% royalty + ~5% ad fund | Same brand mixes multi-branch corporate tenant + independent franchise tenants |
| **Planet Fitness** | Planet Fitness, Inc. (NYSE: PLNT) | ~90% franchised / ~10% corporate (2,700+ units) | ~7% royalty + ad fund | Large multi-unit franchisees run many branches under one org tenant |

*Note: Figures are reference summaries from published FDD/SEC sources and shift annually; they are NOT market-size or pricing inputs for GYMPULSE.*

## 6. Recommended Free-First Stack & Gradual Migration Path (`ASM-09`)

| Layer | S0 Development (₱0, No Card) | S1 Pilot (1–3 Consenting Gyms) | S2 Production (Paid, Budget Approved) | Migration Trigger |
|---|---|---|---|---|
| **Frontend PWA** | Local Vite dev + Cloudflare Pages Free | Cloudflare Pages Free | Cloudflare Pages (or Pro if needed) | Team/build limits or SLA |
| **API Backend** | Local Hono (Node/Docker) + optional Workers Free | Cloudflare Workers Free (or $5/mo Paid if CPU cap hit) | **AWS ECS/Fargate** (`ap-southeast-1`) running Hono Docker image | CPU cap, latency, or enterprise VPC needs |
| **Primary DB** | Local Postgres 16 (Docker) + Neon Free (`aws-ap-southeast-1`) | Neon Free + nightly off-provider `pg_dump` | **Neon Launch/Scale** or **AWS RDS PostgreSQL** (`ap-southeast-1`) | 1 GB DB cap, 100 CU-hr cap, cold-start pain, or 7–30d PITR needed |
| **Object Storage** | **Local MinIO** (`StorageProvider`) | Cloudflare R2 (ONLY after owner approves card-on-file, `D-042`) | AWS S3 or R2 (`ap-southeast-1` / approved residency) | S1 gate / >10 GB or strict SG residency |
| **SMS** | `MockSmsProvider` | Approved PH provider (e.g., Semaphore) or gym-owned account | Dedicated PH SMS adapter + queue + budget cap | Pilot approval (`D-035`) |
| **Backups** | Script smoke test | Nightly encrypted off-provider `pg_dump` + monthly restore test | Automated PITR + nightly cross-account encrypted snapshot | Mandatory before S1 (`10`) |

**Component-by-Component Migration Order (No Rewrite):** (1) Database first (standard `pg_dump`/`pg_restore` or logical replication into RDS/paid Neon), (2) Background worker & queue (move Cron/Queue consumer to dedicated container), (3) API runtime (swap Workers entry point for Docker Node/Bun entry point behind Cloudflare DNS), (4) Object storage (swap `StorageProvider` env vars after bucket sync).
