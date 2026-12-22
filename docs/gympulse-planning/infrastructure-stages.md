# GYMPULSE Infrastructure Stages & Scaling Triggers (v4)

> Principle: **Build for the future. Spend for the present.**

## Stage 1 — Current Launch / Pilot (Neon Free + Free-Tier Hosting)

- **Database:** Neon Postgres Free (`AWS Singapore`, project `spring-band-15549061`), 38 FORCE-RLS tables, pooled + direct URLs.
- **Storage:** Local filesystem adapter (`.local-storage`) in dev; swap to S3-compatible / R2 / Neon Object Storage before multi-instance production.
- **SMS / Billing:** `ConsoleSmsProvider` & `ManualBillingProvider` (zero real external charges).
- **Important Free-Tier Warning:** Neon Free projects **suspend compute** once monthly CU-hours or storage quotas are exhausted (`SQLSTATE 53000` / HTTP `402`). Do **NOT** sell hard uptime SLAs on Free tier.

## Stage 2 — Launch Paid (Trigger: First 5–10 Paying Gyms or >60% Quota)

Upgrade triggers:
- Neon CU-hours > 60% of free monthly cap OR DB size > 350 MB.
- Real customer SMS reminders enabled (connect Semaphore / Twilio / Vonage adapter).
- Real object storage enabled for member photos & logos (Cloudflare R2 / S3 / Neon Object Storage).
- Automated daily backup verification + restore drill tested on a Neon branch.

Target stack: Neon Launch (autoscaling + PITR), Cloudflare Workers/Pages or modest container host, R2 object storage, transactional email & SMS provider.

## Stage 3 — Scale (Trigger: 50+ Active Gyms or Cost-to-Serve Alert ≥ 40%)

- Use P1 **Cost-to-Serve** view (`/admin/analytics` → Cost-to-Serve tab, `GET /api/v1/admin/cost-to-serve`) to monitor per-org SMS + storage margin.
- Introduce dedicated background worker queue (replacing `InProcessJobRunner`) for SMS bursts, monthly usage rollups (`org_usage_monthly_rollup`), and scheduled report emails.
- Add read replica for heavy GYMPULSE Insights / GymRank aggregate queries.
- Establish contractual SLA terms only once redundant compute, automated backups, and alerting are verified (`NEEDS_OWNER_DECISION`).
