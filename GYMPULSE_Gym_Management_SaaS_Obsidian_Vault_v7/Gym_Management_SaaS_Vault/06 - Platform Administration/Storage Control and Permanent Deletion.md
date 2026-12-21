---
title: Storage Control and Permanent Deletion
type: operations-spec
---

# Storage Control and Permanent Deletion

## Storage Control Center

Monitor:

- Global storage.
- Organization storage.
- Branch usage.
- Database usage.
- Object storage.
- Backups.
- Temporary files.
- Bandwidth.
- Growth trends.
- Abnormal consumption.
- Reclaimable storage.

Track:
- Member photos.
- Gym logos.
- Documents.
- Generated IDs.
- PDFs.
- Exports.
- Temporary uploads.

Backups and temporary storage should be accounted for separately from normal tenant quotas.

## Housekeeping

- Expire temporary files.
- Detect orphan files.
- Detect duplicates.
- Compress eligible assets.
- Archive eligible old files.
- Verify backups.
- Monitor backup integrity and restore capability.

## Over-quota behavior

1. Notify organization.
2. Explain usage.
3. Offer upgrade or storage add-on.
4. Restrict additional uploads if necessary.

Never automatically delete important financial or attendance records to free storage.

## Permanent deletion workflow

Detection → Analysis → Review → Approval → Deletion → Verification → Audit.

Potential safe candidates:
- Expired temporary files.
- Abandoned upload fragments.
- Verified orphan files.

Conditional candidates:
- Old generated PDFs/exports.
- Obsolete documents.
- Logs under approved retention policy.
- Backups according to retention rules.

Protected records:
- Financial records.
- Attendance history.
- Audit records.
- Records under legal retention or legal hold.

## Required controls

- Additional approval for sensitive/bulk deletion.
- Legal hold checks.
- Retention checks.
- Backup/version handling.
- Immutable or tamper-resistant audit trail where appropriate.
- Verification of deletion.
- Awareness of replicas and physical storage reclamation.

Deleting a database row does not necessarily reclaim physical disk immediately.

Subscription expiry and quota excess must never trigger automatic permanent deletion.
