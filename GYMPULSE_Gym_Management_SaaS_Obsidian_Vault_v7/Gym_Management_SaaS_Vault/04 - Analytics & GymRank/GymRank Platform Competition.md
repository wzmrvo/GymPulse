---
title: GymRank Platform Competition
type: product-spec
status: core-concept
---

# GymRank: Platform-Wide Gym Competition

## Original concept

GymRank is a platform-wide competition/leaderboard where gyms compete against other participating gyms based on members recorded as attending or exercising at their gyms.

Gym owners should be able to see how their gym compares and competes with other gyms on the platform.

This was part of the original product idea and must not be forgotten.

## Competition periods

- Daily.
- Weekly.
- Monthly.
- Yearly.

## Proposed categories

These are proposals based on the original concept, not finalized scoring rules:

- Most Active Members: unique active members with valid attendance.
- Most Gym Visits: valid completed attendance sessions.
- Member Engagement: active visitors divided by eligible active memberships.
- Attendance Consistency.

## Important metric distinction

Unique members and total visits are different.

One member attending 20 times contributes:
- One unique active member.
- Twenty valid attendance sessions.

## Anti-manipulation

- Verified participating gyms.
- Valid member records.
- Valid attendance records.
- Repeated scans cannot inflate scores.
- Exclude canceled, test, and invalid sessions.
- Consistent timezone and period cutoffs.
- No manual owner score editing.
- Establish eligibility and audit rules.

## Privacy

Display only approved aggregate gym-level statistics.

Never expose:
- Member names.
- Phone numbers.
- Individual attendance history.
- Member-level payment data.
- Private financial records.

## Separation from internal analytics

Internal analytics compares branches inside one organization and may include private financials.

GymRank compares participating gyms platform-wide and exposes only approved aggregate statistics.

## Administration

Super Admin controls:
- Gym verification.
- Participation eligibility.
- Competition configuration.
- Scoring configuration.
- Disqualification.
- Ranking administration.

## Unresolved decisions

- Scoring formula.
- Minimum thresholds.
- Tie-breakers.
- Verification rules.
- Participation policy.
- Whether participation is opt-in.
- Handling of new gyms with little history.
- Abuse detection and appeal process.

Subscription tier must not automatically determine competitive score.
