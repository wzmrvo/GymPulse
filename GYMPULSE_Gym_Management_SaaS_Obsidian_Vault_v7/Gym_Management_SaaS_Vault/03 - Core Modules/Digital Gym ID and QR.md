---
title: Digital Gym ID and QR
type: module-spec
---

# Digital Gym ID and QR

## Card content

- Gym logo and branding.
- Gym name.
- Member name.
- Gym ID.
- QR code.
- Membership type.
- Expiration date, where applicable.

## Delivery and printing

- Display digitally.
- Download as PDF.
- Download as image.
- Share/send by owner or authorized staff.
- Print on bond paper, photo paper, or PVC/plastic ID cards.
- Provide print-ready layouts.

The owner may send the member their personal QR/Gym ID as a PDF, screenshot, or printed ID.

## Staff actions

- Generate.
- Download.
- Print.
- Reprint.
- Regenerate QR.
- Revoke old QR.
- Verify card/member status.

## QR security

- Use random secure tokens.
- Do not encode personal information.
- Do not derive QR tokens from Gym ID or member ID.
- Support revocation and regeneration.
- Validate on the server.
- Rate-limit scanning/validation endpoints.
- A QR code identifies a record; it does not prove the bearer is the member.

A lost phone or card must not require a new member record.

## Open design questions

- Whether one active QR token or multiple devices/cards are allowed.
- QR token expiration/rotation policy.
- Staff photo/status verification workflow.
- Print dimensions and templates.
