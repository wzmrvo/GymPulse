import type { StaffCapabilities, UserRole } from './types.js';

export type AppModule =
  | 'organization'
  | 'branches'
  | 'staff'
  | 'members'
  | 'memberships'
  | 'attendance'
  | 'finance'
  | 'notifications'
  | 'audit_logs'
  | 'admin_inspect';

export type AppAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'archive'
  | 'delete'
  | 'approve'
  | 'refund'
  | 'export'
  | 'manage_settings'
  | 'manage_staff'
  | 'manage_subscription'
  | 'freeze';

export interface PermissionSubject {
  role: UserRole;
  capabilities: StaffCapabilities;
  allBranches: boolean;
  allowedBranchIds: string[];
}

/**
 * Pure RBAC evaluator implementing the approved 4-role matrix
 * from `docs/gympulse-planning/06-roles-permissions.md`.
 * Super Admin NEVER gets silent tenant CRUD — only audited break-glass `admin_inspect`.
 */
export function canPerform(
  subject: PermissionSubject,
  module: AppModule,
  action: AppAction,
): boolean {
  const { role, capabilities } = subject;

  if (module === 'admin_inspect') {
    return role === 'super_admin' && action === 'view';
  }

  // Super Admin cannot silently access tenant operational modules without break-glass.
  if (role === 'super_admin') {
    return module === 'audit_logs' && (action === 'view' || action === 'export');
  }

  switch (module) {
    case 'organization':
      if (action === 'view') return true;
      return role === 'owner' && ['edit', 'approve', 'export', 'manage_settings'].includes(action);

    case 'branches':
      if (action === 'view') return true;
      if (role === 'owner') return ['create', 'edit', 'archive', 'approve', 'export', 'manage_settings'].includes(action);
      if (role === 'branch_manager') return action === 'create' || action === 'edit'; // create = request; edit = hours only (enforced in route)
      return false;

    case 'staff':
      if (role === 'owner') return ['view', 'create', 'edit', 'archive', 'approve', 'export', 'manage_staff'].includes(action);
      if (role === 'branch_manager') return action === 'view';
      return action === 'view'; // staff sees own profile only (enforced in route)

    case 'audit_logs':
      if (role === 'owner') return action === 'view' || action === 'export';
      if (role === 'branch_manager') return action === 'view';
      return false;

    case 'members':
      if (role === 'owner' || role === 'branch_manager') return action !== 'delete' && action !== 'manage_subscription';
      return action === 'view' || (action === 'create' && !!capabilities.can_register_member) || (action === 'edit' && !!capabilities.can_register_member);

    case 'memberships':
      if (role === 'owner') return action !== 'delete' && action !== 'manage_subscription';
      if (role === 'branch_manager') return ['view', 'create', 'edit', 'approve', 'export', 'freeze'].includes(action);
      return action === 'view' || (action === 'create' && !!capabilities.can_manage_membership);

    case 'attendance':
      if (role === 'owner' || role === 'branch_manager') return ['view', 'create', 'edit', 'approve', 'export'].includes(action);
      return action === 'view' || (action === 'create' && !!capabilities.can_scan);

    case 'finance':
      if (role === 'owner') return ['view', 'create', 'approve', 'refund', 'export', 'manage_settings'].includes(action);
      if (role === 'branch_manager') {
        if (action === 'refund') return !!capabilities.can_refund;
        return ['view', 'create', 'export'].includes(action);
      }
      return action === 'view' || (action === 'create' && !!capabilities.can_record_payment);

    case 'notifications':
      if (role === 'owner') return ['view', 'create', 'export', 'manage_settings'].includes(action);
      if (role === 'branch_manager') return action === 'view';
      return false;

    default:
      return false;
  }
}

export function canAccessBranch(subject: PermissionSubject, branchId: string): boolean {
  if (subject.role === 'owner' || subject.allBranches) {
    return true;
  }
  return subject.allowedBranchIds.includes(branchId);
}
