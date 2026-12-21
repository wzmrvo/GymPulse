---
title: Planning History and Context
type: project-history
---

# Planning History and Context

This note captures the progression of key ideas from the available prior planning conversations. It is a concise record, not a verbatim transcript.

## Original core concept

The product began as a gym management system with member records, attendance, gym identity/QR, and a platform-level GymRank idea.

## Member identity and privacy clarification

The product owner clarified:

- Members should not edit their profiles directly in the initial system.
- Gym owner/authorized staff control member profile edits.
- There is no mandatory member password/login.
- Knowing another member's Gym ID must not reveal their profile. The owner explicitly raised the privacy and ethical concern.
- The gym can send a member their own QR/Gym ID/name as a PDF, screenshot, or printed ID.
- Changing a member's username/name must not change the stable Gym ID or QR identity.

## GymRank clarification

GymRank is not merely a gym's internal report. It is a platform-wide competition/leaderboard where gyms compete based on their members being recorded as attending/exercising at their gyms.

- Gym owners can see how their gym compares with other gyms on the platform.
- Competition periods: daily, weekly, monthly, yearly.
- It must be based on valid attendance.
- Privacy must be preserved.
- Participation and scoring rules require further definition.

## Product scope expansion

The product scope was consolidated into a full Gym Management SaaS with:
- Members and digital IDs.
- Attendance.
- Memberships.
- Payments and finance.
- Staff permissions.
- Owner dashboards and reports.
- Learning Center and tutorials.
- GymRank.
- Subscriptions and entitlements.
- Super Admin.
- Storage management and permanent deletion.

## Subscription and organization model

The product owner explored subscription tiers positioned around gym business scale rather than generic Basic/Pro labels.

Possible progression:
- Local single-location gym.
- Growing/multi-branch gym.
- Large/regional or internationally recognized gym.
- Highest all-access tier.

Subscription tiers should consider tenant storage and actual resource usage. Additional storage may be handled through an add-on rather than forcing an entire plan upgrade.

A later clarification established the ownership boundary:

- Multiple branches share one subscription only when they belong to the same owner/business organization.
- Independently owned gyms/franchisees remain separate organizations with separate subscriptions.
- Parent/brand reporting can be authorized without merging tenants.

## Hosting direction

The product owner initially considered Vercel, then clarified that hosting must be free for now.

The strategy was updated to:
- Start with free resources.
- Do not pay for hosting or infrastructure now.
- Build the real application architecture, not a throwaway prototype.
- Transition gradually to more capable infrastructure as actual usage, reliability needs, and revenue justify it.

Guiding principle: **Build for the future. Spend for the present.**

## Current project state

Product planning and architecture definition. This vault is a consolidated working baseline. It is not a finalized SRS or approval to begin implementation.
