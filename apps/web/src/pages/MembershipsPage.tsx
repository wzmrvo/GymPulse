import {
  formatCentavos,
  type BranchDto,
  type CursorPage,
  type MemberDto,
  type MemberMembershipDto,
  type MembershipPlanDto,
  type PlanDurationType,
} from '@gympulse/shared';
import { ArchiveRestore, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function MembershipsPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [plans, setPlans] = useState<MembershipPlanDto[]>([]);
  const [members, setMembers] = useState<MemberDto[]>([]);
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [history, setHistory] = useState<MemberMembershipDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [planForm, setPlanForm] = useState({
    name: '',
    durationType: 'monthly' as PlanDurationType,
    durationDays: '30',
    pricePesos: '1500',
    graceDays: '3',
    branchAccessScope: 'all' as 'single' | 'selected' | 'all',
    branchIds: [] as string[],
    freezeAllowed: true,
  });

  // Edit Plan modal state
  const [editingPlan, setEditingPlan] = useState<MembershipPlanDto | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    durationType: 'monthly' as PlanDurationType,
    durationDays: '30',
    pricePesos: '1500',
    graceDays: '3',
    branchAccessScope: 'all' as 'single' | 'selected' | 'all',
    branchIds: [] as string[],
    freezeAllowed: true,
  });
  const [confirmEditSaveOpen, setConfirmEditSaveOpen] = useState(false);
  const [deletePlanTarget, setDeletePlanTarget] = useState<MembershipPlanDto | null>(null);
  const [restorePlanTarget, setRestorePlanTarget] = useState<MembershipPlanDto | null>(null);

  const [assignForm, setAssignForm] = useState({
    branchId: '',
    planId: '',
    startDate: '',
    paymentMethod: 'cash' as 'cash' | 'gcash' | 'bank_transfer' | 'other_manual',
    externalReference: '',
    confirmPaymentNow: false,
  });
  const [freezeTarget, setFreezeTarget] = useState<MemberMembershipDto | null>(null);
  const [freezeForm, setFreezeForm] = useState({
    startDate: '',
    plannedEndDate: '',
    reason: '',
    isBackdated: false,
  });
  const [confirmAssignOpen, setConfirmAssignOpen] = useState(false);
  const [duplicateConflict, setDuplicateConflict] = useState<{
    existingMembershipId: string;
    planName: string;
    startDate: string;
    endDate: string;
    status: string;
  } | null>(null);
  const [unfreezeTarget, setUnfreezeTarget] = useState<MemberMembershipDto | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const isOwner = auth?.role === 'owner';
  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';

  const activePlans = plans.filter((p) => p.status === 'active');
  const archivedPlans = plans.filter((p) => p.status !== 'active');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, mRes, bRes] = await Promise.all([
        apiRequest<{ data: MembershipPlanDto[] }>('/plans'),
        apiRequest<CursorPage<MemberDto>>('/members?limit=100'),
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
      ]);
      setPlans(pRes.data);
      setMembers(mRes.data);
      setBranches(bRes.data);
      const activeList = pRes.data.filter((p) => p.status === 'active');
      if (bRes.data[0]) {
        setAssignForm((f) => ({ ...f, branchId: f.branchId || bRes.data[0]!.id }));
      }
      setAssignForm((f) => {
        const stillValid = activeList.some((p) => p.id === f.planId);
        return {
          ...f,
          planId: stillValid ? f.planId : (activeList[0]?.id ?? ''),
        };
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMemberHistory = async (memberId: string) => {
    setSelectedMemberId(memberId);
    if (!memberId) {
      setHistory([]);
      return;
    }
    try {
      const res = await apiRequest<{ data: MemberMembershipDto[] }>(
        `/memberships/member/${memberId}`,
      );
      setHistory(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load member history');
    }
  };

  const handleCreatePlan = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/plans', {
        method: 'POST',
        body: JSON.stringify({
          name: planForm.name,
          durationType: planForm.durationType,
          durationDays: planForm.durationType === 'custom' ? Number(planForm.durationDays) : null,
          priceCentavos: Math.round(Number(planForm.pricePesos) * 100),
          graceDays: Number(planForm.graceDays),
          branchAccessScope: planForm.branchAccessScope,
          branchIds: planForm.branchAccessScope === 'selected' ? planForm.branchIds : [],
          freezeAllowed: planForm.freezeAllowed,
        }),
      });
      showToast('Membership plan created', 'success');
      setPlanForm((f) => ({ ...f, name: '', branchIds: [] }));
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to create plan');
    }
  };

  const openEditPlan = (plan: MembershipPlanDto) => {
    setError('');
    setEditingPlan(plan);
    setEditForm({
      name: plan.name,
      durationType: plan.durationType,
      durationDays: String(plan.durationDays ?? 30),
      pricePesos: String(plan.priceCentavos / 100),
      graceDays: String(plan.graceDays),
      branchAccessScope: plan.branchAccessScope,
      branchIds: plan.branchIds ?? [],
      freezeAllowed: plan.freezeAllowed,
    });
  };

  const requestEditSaveConfirm = (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    setConfirmEditSaveOpen(true);
  };

  const executeEditSave = async () => {
    if (!editingPlan) return;
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/plans/${editingPlan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          durationType: editForm.durationType,
          durationDays: editForm.durationType === 'custom' ? Number(editForm.durationDays) : null,
          priceCentavos: Math.round(Number(editForm.pricePesos) * 100),
          graceDays: Number(editForm.graceDays),
          branchAccessScope: editForm.branchAccessScope,
          branchIds: editForm.branchAccessScope === 'selected' ? editForm.branchIds : [],
          freezeAllowed: editForm.freezeAllowed,
        }),
      });
      showToast(`Plan "${editForm.name.trim()}" updated`, 'success');
      setConfirmEditSaveOpen(false);
      setEditingPlan(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update plan');
      setConfirmEditSaveOpen(false);
    } finally {
      setBusyAction(false);
    }
  };

  const executeDeletePlan = async () => {
    if (!deletePlanTarget) return;
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/plans/${deletePlanTarget.id}`, { method: 'DELETE' });
      showToast(`Plan "${deletePlanTarget.name}" removed from active plans`, 'info');
      setDeletePlanTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to delete plan');
      setDeletePlanTarget(null);
    } finally {
      setBusyAction(false);
    }
  };

  const executeRestorePlan = async () => {
    if (!restorePlanTarget) return;
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/plans/${restorePlanTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'active' }),
      });
      showToast(`Plan "${restorePlanTarget.name}" restored`, 'success');
      setRestorePlanTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to restore plan');
      setRestorePlanTarget(null);
    } finally {
      setBusyAction(false);
    }
  };

  const requestAssignConfirm = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId) return;
    // Detect overlapping active/frozen/pending membership immediately & show restriction/renew modal
    const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    const existingActive = history.find(
      (h) =>
        (h.status === 'active' || h.status === 'frozen' || h.status === 'pending') &&
        h.currentEndDate >= todayIso,
    );
    if (existingActive) {
      setDuplicateConflict({
        existingMembershipId: existingActive.id,
        planName: existingActive.planName,
        startDate: existingActive.startDate,
        endDate: existingActive.currentEndDate,
        status: existingActive.status,
      });
      return;
    }
    setConfirmAssignOpen(true);
  };

  const executeRenewInstead = async () => {
    if (!duplicateConflict || !selectedMemberId) return;
    setError('');
    setBusyAction(true);
    try {
      const res = await apiRequest<{
        data: {
          startDate: string;
          endDate: string;
          replayed: boolean;
          paymentStatus?: string | null;
          cancelledOldReminders?: number;
        };
      }>('/subscription-monitoring/renew', {
        method: 'POST',
        body: JSON.stringify({
          previousMembershipId: duplicateConflict.existingMembershipId,
          planId: assignForm.planId,
          startMode: 'early_extend',
          paymentArrangement: 'prepaid',
          paymentMethod: assignForm.paymentMethod,
          ...(assignForm.externalReference.trim()
            ? { externalReference: assignForm.externalReference.trim() }
            : {}),
          confirmPaymentNow: assignForm.confirmPaymentNow,
        }),
      });
      showToast(
        res.data.replayed
          ? 'This period already has a renewal queued.'
          : res.data.paymentStatus === 'pending'
            ? `Renewed (${res.data.startDate} → ${res.data.endDate}) — payment queued in Payments & Finance.`
            : `Renewed (${res.data.startDate} → ${res.data.endDate}) and payment confirmed.`,
        'success',
      );
      setAssignForm((prev) => ({ ...prev, externalReference: '', confirmPaymentNow: false }));
      setDuplicateConflict(null);
      await loadMemberHistory(selectedMemberId);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to renew membership');
    } finally {
      setBusyAction(false);
    }
  };

  const executeAssign = async () => {
    if (!selectedMemberId) return;
    setError('');
    setBusyAction(true);
    try {
      const res = await apiRequest<{ data: { paymentId?: string | null; paymentStatus?: string | null } }>(
        `/memberships/member/${selectedMemberId}`,
        {
          method: 'POST',
          body: JSON.stringify({
            branchId: assignForm.branchId,
            planId: assignForm.planId,
            ...(assignForm.startDate ? { startDate: assignForm.startDate } : {}),
            paymentMethod: assignForm.paymentMethod,
            ...(assignForm.externalReference.trim() ? { externalReference: assignForm.externalReference.trim() } : {}),
            confirmPaymentNow: assignForm.confirmPaymentNow,
          }),
        },
      );
      showToast(
        res.data.paymentStatus === 'pending'
          ? 'Membership queued — payment added to Payments & Finance (awaiting confirmation).'
          : res.data.paymentStatus === 'confirmed'
            ? 'Membership active — payment confirmed & recorded in Payments & Finance.'
            : 'Membership assigned',
        'success',
      );
      setAssignForm((prev) => ({ ...prev, externalReference: '', confirmPaymentNow: false }));
      setConfirmAssignOpen(false);
      await loadMemberHistory(selectedMemberId);
      await load();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'ACTIVE_MEMBERSHIP_EXISTS') {
        setConfirmAssignOpen(false);
        const byField = (field: string) => err.details?.find((d) => d.field === field)?.issue ?? '';
        const existingId = byField('existingMembershipId');
        if (existingId) {
          setDuplicateConflict({
            existingMembershipId: existingId,
            planName: byField('planName') || 'Active Plan',
            startDate: byField('startDate'),
            endDate: byField('endDate'),
            status: byField('lifecycleState') || 'active',
          });
          return;
        }
      }
      setError(err instanceof ApiClientError ? err.message : 'Unable to assign membership');
    } finally {
      setBusyAction(false);
    }
  };

  const handleFreeze = async (e: FormEvent) => {
    e.preventDefault();
    if (!freezeTarget) return;
    setError('');
    try {
      await apiRequest(`/memberships/${freezeTarget.id}/freezes`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: freezeTarget.branchId,
          ...freezeForm,
        }),
      });
      showToast('Membership frozen. Check-in and SMS reminders are paused.', 'info');
      setFreezeTarget(null);
      await loadMemberHistory(selectedMemberId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Freeze failed');
    }
  };

  const handleUnfreeze = async (freezeId: string) => {
    setError('');
    setBusyAction(true);
    try {
      const res = await apiRequest<{ data: { actualFrozenDays: number; newExpiryDate: string } }>(
        `/freezes/${freezeId}/unfreeze`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      showToast(
        `Unfrozen (${res.data.actualFrozenDays} day(s)). New expiry: ${res.data.newExpiryDate}.`,
        'success',
      );
      setUnfreezeTarget(null);
      await loadMemberHistory(selectedMemberId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unfreeze failed');
    } finally {
      setBusyAction(false);
    }
  };

  if (loading) return <LoadingState label="Loading membership plans..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Plans, Memberships & Freezes</h1>
          <p className="page-subtitle">
            6 durations, single/selected/all branch access, configurable freeze policy.
          </p>
        </div>
      </div>

      <ErrorBanner message={error} />

      {isOwner && (
        <form className="card form-grid" onSubmit={handleCreatePlan}>
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Create Membership Plan</h2>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="p-name">Plan Name</label>
              <input
                id="p-name"
                required
                placeholder="e.g., Monthly Unlimited"
                value={planForm.name}
                onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="p-dur">Duration</label>
              <select
                id="p-dur"
                value={planForm.durationType}
                onChange={(e) =>
                  setPlanForm({ ...planForm, durationType: e.target.value as PlanDurationType })
                }
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
                <option value="custom">Custom Days</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="p-price">Price (PHP)</label>
              <input
                id="p-price"
                type="number"
                step="0.01"
                min="0"
                required
                value={planForm.pricePesos}
                onChange={(e) => setPlanForm({ ...planForm, pricePesos: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="p-scope">Branch Access</label>
              <select
                id="p-scope"
                value={planForm.branchAccessScope}
                onChange={(e) =>
                  setPlanForm({
                    ...planForm,
                    branchAccessScope: e.target.value as 'single' | 'selected' | 'all',
                    branchIds: [],
                  })
                }
              >
                <option value="single">Single Branch</option>
                {branches.length > 1 && <option value="selected">Selected Branches</option>}
                <option value="all">All Org Branches</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="p-grace">Grace Days</label>
              <input
                id="p-grace"
                type="number"
                min="0"
                value={planForm.graceDays}
                onChange={(e) => setPlanForm({ ...planForm, graceDays: e.target.value })}
              />
            </div>
            {planForm.durationType === 'custom' && (
              <div className="field">
                <label htmlFor="p-cdays">Custom Days</label>
                <input
                  id="p-cdays"
                  type="number"
                  min="1"
                  value={planForm.durationDays}
                  onChange={(e) => setPlanForm({ ...planForm, durationDays: e.target.value })}
                />
              </div>
            )}
          </div>
          {planForm.branchAccessScope === 'selected' && branches.length > 1 && (
            <div className="field">
              <label>Permitted Branches</label>
              <div className="checkbox-row">
                {branches.map((b) => (
                  <label key={b.id} className="checkbox-item">
                    <input
                      type="checkbox"
                      checked={planForm.branchIds.includes(b.id)}
                      onChange={() =>
                        setPlanForm((f) => ({
                          ...f,
                          branchIds: f.branchIds.includes(b.id)
                            ? f.branchIds.filter((x) => x !== b.id)
                            : [...f.branchIds, b.id],
                        }))
                      }
                    />
                    {b.name} ({b.code})
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="actions-row" style={{ justifyContent: 'space-between' }}>
            <label className="checkbox-item">
              <input
                type="checkbox"
                checked={planForm.freezeAllowed}
                onChange={(e) => setPlanForm({ ...planForm, freezeAllowed: e.target.checked })}
              />
              Allow freeze/hold on this plan
            </label>
            <button type="submit" className="btn btn-primary">
              Create Plan
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="page-header" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Active Plans ({activePlans.length})</h2>
          {isOwner && archivedPlans.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowArchived((s) => !s)}
            >
              {showArchived
                ? 'Hide archived plans'
                : `Show archived plans (${archivedPlans.length})`}
            </button>
          )}
        </div>

        {activePlans.length === 0 ? (
          <EmptyState
            title="No active plans yet"
            description="Owners can create plans above or restore an archived plan."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Duration</th>
                  <th>Price</th>
                  <th>Grace</th>
                  <th>Access</th>
                  <th>Freeze</th>
                  {isOwner && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {activePlans.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>
                      {p.durationType}
                      {p.durationDays ? ` (${p.durationDays}d)` : ''}
                    </td>
                    <td className="tabular-nums">{formatCentavos(p.priceCentavos, p.currencyCode)}</td>
                    <td className="tabular-nums">{p.graceDays}d</td>
                    <td style={{ textTransform: 'capitalize' }}>{p.branchAccessScope}</td>
                    <td>
                      <StatusChip
                        tone={p.freezeAllowed ? 'success' : 'neutral'}
                        label={p.freezeAllowed ? 'Allowed' : 'No'}
                      />
                    </td>
                    {isOwner && (
                      <td>
                        <div className="actions-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditPlan(p)}
                          >
                            <Pencil size={13} aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setDeletePlanTarget(p)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {isOwner && showArchived && archivedPlans.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: '0.94rem', color: 'var(--slate-600)' }}>
              Archived Plans (preserved for historical memberships)
            </h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Duration</th>
                    <th>Price</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {archivedPlans.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td style={{ textTransform: 'capitalize' }}>
                        {p.durationType}
                        {p.durationDays ? ` (${p.durationDays}d)` : ''}
                      </td>
                      <td className="tabular-nums">
                        {formatCentavos(p.priceCentavos, p.currencyCode)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setRestorePlanTarget(p)}
                        >
                          <ArchiveRestore size={13} aria-hidden="true" />
                          <span>Restore</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="card form-grid">
        <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Assign Plan & Manage Member Freezes</h2>
        <div className="field">
          <label htmlFor="sel-mem">Select Member</label>
          <select
            id="sel-mem"
            value={selectedMemberId}
            onChange={(e) => loadMemberHistory(e.target.value)}
            disabled={members.length === 0}
          >
            <option value="">
              {members.length === 0
                ? '-- No members yet: register one in Members & ID --'
                : '-- Choose a member --'}
            </option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} ({m.gymId})
              </option>
            ))}
          </select>
        </div>

        {selectedMemberId && (
          <>
            {activePlans.length === 0 && (
              <div className="alert alert-info" style={{ marginBottom: 0 }}>
                {isOwner
                  ? 'No active membership plans exist yet. Use the "Create Membership Plan" form above to add your first plan, then it will appear in the Plan dropdown.'
                  : 'No active membership plans exist yet. Ask the Organization Owner to create a plan first.'}
              </div>
            )}
            <form className="grid-2" onSubmit={requestAssignConfirm}>
              <div className="field">
                <label htmlFor="assign-br">Branch</label>
                <select
                  id="assign-br"
                  value={assignForm.branchId}
                  onChange={(e) => setAssignForm({ ...assignForm, branchId: e.target.value })}
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="assign-plan">Plan</label>
                <select
                  id="assign-plan"
                  value={assignForm.planId}
                  disabled={activePlans.length === 0}
                  onChange={(e) => setAssignForm({ ...assignForm, planId: e.target.value })}
                >
                  {activePlans.length === 0 ? (
                    <option value="">-- No active plans yet: create a plan above first --</option>
                  ) : (
                    activePlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.durationType}
                        {p.durationDays ? ` ${p.durationDays}d` : ''} ·{' '}
                        {formatCentavos(p.priceCentavos, p.currencyCode)})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="field">
                <label htmlFor="assign-start">Start Date (optional, defaults to today)</label>
                <input
                  id="assign-start"
                  type="date"
                  value={assignForm.startDate}
                  onChange={(e) => setAssignForm({ ...assignForm, startDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="assign-method">Payment Method</label>
                <select
                  id="assign-method"
                  value={assignForm.paymentMethod}
                  onChange={(e) =>
                    setAssignForm({
                      ...assignForm,
                      paymentMethod: e.target.value as 'cash' | 'gcash' | 'bank_transfer' | 'other_manual',
                    })
                  }
                >
                  <option value="cash">Cash</option>
                  <option value="gcash">GCash (Manual / Pending)</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="other_manual">QR Ph / Other</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="assign-ref">Payment Reference # (optional)</label>
                <input
                  id="assign-ref"
                  type="text"
                  placeholder="e.g. GCash / Bank / QR Ph ref"
                  value={assignForm.externalReference}
                  onChange={(e) => setAssignForm({ ...assignForm, externalReference: e.target.value })}
                />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end', gap: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={assignForm.confirmPaymentNow}
                    onChange={(e) => setAssignForm({ ...assignForm, confirmPaymentNow: e.target.checked })}
                  />
                  <span>Funds already received (confirm in Finance now)</span>
                </label>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={activePlans.length === 0 || !assignForm.planId || !assignForm.branchId}
                >
                  Assign / Renew
                </button>
              </div>
            </form>

            {history.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Plan</th>
                      <th>Period</th>
                      <th>Frozen Days</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.id}>
                        <td>{h.planName}</td>
                        <td>
                          {h.startDate} → {h.currentEndDate}
                        </td>
                        <td>{h.totalFrozenDays}</td>
                        <td>
                          <StatusChip
                            tone={
                              h.status === 'active'
                                ? 'success'
                                : h.status === 'frozen'
                                  ? 'warning'
                                  : 'danger'
                            }
                            label={h.status}
                          />
                        </td>
                        <td>
                          {isManagerOrOwner && h.status === 'active' && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setFreezeTarget(h)}
                            >
                              Freeze
                            </button>
                          )}
                          {isManagerOrOwner && h.status === 'frozen' && h.activeFreezeId && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => setUnfreezeTarget(h)}
                            >
                              Unfreeze
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Edit Membership Plan Modal */}
      {editingPlan && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Membership Plan"
        >
          <form className="modal-card form-grid" style={{ maxWidth: 520 }} onSubmit={requestEditSaveConfirm}>
            <h2 style={{ margin: 0, fontSize: '1.14rem' }}>Edit Plan: {editingPlan.name}</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="ep-name">Plan Name</label>
                <input
                  id="ep-name"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="ep-dur">Duration</label>
                <select
                  id="ep-dur"
                  value={editForm.durationType}
                  onChange={(e) =>
                    setEditForm({ ...editForm, durationType: e.target.value as PlanDurationType })
                  }
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                  <option value="custom">Custom Days</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="ep-price">Price ({editingPlan.currencyCode})</label>
                <input
                  id="ep-price"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={editForm.pricePesos}
                  onChange={(e) => setEditForm({ ...editForm, pricePesos: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="ep-grace">Grace Days</label>
                <input
                  id="ep-grace"
                  type="number"
                  min="0"
                  required
                  value={editForm.graceDays}
                  onChange={(e) => setEditForm({ ...editForm, graceDays: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="ep-scope">Branch Access</label>
                <select
                  id="ep-scope"
                  value={editForm.branchAccessScope}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      branchAccessScope: e.target.value as 'single' | 'selected' | 'all',
                      branchIds: e.target.value === 'selected' ? editForm.branchIds : [],
                    })
                  }
                >
                  <option value="single">Single Branch</option>
                  {branches.length > 1 && <option value="selected">Selected Branches</option>}
                  <option value="all">All Org Branches</option>
                </select>
              </div>
              {editForm.durationType === 'custom' && (
                <div className="field">
                  <label htmlFor="ep-cdays">Custom Days</label>
                  <input
                    id="ep-cdays"
                    type="number"
                    min="1"
                    required
                    value={editForm.durationDays}
                    onChange={(e) => setEditForm({ ...editForm, durationDays: e.target.value })}
                  />
                </div>
              )}
            </div>

            {editForm.branchAccessScope === 'selected' && branches.length > 1 && (
              <div className="field">
                <label>Permitted Branches</label>
                <div className="checkbox-row">
                  {branches.map((b) => (
                    <label key={b.id} className="checkbox-item">
                      <input
                        type="checkbox"
                        checked={editForm.branchIds.includes(b.id)}
                        onChange={() =>
                          setEditForm((f) => ({
                            ...f,
                            branchIds: f.branchIds.includes(b.id)
                              ? f.branchIds.filter((x) => x !== b.id)
                              : [...f.branchIds, b.id],
                          }))
                        }
                      />
                      {b.name} ({b.code})
                    </label>
                  ))}
                </div>
              </div>
            )}

            <label className="checkbox-item">
              <input
                type="checkbox"
                checked={editForm.freezeAllowed}
                onChange={(e) => setEditForm({ ...editForm, freezeAllowed: e.target.checked })}
              />
              Allow freeze/hold on this plan
            </label>

            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingPlan(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Freeze Modal */}
      {freezeTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <form className="modal-card form-grid" onSubmit={handleFreeze}>
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Freeze {freezeTarget.planName}</h2>
            <div className="field">
              <label>Start Date</label>
              <input
                type="date"
                required
                value={freezeForm.startDate}
                onChange={(e) => setFreezeForm({ ...freezeForm, startDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Planned End Date</label>
              <input
                type="date"
                required
                value={freezeForm.plannedEndDate}
                onChange={(e) => setFreezeForm({ ...freezeForm, plannedEndDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Reason</label>
              <input
                required
                minLength={3}
                value={freezeForm.reason}
                onChange={(e) => setFreezeForm({ ...freezeForm, reason: e.target.value })}
              />
            </div>
            {isOwner && (
              <label className="checkbox-item">
                <input
                  type="checkbox"
                  checked={freezeForm.isBackdated}
                  onChange={(e) => setFreezeForm({ ...freezeForm, isBackdated: e.target.checked })}
                />
                Approve back-dated freeze (Owner only)
              </label>
            )}
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setFreezeTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Confirm Freeze
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmEditSaveOpen}
        title="Save Plan Changes?"
        description={`Update "${editingPlan?.name ?? ''}" to "${editForm.name.trim()}" (${editForm.durationType}, PHP ${Number(editForm.pricePesos || 0).toFixed(2)})? Changes apply immediately to new assignments and the member kiosk QR.`}
        confirmLabel="Save Changes"
        busy={busyAction}
        onConfirm={() => void executeEditSave()}
        onCancel={() => setConfirmEditSaveOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deletePlanTarget)}
        title="Delete Membership Plan?"
        description={`Remove "${deletePlanTarget?.name ?? ''}" from active plans and the member kiosk QR? Existing member subscriptions using this plan are preserved safely, and you can restore it anytime under archived plans.`}
        confirmLabel="Delete Plan"
        danger
        busy={busyAction}
        onConfirm={() => void executeDeletePlan()}
        onCancel={() => setDeletePlanTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(restorePlanTarget)}
        title="Restore Membership Plan?"
        description={`Restore "${restorePlanTarget?.name ?? ''}" to active plans and make it selectable again in Assignments and the member kiosk QR?`}
        confirmLabel="Restore Plan"
        busy={busyAction}
        onConfirm={() => void executeRestorePlan()}
        onCancel={() => setRestorePlanTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(duplicateConflict)}
        title="Active Subscription Already Exists"
        description={
          duplicateConflict
            ? `${members.find((m) => m.id === selectedMemberId)?.fullName ?? 'This member'} already has an active ${duplicateConflict.planName} plan (${duplicateConflict.startDate} → ${duplicateConflict.endDate}). Assigning a second plan would create a duplicate. Would you like to renew & extend after the current expiry instead? Payment details will be sent to Payments & Finance.`
            : ''
        }
        confirmLabel="Renew & Extend Instead"
        busy={busyAction}
        onConfirm={() => void executeRenewInstead()}
        onCancel={() => setDuplicateConflict(null)}
      />

      <ConfirmDialog
        open={confirmAssignOpen}
        title="Assign / Renew Membership?"
        description={`Assign "${activePlans.find((p) => p.id === assignForm.planId)?.name ?? 'selected plan'}" to ${members.find((m) => m.id === selectedMemberId)?.fullName ?? 'member'} starting ${assignForm.startDate || 'today'}?`}
        confirmLabel="Assign Plan"
        busy={busyAction}
        onConfirm={() => void executeAssign()}
        onCancel={() => setConfirmAssignOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(unfreezeTarget?.activeFreezeId)}
        title="Unfreeze Membership?"
        description={`End the active hold on "${unfreezeTarget?.planName ?? ''}" and extend the expiry date by the actual frozen days?`}
        confirmLabel="Unfreeze Now"
        busy={busyAction}
        onConfirm={() =>
          unfreezeTarget?.activeFreezeId && void handleUnfreeze(unfreezeTarget.activeFreezeId)
        }
        onCancel={() => setUnfreezeTarget(null)}
      />
    </div>
  );
}
