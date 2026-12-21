---
title: Subscription Model
type: business-model
status: proposed
---

# Subscription Model

## Subscription boundary

The subscription belongs to the Gym Organization, not each physical branch.

### Same owner / same organization

- One organization subscription.
- Multiple branches under the organization.
- Centralized billing and entitlement enforcement.

### Different independent owners

- Separate organization/tenant.
- Separate subscription per owner/business.
- Parent reporting relationship does not merge subscriptions.

A parent management organization may have its own subscription for its own administrative/reporting features.

## Proposed business-scale tiers

| Proposed tier | Target |
|---|---|
| Local | Independent single-location gym |
| Growth | Growing multi-branch business |
| Network | Established gym chains and networks |
| Enterprise | Large organizations needing extensive controls and custom agreements (replaces "Global", see [[Subscription Plan and Scope]]) |

Peso price proposal: [[Subscription Pricing Proposal PHP]]. Names are proposals, not final. Pricing structure, price guard rules and scope by stage are in [[Subscription Plan and Scope]].

## Pricing dimensions

Consider:
- Branch count.
- Storage allowance.
- Staff capacity.
- Available modules.
- Analytics depth.
- Integrations.
- Support level.
- Actual resource consumption.

## Branch quota

Plans may include a number of branches. Additional branches may require an add-on or upgrade.

## Storage quota

Storage allowance should be organization-wide and visible by branch.

Allow storage add-ons so a gym can expand storage without necessarily upgrading the entire subscription tier.

## Super Admin controls

- Plan names.
- Prices.
- Features.
- Resource quotas.
- Branch allowances.
- Storage allowances.
- Add-ons.
- Trials.
- Discounts.
- Promotions.
- Custom enterprise entitlements.
- Payment gateways.
- Invoices.
- Payment status.
- Renewals.
- Cancellations.
- Upgrades/downgrades.

## Entitlements

Backend enforcement is mandatory. Hiding a frontend feature is not security.

Separate:
- Feature entitlements.
- Resource quotas.
- Usage measurement.
- Billing state.

Do not paywall essential security, basic member access, core attendance, basic finance, or customer data retrieval.

## Data preservation

Subscription expiry must not cause automatic deletion of customer data. Preserve data and provide reasonable export/reactivation procedures.
