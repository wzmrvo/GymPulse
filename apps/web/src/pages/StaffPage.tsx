import type { BranchDto, CursorPage, StaffDto } from '@gympulse/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PasswordInput } from '../components/PasswordInput';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

const CAPABILITY_OPTIONS = [
  { key: 'can_register_member', label: 'Register members' },
  { key: 'can_scan', label: 'QR / check-in scan' },
  { key: 'can_manage_membership', label: 'Assign memberships' },
  { key: 'can_record_payment', label: 'Record payments' },
  { key: 'can_generate_id', label: 'Generate Digital ID' },
  { key: 'can_refund', label: 'Issue refunds (Mgr)' },
] as const;

export function StaffPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [staff, setStaff] = useState<StaffDto[]>([]);
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<StaffDto | null>(null);
  const [confirmInviteOpen, setConfirmInviteOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [role, setRole] = useState<'owner' | 'branch_manager' | 'staff'>('staff');
  const [allBranches, setAllBranches] = useState(false);
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [caps, setCaps] = useState<Record<string, boolean>>({ can_scan: true });

  const isOwner = auth?.role === 'owner';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, bRes] = await Promise.all([
        apiRequest<CursorPage<StaffDto>>('/staff'),
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
      ]);
      setStaff(sRes.data);
      setBranches(bRes.data);
      if (bRes.data[0]) {
        setBranchIds((prev) => (prev.length === 0 ? [bRes.data[0]!.id] : prev));
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load staff');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleBranch = (id: string) => {
    setBranchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const requestInviteConfirm = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setConfirmInviteOpen(true);
  };

  const executeInvite = async () => {
    setError('');
    setSuccess('');
    setBusyAction(true);
    try {
      await apiRequest('/staff', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          fullName: fullName.trim(),
          temporaryPassword,
          role,
          allBranches: role === 'owner' ? true : allBranches,
          branchIds: allBranches || role === 'owner' ? [] : branchIds,
          capabilities: caps,
        }),
      });
      showToast(`Added ${fullName.trim()} as ${role.replace('_', ' ')}`, 'success');
      setSuccess('Staff account added and audited.');
      setEmail('');
      setFullName('');
      setTemporaryPassword('');
      setConfirmInviteOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to add staff');
      setConfirmInviteOpen(false);
    } finally {
      setBusyAction(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setError('');
    setSuccess('');
    try {
      await apiRequest(`/staff/${archiveTarget.membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
      });
      setSuccess(`Archived ${archiveTarget.fullName} and revoked active sessions.`);
      setArchiveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to archive staff');
      setArchiveTarget(null);
    }
  };

  if (loading) return <LoadingState label="Loading staff..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Staff & Roles</h1>
          <p className="page-subtitle">
            4 launch roles: Owner, Branch Manager, Staff (capability-gated), Super Admin.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} />
      {success && <div className="alert alert-success">{success}</div>}

      <div className="card">
        {staff.length === 0 ? (
          <EmptyState title="No staff found" description="Invite team members to manage branches." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Scope</th>
                  <th>Status</th>
                  {isOwner && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.membershipId}>
                    <td><strong>{s.fullName}</strong></td>
                    <td>{s.email}</td>
                    <td><span className="badge">{s.role.replace('_', ' ')}</span></td>
                    <td>{s.allBranches ? 'All branches' : `${s.branchIds.length} branch(es)`}</td>
                    <td>
                      <span className={`badge ${s.status === 'active' ? 'badge-green' : 'badge-amber'}`}>
                        {s.status}
                      </span>
                    </td>
                    {isOwner && (
                      <td>
                        {s.status === 'active' && (
                          <button type="button" className="btn btn-secondary" onClick={() => setArchiveTarget(s)}>
                            Archive
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isOwner && (
        <form className="card form-grid" onSubmit={requestInviteConfirm}>
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Invite Staff Member</h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="st-name">Full Name</label>
              <input id="st-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="st-email">Email</label>
              <input id="st-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="st-pass">Temporary Password (min 10 chars, letter + number)</label>
              <PasswordInput
                id="st-pass"
                required
                minLength={10}
                placeholder="e.g., StaffPass123"
                value={temporaryPassword}
                onChange={(e) => setTemporaryPassword(e.target.value)}
              />
              <span style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                Must be at least 10 characters and contain both a letter and a number.
              </span>
            </div>
            <div className="field">
              <label htmlFor="st-role">Role</label>
              <select id="st-role" value={role} onChange={(e) => setRole(e.target.value as 'owner' | 'branch_manager' | 'staff')}>
                <option value="staff">Gym Staff</option>
                <option value="branch_manager">Branch Manager</option>
                <option value="owner">Owner</option>
              </select>
            </div>
          </div>

          {role !== 'owner' && (
            <div className="field">
              <label>Branch Access</label>
              <div className="checkbox-row">
                <label className="checkbox-item">
                  <input type="checkbox" checked={allBranches} onChange={(e) => setAllBranches(e.target.checked)} />
                  All branches
                </label>
                {!allBranches &&
                  branches.map((b) => (
                    <label key={b.id} className="checkbox-item">
                      <input type="checkbox" checked={branchIds.includes(b.id)} onChange={() => toggleBranch(b.id)} />
                      {b.name} ({b.code})
                    </label>
                  ))}
              </div>
            </div>
          )}

          {role !== 'owner' && (
            <div className="field">
              <label>Capabilities</label>
              <div className="checkbox-row">
                {CAPABILITY_OPTIONS.map((opt) => (
                  <label key={opt.key} className="checkbox-item">
                    <input
                      type="checkbox"
                      checked={!!caps[opt.key]}
                      onChange={(e) => setCaps((prev) => ({ ...prev, [opt.key]: e.target.checked }))}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div>
            <button type="submit" className="btn btn-primary">Add Staff Member</button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={!!archiveTarget}
        title="Archive staff account?"
        description={`Archive "${archiveTarget?.fullName ?? ''}" and revoke all their active sessions?`}
        confirmLabel="Archive"
        danger
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />

      <ConfirmDialog
        open={confirmInviteOpen}
        title="Add Staff Member?"
        description={`Create a "${role.replace('_', ' ')}" account for ${fullName.trim()} (${email.trim()})?`}
        confirmLabel="Add Staff"
        busy={busyAction}
        onConfirm={() => void executeInvite()}
        onCancel={() => setConfirmInviteOpen(false)}
      />
    </div>
  );
}
