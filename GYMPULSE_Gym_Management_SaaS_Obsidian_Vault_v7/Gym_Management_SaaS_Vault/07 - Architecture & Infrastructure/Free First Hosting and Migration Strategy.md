---
title: Free First Hosting and Migration Strategy
type: infrastructure
status: confirmed-strategy
---

# Free-First Hosting and Migration Strategy

## Confirmed strategic direction

The user wants free hosting and infrastructure for now, with no paid services or payment at this stage.

The product must be built so it can gradually transition to its real long-term infrastructure without requiring a full rewrite.

> **Build for the future. Spend for the present.**

## Initial candidate stack

| Layer | Candidate |
|---|---|
| Frontend | Cloudflare Pages |
| Backend | Cloudflare Workers |
| Database | Neon PostgreSQL |
| File storage | Cloudflare R2 |
| Source control | GitHub |
| Local development | Local machine and VS Code |
| Deployment | GitHub-connected deployment |

These are candidates, not a final provider commitment. Verify current free-tier limits, commercial-use terms, region support, and billing behavior before adoption.

Do not enable paid upgrades, usage billing, or automatic billing without explicit approval.

## Important Vercel clarification

Vercel was initially considered for frontend hosting. However, its Hobby plan is restricted to personal/non-commercial use. Since this is intended to become a commercial SaaS, do not assume Hobby is appropriate for business deployment. Verify current terms before use.

Vercel may be reconsidered under a suitable paid or otherwise permitted plan later, but it is not required for the free-first architecture.

## Backend compatibility

Cloudflare Workers is designed around JavaScript/TypeScript and is not a direct drop-in host for a conventional FastAPI server.

Evaluate:
- TypeScript backend on Workers.
- FastAPI on a suitable free provider.
- Other portable hosting approaches.

Free Python hosts may sleep, have resource restrictions, or be unsuitable for production. Verify current terms and limitations.

## Database options

Neon PostgreSQL is an initial candidate.

Supabase is an alternative that bundles PostgreSQL, authentication, APIs, and storage, but free-tier limits and pause behavior must be considered.

Keep core domain logic portable and avoid unnecessary dependence on provider-specific features.

## Long-term direction

Potential future stack:
- AWS ECS/Fargate for containerized backend workloads.
- AWS RDS PostgreSQL or another managed PostgreSQL provider.
- S3 or R2 for object storage.
- Dedicated background workers.
- Managed queues.
- Redis when justified.
- Monitoring and independent backups.

AWS Singapore (`ap-southeast-1`) is a proposed future region, not a final commitment.

## Migration principle

Migrate components individually when justified:
- Frontend hosting.
- Backend runtime.
- Database provider/size.
- Object storage.
- Background workers.
- Analytics processing.

Do not migrate everything at once unless there is a compelling reason.

## Free does not mean production-ready

See [[Backup Restore and Hosting Exit Plan]] for the stage gates, restore test, and exit triggers.

Before storing real gym financial and member data, verify:
- Security.
- Backup and restore.
- Availability.
- Data retention.
- Access control.
- Monitoring.
- Commercial terms.
- Privacy requirements.

Free tiers may change and may not provide production service guarantees.
