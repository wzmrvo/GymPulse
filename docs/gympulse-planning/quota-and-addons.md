# GYMPULSE Quotas & Add-Ons Catalog (v4)

> **Status:** `PROPOSED` — Add-on prices and quotas are stored in `subscription_addons` and `subscription_plans` and managed via Super Admin without code changes.

## 1. Resource Quotas & Concurrency Safety

| Quota | Enforcement | Unit | Grace / Behavior |
|---|---|---|---|
| Branches | Hard limit per plan/selected count | Locations | Blocks new branch creation when at cap; preserves existing branches |
| Staff Seats | Hard limit (`role <> 'owner'`) | Login seats | Serialized with `pg_advisory_xact_lock` inside `assertStaffQuota()` |
| Active Members | **Soft cap** | Members | 10% grace buffer; **never** blocks check-ins or payment recording |
| Storage | Hard upload cap | **Bytes / GB** | 80% warning, 100% + 5% grace buffer; serialized with `pg_advisory_xact_lock`; blocks new uploads only, **never** deletes files or ledgers |
| SMS Credits | **Atomic ledger** (`sms_credit_ledger`) | Credits | Org-scoped `pg_advisory_xact_lock` in `debitSmsCreditsAtomic()`; queues SMS with `suppressed_reason: 'insufficient_sms_credits'` at zero balance |

## 2. Official v4 Add-Ons (Seeded in `0015`)

Add-ons with direct operational cost are **NOT eligible for annual 10-for-12 discounts** (`annual_discount_eligible = false`).

| Code | Name | Type | Quantity | Price (PHP) | Frequency | Validity |
|---|---|---|---:|---:|---|---|
| `storage_10gb` | +10 GB Storage | `extra_storage_mb` | 10,240 MB (10 GB) | ₱99/mo | Monthly | Subscription term |
| `seats_5` | +5 Staff Seats | `extra_staff` | 5 seats | ₱500/mo | Monthly | Subscription term |
| `sms_500` | 500 SMS Pack | `sms_credits` | 500 SMS | ₱450 | One-time | 12 months |
| `sms_2000` | 2,000 SMS Pack | `sms_credits` | 2,000 SMS | ₱1,600 | One-time | 12 months |
| `sms_10000` | 10,000 SMS Pack | `sms_credits` | 10,000 SMS | ₱7,000 | One-time | 12 months |
| `setup_import` | Setup & Data Import | `service` | 1 engagement | ₱1,500–₱5,000 | One-time | N/A |

Legacy placeholder codes (`sms_pack_500`, `extra_storage_5gb`) are archived, never deleted.

## 3. SMS Trial Abuse Prevention

- Organizations in `trialing` / `preview` status have monthly SMS grants capped at **20 SMS** (`ASSUMED`).
- Included monthly plan grants expire at month end (no rollover).
- Purchased SMS packs remain valid for 12 months from grant date.
- Production SMS provider integration is currently stubbed via `ConsoleSmsProvider` / `MockSmsProvider` (zero real SMS sent).
