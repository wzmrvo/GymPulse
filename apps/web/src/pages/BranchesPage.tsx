import type { BranchDto, BranchRequestDto } from '@gympulse/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState } from '../components/StateViews';
import { UpgradeGateCard } from '../components/UpgradeGateCard';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function BranchesPage() {
  const { auth, refresh } = useAuth();
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [requests, setRequests] = useState<BranchRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState({ name: '', code: '', addressText: '', timezone: 'Asia/Manila' });
  const [archiveTarget, setArchiveTarget] = useState<BranchDto | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    req: BranchRequestDto;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [busyDecision, setBusyDecision] = useState(false);

  const isOwner = auth?.role === 'owner';
  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const bRes = await apiRequest<{ data: BranchDto[] }>('/branches');
      setBranches(bRes.data);
      if (isManagerOrOwner) {
        const rRes = await apiRequest<{ data: BranchRequestDto[] }>('/branch-requests');
        setRequests(rRes.data);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load branches');
    } finally {
      setLoading(false);
    }
  }, [isManagerOrOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddOrRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (isOwner) {
        await apiRequest('/branches', {
          method: 'POST',
          body: JSON.stringify({
            name: form.name,
            code: form.code,
            addressText: form.addressText || null,
            timezone: form.timezone,
          }),
        });
        setSuccess('Branch added under your existing organization.');
      } else {
        await apiRequest('/branch-requests', {
          method: 'POST',
          body: JSON.stringify({
            proposedName: form.name,
            proposedCode: form.code,
            proposedAddress: form.addressText || null,
            proposedTimezone: form.timezone,
          }),
        });
        setSuccess('Branch addition request submitted for Owner approval.');
      }
      setForm({ name: '', code: '', addressText: '', timezone: 'Asia/Manila' });
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Action failed');
    }
  };

  const handleDecision = async (reqId: string, decision: 'approved' | 'rejected') => {
    setError('');
    setSuccess('');
    setBusyDecision(true);
    try {
      await apiRequest(`/branch-requests/${reqId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setSuccess(`Branch request ${decision}.`);
      setDecisionTarget(null);
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Decision failed');
    } finally {
      setBusyDecision(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setError('');
    setSuccess('');
    try {
      await apiRequest(`/branches/${archiveTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
      });
      setSuccess(`Branch "${archiveTarget.name}" archived.`);
      setArchiveTarget(null);
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to archive branch');
      setArchiveTarget(null);
    }
  };

  if (loading) return <LoadingState label="Loading branches..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Branches</h1>
          <p className="page-subtitle">
            All branches share one organization tenant, member namespace, and subscription.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} />
      {success && <div className="alert alert-success">{success}</div>}

      <div className="card">
        {branches.length === 0 ? (
          <EmptyState title="No branches visible" description="No branches are assigned to your account." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Code</th>
                  <th>Timezone</th>
                  <th>Status</th>
                  {isOwner && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.name}</strong>{' '}
                      {b.isMain && <span className="badge badge-green">Main</span>}
                    </td>
                    <td>{b.code}</td>
                    <td>{b.timezone}</td>
                    <td>
                      <span className={`badge ${b.status === 'active' ? 'badge-green' : 'badge-amber'}`}>
                        {b.status}
                      </span>
                    </td>
                    {isOwner && (
                      <td>
                        {!b.isMain && b.status === 'active' && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => setArchiveTarget(b)}
                          >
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

      {isManagerOrOwner &&
        auth?.subscription?.maxBranches === 1 &&
        branches.filter((b) => b.status === 'active').length >= 1 ? (
        <UpgradeGateCard
          requiredPlan="multi_branch"
          currentPlanName={auth.subscription.planName}
          title="Multi-Branch Expansion"
          description="Solo Gym covers 1 active location. Upgrade to Multi-Branch to add branches under the same organization and subscription."
          features={[
            'Add multiple gym branches under one organization',
            'Centralized branch switcher & consolidated reporting',
            'Cross-branch member transfers',
            'Extra branches priced cleanly per location',
          ]}
        />
      ) : isManagerOrOwner ? (
        <form className="card form-grid" onSubmit={handleAddOrRequest}>
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            {isOwner ? 'Add Branch' : 'Request Additional Branch'}
          </h2>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="br-name">Branch Name</label>
              <input id="br-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="br-code">Branch Code</label>
              <input id="br-code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
            </div>
            <div className="field">
              <label htmlFor="br-addr">Address</label>
              <input id="br-addr" value={form.addressText} onChange={(e) => setForm({ ...form, addressText: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="br-tz">Timezone</label>
              <input id="br-tz" required value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
            </div>
          </div>
          <div>
            <button type="submit" className="btn btn-primary">
              {isOwner ? 'Create Branch' : 'Submit Request'}
            </button>
          </div>
        </form>
      ) : null}

      {isManagerOrOwner && requests.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Branch Addition Requests</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Proposed Branch</th>
                  <th>Code</th>
                  <th>Status</th>
                  {isOwner && <th>Review</th>}
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>{r.proposedName}</td>
                    <td>{r.proposedCode}</td>
                    <td>
                      <span className={`badge ${r.status === 'approved' ? 'badge-green' : r.status === 'pending' ? 'badge-amber' : 'badge-red'}`}>
                        {r.status}
                      </span>
                    </td>
                    {isOwner && (
                      <td className="actions-row">
                        {r.status === 'pending' && (
                          <>
                            <button type="button" className="btn btn-primary" onClick={() => setDecisionTarget({ req: r, decision: 'approved' })}>
                              Approve
                            </button>
                            <button type="button" className="btn btn-secondary" onClick={() => setDecisionTarget({ req: r, decision: 'rejected' })}>
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!archiveTarget}
        title="Archive branch?"
        description={`Archive "${archiveTarget?.name ?? ''}"? Historical records will be preserved.`}
        confirmLabel="Archive"
        danger
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(decisionTarget)}
        title={
          decisionTarget?.decision === 'approved'
            ? 'Approve Branch Addition Request?'
            : 'Reject Branch Addition Request?'
        }
        description={
          decisionTarget
            ? decisionTarget.decision === 'approved'
              ? `Create new branch "${decisionTarget.req.proposedName}" (${decisionTarget.req.proposedCode}) under your organization?`
              : `Reject the request for "${decisionTarget.req.proposedName}" (${decisionTarget.req.proposedCode})?`
            : ''
        }
        confirmLabel={decisionTarget?.decision === 'approved' ? 'Approve & Create' : 'Reject Request'}
        danger={decisionTarget?.decision === 'rejected'}
        busy={busyDecision}
        onConfirm={() => decisionTarget && void handleDecision(decisionTarget.req.id, decisionTarget.decision)}
        onCancel={() => setDecisionTarget(null)}
      />
    </div>
  );
}
