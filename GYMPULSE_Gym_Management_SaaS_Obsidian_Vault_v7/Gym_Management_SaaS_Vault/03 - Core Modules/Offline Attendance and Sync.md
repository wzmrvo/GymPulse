---
title: Offline Attendance and Sync
type: module-spec
status: recommended
created: 2026-12-21
---

# Offline Attendance and Sync

> [!important] Status
> **RECOMMENDED.** Not yet approved. It amends one rule in [[Attendance Management]] (server timestamps only); see "Conflict to resolve".

## Problem

Gym Wi-Fi and mobile data can be unreliable. The base design needs the server to validate every QR token and to stamp the time. If the connection drops at peak hour, the check-in queue stops.

## Principle

Never block the front desk because of connectivity, and never let offline mode inflate attendance or GymRank.

## Recommended behavior

1. The staff check-in screen works as an installable web app (PWA) with a local queue on the device.
2. Each offline action gets a **client-generated unique ID (idempotency key)**. Replaying it on sync cannot create a duplicate.
3. Each offline record stores: device-captured time, staff user, branch, scanned token or Gym ID, and an `offline` flag.
4. **Offline validation level (choose one, owner decision):**
   - **Option A, provisional (recommended for MVP):** accept the scan, show "Recorded offline, pending verification", and validate membership and token when the device syncs.
   - **Option B, cached roster:** before going offline the device holds an encrypted snapshot of active membership status for that branch and checks against it. Stronger, but more complexity and a data-at-rest risk on staff phones.
5. On sync, the server runs the normal validation (active membership, branch access, no duplicate active check-in, token not revoked). Each record ends as **accepted**, **rejected with reason**, or **needs review** by staff.
6. Rejected or review items appear in a staff list. Nothing is silently dropped.
7. Limit the offline window (for example, records older than a set number of hours need manager review). Exact limit is a decision.

## Conflict to resolve

[[Attendance Management]] says "Use server timestamps." Offline records cannot have a server time at the moment of the scan.

Recommended amendment: store both `device_captured_at` and `server_received_at`, mark offline records, and use the device time for the visit but flag it. Reports and GymRank should use only records that are **accepted after server validation**. Large device-clock drift triggers review.

## Security notes

- QR tokens stay random and server-validated; offline mode must not weaken token rules in [[Digital Gym ID and QR]].
- A cached roster (Option B) must be encrypted, limited to the staff member's branch scope, and cleared on logout.
- Rate-limit the sync endpoint and require staff authentication.
- Offline queue data on a device counts as personal data; see [[../08 - Security & Privacy/Philippine Compliance Checklist]].

## Acceptance criteria

- Disconnect the device, perform 20 check-ins, reconnect: each appears once.
- Sync the same batch twice: no duplicates.
- A revoked QR scanned offline is rejected on sync and flagged.
- A device with the wrong clock produces a review flag.
- Rejected records are visible to a manager.

## Open decisions

- Option A vs Option B (D-036).
- Maximum offline window.
- Whether offline check-ins count toward GymRank only after acceptance (recommended: yes).

## Related

[[Attendance Management]] · [[Digital Gym ID and QR]] · [[../01 - Product Strategy/MVP Scope and Phasing]] · [[../04 - Analytics & GymRank/GymRank Platform Competition]]
