---
title: Product Vision and Scope
type: product-spec
status: working-baseline
---

# Product Vision and Scope

## Vision

Build a complete, multi-tenant Gym Management and Business Operations SaaS. It is not merely an attendance tracker or QR scanner.

The platform should help gym businesses operate, manage members, track attendance, manage memberships and finances, understand business performance, and administer one or more locations.

## Target customer groups

1. Independent local gyms with one location.
2. Growing locally owned gym businesses with multiple branches.
3. Branded gyms, franchise operators, and franchise networks.
4. Large and international gym organizations.

Small independent gyms must be first-class customers. Their experience should remain simple and practical. Enterprise capabilities should be available as organizations grow.

## Product scope

- Organization and branch management.
- Member management.
- Gym ID and Digital Gym Membership ID.
- Secure QR check-in and check-out.
- Membership plans and renewals.
- Payments, expenses, refunds, and receipts.
- Staff accounts and permissions.
- Branch and organization analytics.
- GymRank platform-wide competition.
- Subscription plans and entitlements.
- Super Admin operations.
- Storage monitoring, backup, retention, and permanent deletion.
- Learning Center and Help Center.

## Product principles

- Privacy by default.
- Tenant isolation by design.
- Accurate financial and attendance history.
- Owner-controlled member records.
- Branch attribution for operational records.
- Centralized management for same-owner branches.
- Explicit and limited data sharing between independent organizations.
- Free-first development and gradual infrastructure growth.
- Modular monolith before microservices.
- Do not overengineer, but do not compromise foundational architecture.

## Out of scope unless separately approved

- Mandatory member accounts/passwords.
- Public member directory.
- Automatic cross-organization member sharing.
- Automatic franchise data access.
- Unrestricted parent access to franchisee finances or member details.
- Automatic deletion of tenant data after subscription expiry.
- Microservices from day one.
- Paid infrastructure before explicit budget approval.
