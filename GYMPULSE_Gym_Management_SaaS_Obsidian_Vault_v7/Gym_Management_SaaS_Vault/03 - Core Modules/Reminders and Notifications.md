---
title: Reminders and Notifications
type: module-spec
status: approved-channel
created: 2026-12-21
---

# Reminders and Notifications

## Decision (2026-12-21)

**SMS is the approved first notification channel** (product owner: "sms is good for now"). Email, push and in-app channels are deferred. Recorded as D-035.

The message content, timing, provider and cost model below are **PROPOSED** and still need approval.

## Use cases (MVP)

1. Membership expiring soon.
2. Membership expired.
3. Payment received (optional confirmation).
4. Digital Gym ID delivery link or message (owner decides whether to send).

## Proposed schedule (placeholders)

- 7 days before expiry.
- 3 days before expiry.
- On the day of expiry.
- Optionally once after expiry (for example 3 days later).

Per-gym settings: on/off, which messages, send time window, message template, sender name.

## Rules

- **Consent:** record that the gym has the member's permission to send messages, and honor opt-out. Do not send marketing content under the reminder consent. See [[../08 - Security & Privacy/Philippine Compliance Checklist]].
- **Minimum data in the message:** first name or short name, gym name, expiry date. Do not include Gym ID, payment amounts, balances, or health information.
- **No message** to frozen memberships (see [[Membership Freeze and Hold Rules]]).
- **Idempotent sending:** a reminder for the same membership and schedule step is sent once.
- **Tenant-aware jobs:** reminder jobs carry verified organization context. See [[../02 - Organization & Tenancy/Tenant Isolation and Data Ownership]].
- **Audit:** log what was sent, to which member record, when, and delivery result. Keep the phone number out of general logs.
- **Failures:** show failed sends to staff; do not retry endlessly.

## Cost and limits (unresolved)

SMS has a per-message cost. Options to decide with pricing:

- Included monthly SMS credits per plan, with a top-up add-on.
- Gym brings its own SMS account.
- Platform-wide cap per organization to prevent surprise bills.

Do not enable a paid SMS provider without explicit budget approval (see free-first constraint). Provider choice, sender-name registration requirements and rates for Philippine mobile networks must be **verified with the provider** before commitment. Until then, build behind a provider-independent interface and test with a fake sender.

## Background processing

Reminders run as scheduled background jobs. See [[../07 - Architecture & Infrastructure/Technology Architecture]].

## Acceptance criteria

- A membership expiring in 7 days receives exactly one 7-day message.
- A member who opted out receives none.
- A frozen member receives none.
- Gym A's staff cannot see Gym B's message log.
- Message text contains no Gym ID and no amounts.

## Open decisions

- SMS provider and cost model (D-035 follow-up).
- Timing and templates.
- Language (English, Filipino, or per-gym choice).

## Related

[[Membership Management]] · [[../01 - Product Strategy/MVP Scope and Phasing]] · [[Gym Owner Portal]]
