---
title: Scalability Roadmap
type: architecture
---

# Scalability Roadmap

## Stage 1: Development and validation

- Free-first hosting candidates.
- One modular backend.
- Managed PostgreSQL.
- Object storage.
- Git-based deployments.
- Basic monitoring.
- Independent backups and restore tests.

## Stage 2: Early customers

- Upgrade only components that reach limits or require stronger reliability.
- Separate background workers.
- Improve backups and recovery.
- Add monitoring and alerting.
- Introduce connection pooling.
- Add caching only where justified.
- Optimize analytics aggregation.

## Stage 3: Growing customer base

- Multiple backend instances.
- Autoscaling where supported.
- Queue-based background jobs.
- Read replicas when useful.
- Database partitioning when justified.
- Dedicated analytics processing.
- More advanced disaster recovery.

## Stage 4: Enterprise

- Multi-region disaster recovery.
- Advanced observability.
- Dedicated infrastructure where contractually or technically justified.
- Enterprise integrations.
- Stronger service reliability commitments.
- Capacity planning and formal incident response.

## Scaling principles

- Scale based on real workload and customer needs.
- Avoid premature microservices.
- Measure before optimizing.
- Keep data portable.
- Preserve tenant isolation through every scaling change.
- Do not pay for enterprise infrastructure before the business needs it.
