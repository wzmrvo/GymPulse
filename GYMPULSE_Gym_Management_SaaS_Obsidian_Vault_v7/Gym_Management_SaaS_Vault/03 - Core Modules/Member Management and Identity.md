---
title: Member Management and Identity
type: module-spec
---

# Member Management and Identity

## Confirmed product requirements

- Gym owner and authorized staff create and manage member profiles.
- Members do not need passwords or mandatory login accounts in the initial model.
- Members do not directly edit profiles in the initial model.
- Knowing another person's Gym ID must not expose their profile.
- The gym owner can provide the member's personal Gym ID/QR as a PDF, screenshot, or printed ID.
- Member profile changes must not change the stable Gym ID.

## Member identity

Each member should have:

- Immutable internal `member_id`.
- Human-readable Gym ID, e.g. `IH-000125`.
- Name.
- Optional contact number.
- Optional profile photo.
- Membership details.
- Registration date.
- Status.
- Relevant history.

## Gym ID rules

- Stable after name changes.
- Stable after membership changes.
- Stable after QR regeneration.
- Unique within the appropriate organization namespace.
- Not an authentication secret.
- Not sufficient to retrieve private profile information.

## Organization sharing

Recommended: one organization-level member identity across same-owner branches, with branch-specific attendance.

Independent organizations have separate member records and Gym ID namespaces.

This does not mean a member can automatically be used across independent franchise organizations.

## Profile management

Authorized owner/staff may edit permitted fields.

Log changes to sensitive fields, including who changed the value and when.

Support duplicate-name warnings and identity verification. Do not automatically merge records based on matching names.

## Privacy controls

- No public member directory.
- No profile lookup from a bare Gym ID.
- Staff authentication and authorization required.
- Limit member data shown during attendance workflows.
- Protect photos and documents.
- Define retention and deletion policies.
