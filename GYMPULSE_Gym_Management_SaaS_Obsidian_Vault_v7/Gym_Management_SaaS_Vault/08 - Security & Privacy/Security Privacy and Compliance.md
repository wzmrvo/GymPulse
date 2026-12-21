---
title: Security Privacy and Compliance
type: security
---

# Security, Privacy, and Compliance

## Privacy requirements

- No public member directory.
- No member profile exposure from knowing a Gym ID.
- Members do not require login/password in the initial model.
- Owner/authorized staff control member profile edits.
- Parent organization access is scoped and explicit.
- GymRank exposes only approved aggregate statistics.
- Financial records remain private to the owning organization unless specific summaries are authorized.

## Security controls

- Secure authentication for staff/owners.
- Role-based and organization/branch-scoped authorization.
- Tenant isolation.
- RLS where appropriate.
- API rate limiting.
- Input validation and output encoding.
- Secure session handling.
- CSRF protection where applicable.
- Secrets management.
- Encryption in transit.
- Appropriate encryption at rest.
- Secure file upload and retrieval.
- QR token randomness, validation, revocation.
- Audit logging.
- Dependency vulnerability monitoring.
- Backup and recovery testing.

## High-risk workflows

- Changing organization or branch identifiers in requests.
- QR scanning and token validation.
- Payment confirmation and refunds.
- Member profile edits.
- Staff role changes.
- Parent/franchise reporting.
- Exports and file downloads.
- Subscription entitlement changes.
- Permanent deletion.
- Super Admin access.

## Philippine privacy context

Consider the Philippine Data Privacy Act of 2012 (RA 10173) and relevant implementing requirements.

Technical controls alone do not guarantee legal compliance. Identify questions requiring legal or privacy-professional review.

See [[Philippine Compliance Checklist]] for the open questions to review before real data is stored.

## Data lifecycle

Define:
- Collection purpose.
- Data minimization.
- Access.
- Retention.
- Correction.
- Export.
- Deletion.
- Legal hold.
- Breach response.

Retention periods and formal compliance policies remain unresolved.
