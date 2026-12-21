---
title: Philippine Compliance Checklist
type: compliance-checklist
status: needs-professional-review
created: 2026-12-21
---

# Philippine Compliance Checklist

> [!warning] This is a checklist of questions, not legal advice
> Claude is not a lawyer. Technical controls do not guarantee compliance. Each item below must be confirmed by a Philippine privacy or tax professional, using current official sources, **before real member or financial data is stored** (the pilot included).

Context: [[Security Privacy and Compliance]] already notes the Data Privacy Act of 2012 (RA 10173) and its implementing rules.

## 1. Data privacy

| # | Question | Why it matters | Status |
|---|---|---|---|
| P1 | Roles: is the gym the personal information controller and GYMPULSE the processor (or both, for some data)? | Decides contracts and duties | UNRESOLVED |
| P2 | Is registration of the data processing system or appointment of a data protection officer required for GYMPULSE and for gyms? | Registration and DPO rules depend on size and data sensitivity | UNRESOLVED |
| P3 | Privacy notice and consent text for members (collection, SMS, photo on ID) | Members are not users, so notice and consent must be handled by the gym | UNRESOLVED |
| P4 | Data processing agreement between GYMPULSE and each gym | Needed for processor relationship | UNRESOLVED |
| P5 | Breach notification duty and timeline, and an internal incident procedure | Legal deadline applies; verify current requirement | UNRESOLVED |
| P6 | Data subject rights: access, correction, erasure, objection, portability; how a member asks through the gym | Must be supported by product features | UNRESOLVED |
| P7 | Retention periods by data type (members, attendance, payments, audit, backups) | Feeds D-025 to D-028 | UNRESOLVED |
| P8 | Cross-border storage: free-tier providers may store data outside the Philippines | Transfer and disclosure rules | UNRESOLVED |
| P9 | Sensitive data: avoid collecting health information in the MVP unless needed | Reduces risk; verify classification | RECOMMENDED |
| P10 | Parent/brand sharing needs an explicit agreement and member-facing disclosure | Cross-organization sharing | UNRESOLVED (post-MVP) |

## 2. Messaging (SMS)

| # | Question | Status |
|---|---|---|
| M1 | Consent for reminder SMS and how opt-out is handled | UNRESOLVED |
| M2 | Telecom or provider rules on sender names and registration | UNRESOLVED, check with provider |
| M3 | Separate consent for any promotional messages | UNRESOLVED |

See [[../03 - Core Modules/Reminders and Notifications]].

## 3. Receipts, invoices, and tax

Two separate domains (see [[../03 - Core Modules/Payments and Finance]]):

| # | Question | Status |
|---|---|---|
| T1 | Gym-to-member: what receipts or invoices must the gym issue, and can GYMPULSE-generated receipts satisfy the requirement or are they only records? | UNRESOLVED |
| T2 | SaaS billing: GYMPULSE's own business registration, tax type, and invoicing for subscriptions | UNRESOLVED |
| T3 | Tax handling inside the product (VAT or other, discounts, exports) | UNRESOLVED (D-022) |
| T4 | Payment gateway requirements for collecting subscription fees | UNRESOLVED (D-016) |

Do not label product-generated receipts as "official receipts" until T1 is confirmed.

## 4. Business and brand

| # | Question | Status |
|---|---|---|
| B1 | Trademark, company name and domain clearance for GYMPULSE (D-033) | UNRESOLVED |
| B2 | Terms of service and acceptable-use policy for gym customers | UNRESOLVED |
| B3 | Contract basis for GymRank participation and data use | UNRESOLVED (post-MVP) |

## 5. Pilot minimum (recommended)

Before any real gym data enters the system:

1. Written pilot agreement with each gym, including data roles and what data is collected.
2. A simple privacy notice and SMS consent wording the gym can show members.
3. A written incident contact and procedure.
4. Backup and restore test passed ([[../07 - Architecture & Infrastructure/Backup Restore and Hosting Exit Plan]]).
5. Professional review of items P1, P2, P5, T1 at minimum.

## Related

[[Security Privacy and Compliance]] · [[../10 - Decision Register/Open Decisions and Approval Log]]
