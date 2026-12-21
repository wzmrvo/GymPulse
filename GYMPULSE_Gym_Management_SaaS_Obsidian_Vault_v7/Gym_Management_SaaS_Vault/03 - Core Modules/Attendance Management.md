---
title: Attendance Management
type: module-spec
---

# Attendance Management

## Supported methods

1. QR scanning through staff smartphone camera.
2. Manual Gym ID lookup.
3. Printed QR card scanning.

Browser camera access requires HTTPS and permission. Always provide manual fallback.

## Check-in and check-out

Use explicit operations, not a toggle.

Validation:

- No duplicate active check-in.
- No checkout without an active check-in.
- No duplicate checkout.
- Validate membership status.
- Validate branch access.
- Flag unfinished prior attendance.
- Use server timestamps.
- Corrections require a reason and audit history.

## Attendance record

Include:

- attendance/session ID.
- organization ID.
- branch ID.
- member ID.
- check-in timestamp.
- check-out timestamp.
- duration.
- status.
- correction history.
- recording staff/user where relevant.

## Payment relationship

Payment is separate from attendance.

- Active membership does not require a new walk-in payment on every visit.
- Daily walk-in payment is recorded separately.
- Selecting a payment method does not confirm payment.
- Staff must confirm payment according to the gym's process.

## Reporting distinction

- Unique visitor: one distinct member in a period.
- Attendance session: one valid visit/session.
- One member with 20 visits = one unique visitor and 20 sessions.

## Offline operation

See [[Offline Attendance and Sync]]. It proposes an offline queue and amends the server-timestamp rule above (store device and server times, flag offline records, count only accepted records). Not approved yet.

## Integrity

Repeated scans must not inflate attendance or GymRank. Exclude canceled, test, and invalid sessions from applicable metrics.

Branch and timezone attribution must be consistent.
