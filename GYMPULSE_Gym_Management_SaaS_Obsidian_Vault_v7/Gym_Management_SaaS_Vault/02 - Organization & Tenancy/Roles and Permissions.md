---
title: Roles and Permissions
type: security-design
status: proposed
---

# Roles and Permissions

## Candidate roles

- Super Admin.
- Organization Owner.
- Organization Administrator.
- Branch Manager.
- Gym Staff.
- Parent/Brand Administrator.
- Support personnel with controlled access.

Member accounts are not required in the initial product model.

## Permission dimensions

Permissions should be scoped by:

- Organization.
- Branch.
- Module.
- Action.
- Data sensitivity.
- Approval authority.

Actions may include:

- View.
- Create.
- Edit.
- Archive.
- Delete.
- Approve.
- Refund.
- Export.
- Manage settings.
- Manage staff.
- Manage subscriptions.

## Important constraints

- Branch managers see assigned branches unless granted broader scope.
- Staff access depends on assigned responsibilities.
- Parent/brand administrators see only explicitly shared data.
- Super Admin access to customer records should be limited, justified, and audited.
- Sensitive financial actions may require separate permissions or approval.
- Member profile editing belongs to owner/authorized staff, not unauthenticated members.

## Status

The role list is a working proposal. The complete permission matrix is unresolved and must be approved before implementation.
