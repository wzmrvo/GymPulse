---
title: Backup Restore and Hosting Exit Plan
type: infrastructure
status: recommended
created: 2026-12-21
---

# Backup, Restore, and Hosting Exit Plan

> [!important] Status
> **RECOMMENDED.** Refines [[Free First Hosting and Migration Strategy]]. Dates, budgets and numeric targets are for the product owner to set (D-028 to D-030).

## Principle

Free tiers are fine for development and a small, consented pilot. **Free is not a production guarantee.** Define in advance what must be true before real data goes on free infrastructure and when to move off it.

## Stages

| Stage | Data allowed | Hosting | Requirements |
|---|---|---|---|
| S0 Development | Fake or seeded data only | Free tiers, local machine | No real members or payments |
| S1 Pilot | Real data for 1 to 3 consenting gyms | Free tiers acceptable **only if** the gate below passes | Pilot agreement, backups, restore test, no card data |
| S2 Production | Any paying customer | Paid, supported tier with backups and monitoring | Budget approved (D-029) |

## Gate before S1 (all must be true)

1. Free-tier terms re-checked today for **commercial use**, data location, pause or sleep behavior, and backup or point-in-time recovery limits. Record the date and source.
2. Automated backup runs and a copy is stored **outside the primary provider**.
3. A restore into a clean database has been performed and verified (see test below).
4. [[../08 - Security & Privacy/Philippine Compliance Checklist]] pilot minimum is met.
5. No raw card data is stored anywhere. See [[../03 - Core Modules/Payments and Finance]].
6. Owner has an exit trigger list (below) and a named person to act on it.

## Backup design (proposed)

- Nightly logical backup of PostgreSQL to a separate provider or account, encrypted.
- Object storage (IDs, documents) backup or versioning to a separate location.
- Keep backups for a period set by D-028 (placeholder: 30 daily copies).
- Backup access limited to the owner and one named operator; audit it.
- Targets, to be approved: **RPO** (maximum data loss) of 24 hours at pilot; **RTO** (time to restore) of a working day. Tighten at S2.
- Backups contain personal data and are subject to the same privacy rules, including retention and deletion handling. See [[../06 - Platform Administration/Storage Control and Permanent Deletion]].

## Restore test (run before pilot, then on a schedule)

1. Take the latest backup.
2. Restore into a clean, separate database.
3. Compare record counts for organizations, members, memberships, attendance, payments against the source.
4. Run the tenant-isolation test suite against the restored copy.
5. Record date, duration, result, and fixes.

Repeat monthly during the pilot and after any schema migration that changes backup format.

## Exit triggers (move to S2 or a stronger tier when any occurs)

- A first gym is paying or will pay for the service.
- Free-tier limits are approached (database size, requests, storage, compute time) or a provider changes its terms.
- Downtime or database pauses affect a gym's front desk.
- More than 3 gyms or a gym with multiple branches goes live.
- Backup or PITR guarantees are insufficient for the retention decision.
- Enterprise or franchise customers require contractual availability.
- Any security or privacy review asks for controls the free tier cannot provide.

Thresholds are set under D-030. Migrate components one at a time (database first), keeping the portability rules in [[Technology Architecture]].

## Budget guardrail

No paid upgrades, usage billing, or auto-renewing services without explicit approval. Set spending alerts or caps wherever a provider allows them.

## Related

[[Free First Hosting and Migration Strategy]] · [[Scalability Roadmap]] · [[../01 - Product Strategy/MVP Scope and Phasing]]
