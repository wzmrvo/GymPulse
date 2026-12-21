---
title: Technology Architecture
type: architecture
status: recommended
---

# Technology Architecture

## Architectural direction

Start with a modular monolith rather than microservices.

Keep clear modules:
- Organizations.
- Branches.
- Members.
- Attendance.
- Memberships.
- Finance.
- Analytics.
- GymRank.
- Subscriptions.
- Administration.

This keeps early development manageable while preserving future service boundaries.

## Data architecture

Recommended primary database: PostgreSQL.

Use:
- Organization ownership keys.
- Branch attribution.
- Referential integrity.
- Database migrations.
- Indexes.
- Transactional operations for sensitive workflows.
- Tenant-aware authorization.
- RLS where appropriate.

## Application boundaries

Separate:
- Frontend presentation.
- Backend business logic.
- Database access.
- Object/file storage.
- Background processing.
- Analytics/reporting.

Frontend must not be the authority for security-sensitive business rules.

## Backend technology evaluation

Candidate approaches:

### TypeScript backend
Potential fit with Cloudflare Workers and a shared TypeScript ecosystem.

### Python / FastAPI
Good API development experience and useful for analytics/processing, but free hosting options and deployment constraints must be evaluated.

### Node.js / NestJS
Structured TypeScript backend suitable for modular application design, but runtime/hosting choice must be assessed.

Do not choose a technology solely because its free tier exists. Evaluate portability, developer familiarity, database connectivity, background jobs, security, and maintenance.

## Portability

- Standard PostgreSQL.
- Environment-based configuration.
- Documented database migrations.
- Docker where applicable.
- Provider-independent domain logic.
- Avoid unnecessary proprietary database features.
- Keep object storage access behind an application storage abstraction where practical.

## Data processing

Use background jobs for work that should not block user-facing requests, such as:
- Notifications.
- PDF generation.
- Large exports.
- Analytics aggregation.
- Scheduled reminders.
- Subscription lifecycle processing.

The exact queue and worker design depends on the selected hosting environment.
