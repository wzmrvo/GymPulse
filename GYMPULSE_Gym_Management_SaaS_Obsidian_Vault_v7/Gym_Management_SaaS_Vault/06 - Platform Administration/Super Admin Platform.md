---
title: Super Admin Platform
type: module-spec
---

# Super Admin Platform

Separate Super Admin application or protected administrative interface.

## Modules

- Overview.
- Organization Management.
- Brand and Branch Management.
- Franchise and Organization Relationships.
- Subscription Plans and Pricing.
- Feature Entitlements.
- Payment Management.
- Trial Management.
- Data Management.
- Storage Control Center.
- Permanent Deletion Management.
- Backup and Recovery.
- Infrastructure Monitoring.
- Platform Analytics.
- GymRank Management.
- Support Management.
- Audit Logs.

## Platform metrics

- Monthly Recurring Revenue.
- Active organizations.
- Churn.
- Failed payments.
- Trial conversion.
- Storage consumption.
- Infrastructure costs.
- Payment gateway fees.
- Support costs.
- Maintenance costs.
- Operating margin.

Operating margin should account for subscription revenue and operating expenses.

## Privileged access

Super Admin access must be strongly protected and audited. Access to tenant data should be limited, justified, and recorded.

## M8 Subscription Control Center

Implemented in `AdminSubscriptionsPage.tsx` and `/api/v1/admin/subscriptions/*` with full Super Admin authority:

- **Create / Edit / Archive any plan:** Full form covering pricing, `includedBranches`, `maxBranches`, `additionalBranchPriceCentavos`, `additionalBranchAnnualCentavos`, SMS allowance, custom roles, promo/win-back limits, audit-log retention days, subscription badge label/color (distinct from GYMPULSE Verified), `isPrimaryTier`, and `pricingStatus` (`provisional` | `approved`).
- **Manual Payment Confirmation & Activation:** Modal calling `POST /api/v1/admin/subscriptions/organizations/:orgId/activate` to verify receipt, lock `pricing_snapshot_json`, set 12-month `price_locked_until` on annual terms, log a paid billing entry, and record immutable history & audit events.
- **Add-Ons & Discounts:** Manage add-ons (with `annualDiscountEligible` toggle so direct-cost SMS packs stay excluded from annual discounts) and promotional discounts.
- **Feature Entitlement Matrix (Preview-as-Plan):** Side-by-side matrix of backend entitlements across all active plans.
