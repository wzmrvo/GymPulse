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

## Official primary subscription tiers (M8 — provisional pricing)

Chain and Franchise/Brand have been consolidated into **Enterprise**. Exactly three active primary tiers are published on `/pricing`; all prices and extra-branch charges remain `pricing_status = 'provisional'` and editable through Super Admin without code changes. Super Admin retains full authority to add, edit, or archive custom plans.

| Tier (`code`) | Monthly | Annual (10 mo = 12 mo service) | Included / Max Branches | Extra Branch (provisional) | Target |
|---|---:|---:|---|---|---|
| **Solo Gym** (`solo_gym`) | ₱1,290 | ₱12,900 (save ₱2,580) | 1 / 1 | Upgrade required | Independent single-location gym |
| **Multi-Branch** (`multi_branch`) | ₱2,490 | ₱24,900 (save ₱4,980) | 1 / expandable | ₱495/mo · ₱4,950/yr | Growing multi-branch business (same org) |
| **Enterprise** (`enterprise`) | ₱7,990 | ₱79,900 (save ₱15,980) | 1 / expandable | ₱590/mo · ₱5,900/yr | Chains, corporate networks, franchises & brand orgs |

### Annual billing & add-ons

- Annual billing charges **10 months for 12 months** (~16.7% / 2 months free) and locks the agreed price for the 12-month term (`price_locked_until`).
- Past monthly payments are never counted as additional savings.
- Direct operational-cost add-ons (such as `sms_pack_500`) default to `annual_discount_eligible = false` and are excluded from the 10-month discount.
- Legacy tier codes (`local`, `growth`, `network`, `global`) were migrated and archived in migration `0011_subscriptions_three_tier_provisioning.sql`.
- Subscription badges are kept visually and semantically distinct from **GYMPULSE Verified** badges.

Peso price proposal: [[Subscription Pricing Proposal PHP]]. Pricing structure, price guard rules and scope by stage are in [[Subscription Plan and Scope]].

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
