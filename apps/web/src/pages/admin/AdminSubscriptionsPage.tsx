import type {
  OrganizationSubscriptionDto,
  SubscriptionPlanDto,
  SubscriptionStatus,
} from '@gympulse/shared';
import { CreditCard, Plus, Save } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatMoney(centavos: number | null, currency: string): string {
  if (centavos === null) return 'TBD (unpriced)';
  return `${currency} ${(centavos / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusTone(status: SubscriptionStatus): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'trialing') return 'info';
  if (status === 'grace' || status === 'past_due') return 'warning';
  if (status === 'expired' || status === 'cancelled') return 'danger';
  return 'neutral';
}

export function AdminSubscriptionsPage() {
  const { showToast } = useToast();
  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [orgSubs, setOrgSubs] = useState<OrganizationSubscriptionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Plan form
  const [planCode, setPlanCode] = useState('local');
  const [planName, setPlanName] = useState('Local');
  const [planDesc, setPlanDesc] = useState('');
  const [monthlyPrice, setMonthlyPrice] = useState('');
  const [annualPrice, setAnnualPrice] = useState('');
  const [maxBranches, setMaxBranches] = useState('');
  const [maxStaff, setMaxStaff] = useState('');
  const [maxStorageMb, setMaxStorageMb] = useState('');
  const [maxMembers, setMaxMembers] = useState('');
  const [extraBranchPrice, setExtraBranchPrice] = useState('');
  const [analyticsTier, setAnalyticsTier] = useState<'basic' | 'standard' | 'advanced' | 'enterprise'>('standard');
  const [supportLevel, setSupportLevel] = useState<'community' | 'standard' | 'priority' | 'dedicated'>('standard');
  const [trialDays, setTrialDays] = useState('30');
  const [planStatus, setPlanStatus] = useState<'active' | 'archived'>('active');
  const [planReason, setPlanReason] = useState('');
  const [confirmPlanSave, setConfirmPlanSave] = useState(false);

  // Assign subscription state
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [assignPlanId, setAssignPlanId] = useState('');
  const [assignStatus, setAssignStatus] = useState<SubscriptionStatus>('trialing');
  const [assignPeriod, setAssignPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [overrideBranches, setOverrideBranches] = useState('');
  const [overrideStaff, setOverrideStaff] = useState('');
  const [overrideStorage, setOverrideStorage] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [confirmAssign, setConfirmAssign] = useState(false);

  // Billing record form
  const [billOrgId, setBillOrgId] = useState('');
  const [billType, setBillType] = useState<'invoice' | 'payment' | 'credit' | 'failed_payment' | 'adjustment'>('invoice');
  const [billAmount, setBillAmount] = useState('0');
  const [billStatus, setBillStatus] = useState<'pending' | 'paid' | 'failed' | 'voided'>('pending');
  const [billRef, setBillRef] = useState('');
  const [billNotes, setBillNotes] = useState('');
  const [confirmBilling, setConfirmBilling] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [plansRes, orgsRes] = await Promise.all([
        apiRequest<{ data: SubscriptionPlanDto[] }>('/admin/subscriptions/plans'),
        apiRequest<{ data: OrganizationSubscriptionDto[] }>('/admin/subscriptions/organizations'),
      ]);
      setPlans(plansRes.data);
      setOrgSubs(orgsRes.data);
      if (orgsRes.data.length > 0 && !selectedOrgId) {
        setSelectedOrgId(orgsRes.data[0]!.organizationId);
        setBillOrgId(orgsRes.data[0]!.organizationId);
        setAssignPlanId(orgsRes.data[0]!.plan.id);
        setAssignStatus(orgsRes.data[0]!.status);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load subscription data');
    } finally {
      setLoading(false);
    }
  }, [selectedOrgId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const populatePlan = (p: SubscriptionPlanDto) => {
    setPlanCode(p.code);
    setPlanName(p.name);
    setPlanDesc(p.description ?? '');
    setMonthlyPrice(p.monthlyPriceCentavos !== null ? String(p.monthlyPriceCentavos) : '');
    setAnnualPrice(p.annualPriceCentavos !== null ? String(p.annualPriceCentavos) : '');
    setMaxBranches(p.maxBranches !== null ? String(p.maxBranches) : '');
    setMaxStaff(p.maxStaff !== null ? String(p.maxStaff) : '');
    setMaxStorageMb(p.maxStorageMb !== null ? String(p.maxStorageMb) : '');
    setMaxMembers(p.maxMembers !== null ? String(p.maxMembers) : '');
    setExtraBranchPrice(p.additionalBranchPriceCentavos !== null ? String(p.additionalBranchPriceCentavos) : '');
    setAnalyticsTier((p.analyticsTier as typeof analyticsTier) || 'standard');
    setSupportLevel((p.supportLevel as typeof supportLevel) || 'standard');
    setTrialDays(String(p.trialDays));
    setPlanStatus(p.status === 'archived' ? 'archived' : 'active');
  };

  const handleSavePlan = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/subscriptions/plans', {
        method: 'POST',
        body: JSON.stringify({
          code: planCode.trim(),
          name: planName.trim(),
          description: planDesc.trim() || null,
          monthlyPriceCentavos: monthlyPrice.trim() === '' ? null : Number(monthlyPrice),
          annualPriceCentavos: annualPrice.trim() === '' ? null : Number(annualPrice),
          currencyCode: 'PHP',
          maxBranches: maxBranches.trim() === '' ? null : Number(maxBranches),
          maxStaff: maxStaff.trim() === '' ? null : Number(maxStaff),
          maxStorageMb: maxStorageMb.trim() === '' ? null : Number(maxStorageMb),
          maxMembers: maxMembers.trim() === '' ? null : Number(maxMembers),
          additionalBranchPriceCentavos: extraBranchPrice.trim() === '' ? null : Number(extraBranchPrice),
          analyticsTier,
          supportLevel,
          grandfatherExisting: true,
          entitlements: {},
          trialDays: Number(trialDays) || 30,
          status: planStatus,
          reason: planReason.trim(),
        }),
      });
      showToast(`Updated plan "${planCode}".`, 'success');
      setPlanReason('');
      setConfirmPlanSave(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save plan');
      setConfirmPlanSave(false);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSub = async () => {
    if (!selectedOrgId || !assignPlanId) return;
    setBusy(true);
    setError('');
    try {
      const overrideQuotas: Record<string, number | null> = {};
      if (overrideBranches.trim() !== '') overrideQuotas.maxBranches = Number(overrideBranches);
      if (overrideStaff.trim() !== '') overrideQuotas.maxStaff = Number(overrideStaff);
      if (overrideStorage.trim() !== '') overrideQuotas.maxStorageMb = Number(overrideStorage);

      await apiRequest(`/admin/subscriptions/organizations/${selectedOrgId}`, {
        method: 'PUT',
        body: JSON.stringify({
          planId: assignPlanId,
          status: assignStatus,
          billingPeriod: assignPeriod,
          autoRenew: false,
          overrideQuotas: Object.keys(overrideQuotas).length > 0 ? overrideQuotas : undefined,
          reason: assignReason.trim(),
        }),
      });
      showToast('Organization entitlements & quotas saved.', 'success');
      setAssignReason('');
      setConfirmAssign(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update organization subscription');
      setConfirmAssign(false);
    } finally {
      setBusy(false);
    }
  };

  const handleRecordBilling = async () => {
    if (!billOrgId) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/subscriptions/organizations/${billOrgId}/billing`, {
        method: 'POST',
        body: JSON.stringify({
          recordType: billType,
          amountCentavos: Number(billAmount),
          currencyCode: 'PHP',
          status: billStatus,
          externalRef: billRef.trim() || null,
          notes: billNotes.trim() || null,
        }),
      });
      showToast('Billing record saved under manual_placeholder provider.', 'success');
      setBillRef('');
      setBillNotes('');
      setConfirmBilling(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record billing entry');
      setConfirmBilling(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading && plans.length === 0) return <LoadingState label="Loading subscription controls..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Subscription Plans & Billing</h1>
          <p className="page-subtitle">
            Configurable SaaS plans, branch/staff/storage quotas, and manual billing records. Commercial prices remain unfinalized (NULL = TBD).
          </p>
        </div>
        <StatusChip tone="info" icon={CreditCard} label="Org-level Billing" />
      </div>

      <ErrorBanner message={error} />

      <div className="card" style={{ marginBottom: 18 }}>
        <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Configured Plans ({plans.length})</h2>
        {plans.length === 0 ? (
          <EmptyState icon={CreditCard} title="No plans found" description="Create a subscription plan below." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Monthly</th>
                  <th>Annual</th>
                  <th>Branches</th>
                  <th>Staff</th>
                  <th>Storage (MB)</th>
                  <th>Trial</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td><code>{p.code}</code></td>
                    <td>
                      <strong>{p.name}</strong>
                      {p.isProposedDefault && (
                        <span style={{ marginLeft: 6, fontSize: '0.72rem', color: 'var(--slate-500)' }}>(proposed)</span>
                      )}
                    </td>
                    <td>{formatMoney(p.monthlyPriceCentavos, p.currencyCode)}</td>
                    <td>{formatMoney(p.annualPriceCentavos, p.currencyCode)}</td>
                    <td>{p.maxBranches ?? 'Unlimited'}</td>
                    <td>{p.maxStaff ?? 'Unlimited'}</td>
                    <td>{p.maxStorageMb ?? 'Unlimited'}</td>
                    <td>{p.trialDays}d</td>
                    <td><StatusChip tone={p.status === 'active' ? 'success' : 'neutral'} label={p.status} /></td>
                    <td>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => populatePlan(p)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <form
          className="card"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (planReason.trim().length < 10) {
              setError('Please enter at least 10 characters for the plan update reason.');
              return;
            }
            setConfirmPlanSave(true);
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Save size={16} aria-hidden="true" /> Upsert Subscription Plan
          </h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="plan-code">Code</label>
              <input id="plan-code" value={planCode} onChange={(e) => setPlanCode(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="plan-name">Name</label>
              <input id="plan-name" value={planName} onChange={(e) => setPlanName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="plan-monthly">Monthly (centavos, blank = TBD)</label>
              <input id="plan-monthly" type="number" min="0" value={monthlyPrice} onChange={(e) => setMonthlyPrice(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-annual">Annual (centavos, blank = TBD)</label>
              <input id="plan-annual" type="number" min="0" value={annualPrice} onChange={(e) => setAnnualPrice(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-branches">Max Branches (blank = unlimited)</label>
              <input id="plan-branches" type="number" min="1" value={maxBranches} onChange={(e) => setMaxBranches(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-staff">Max Staff (blank = unlimited)</label>
              <input id="plan-staff" type="number" min="1" value={maxStaff} onChange={(e) => setMaxStaff(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-storage">Max Storage MB</label>
              <input id="plan-storage" type="number" min="10" value={maxStorageMb} onChange={(e) => setMaxStorageMb(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-members">Max Members (blank = unlimited)</label>
              <input id="plan-members" type="number" min="1" value={maxMembers} onChange={(e) => setMaxMembers(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="plan-extra-branch">Extra Branch Price (centavos)</label>
              <input id="plan-extra-branch" type="number" min="0" value={extraBranchPrice} onChange={(e) => setExtraBranchPrice(e.target.value)} placeholder="TBD" />
            </div>
            <div className="field">
              <label htmlFor="plan-analytics">Analytics Tier</label>
              <select id="plan-analytics" value={analyticsTier} onChange={(e) => setAnalyticsTier(e.target.value as typeof analyticsTier)}>
                <option value="basic">Basic</option>
                <option value="standard">Standard</option>
                <option value="advanced">Advanced</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="plan-support">Support Level</label>
              <select id="plan-support" value={supportLevel} onChange={(e) => setSupportLevel(e.target.value as typeof supportLevel)}>
                <option value="community">Community</option>
                <option value="standard">Standard</option>
                <option value="priority">Priority</option>
                <option value="dedicated">Dedicated</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="plan-trial">Trial Days</label>
              <input id="plan-trial" type="number" min="0" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="plan-desc">Description</label>
            <input id="plan-desc" value={planDesc} onChange={(e) => setPlanDesc(e.target.value)} />
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="plan-status">Status</label>
            <select id="plan-status" value={planStatus} onChange={(e) => setPlanStatus(e.target.value as 'active' | 'archived')}>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="plan-reason">Audit Reason (min 10 chars)</label>
            <input id="plan-reason" value={planReason} onChange={(e) => setPlanReason(e.target.value)} required minLength={10} placeholder="e.g. Set pilot branch quota for Local tier" />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy}>
            Save Plan
          </button>
        </form>

        <form
          className="card"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (assignReason.trim().length < 10) {
              setError('Please enter at least 10 characters for the assignment reason.');
              return;
            }
            setConfirmAssign(true);
          }}
        >
          <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <CreditCard size={16} aria-hidden="true" /> Assign Organization Subscription
          </h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="assign-org">Organization</label>
              <select
                id="assign-org"
                value={selectedOrgId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedOrgId(id);
                  const row = orgSubs.find((o) => o.organizationId === id);
                  if (row) {
                    setAssignPlanId(row.plan.id);
                    setAssignStatus(row.status);
                    setAssignPeriod(row.billingPeriod);
                  }
                }}
              >
                {orgSubs.map((o) => (
                  <option key={o.organizationId} value={o.organizationId}>
                    {o.organizationName ?? o.organizationId.slice(0, 8)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="assign-plan">Plan</label>
              <select id="assign-plan" value={assignPlanId} onChange={(e) => setAssignPlanId(e.target.value)}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="assign-status">Status</label>
              <select id="assign-status" value={assignStatus} onChange={(e) => setAssignStatus(e.target.value as SubscriptionStatus)}>
                <option value="trialing">Trialing</option>
                <option value="active">Active</option>
                <option value="grace">Grace</option>
                <option value="past_due">Past Due</option>
                <option value="expired">Expired (data preserved)</option>
                <option value="cancelled">Cancelled (data preserved)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="assign-period">Billing Period</label>
              <select id="assign-period" value={assignPeriod} onChange={(e) => setAssignPeriod(e.target.value as 'monthly' | 'annual')}>
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="ov-branches">Override Max Branches</label>
              <input id="ov-branches" type="number" min="1" value={overrideBranches} onChange={(e) => setOverrideBranches(e.target.value)} placeholder="Use plan default" />
            </div>
            <div className="field">
              <label htmlFor="ov-staff">Override Max Staff</label>
              <input id="ov-staff" type="number" min="1" value={overrideStaff} onChange={(e) => setOverrideStaff(e.target.value)} placeholder="Use plan default" />
            </div>
            <div className="field">
              <label htmlFor="ov-storage">Override Max Storage MB</label>
              <input id="ov-storage" type="number" min="1" value={overrideStorage} onChange={(e) => setOverrideStorage(e.target.value)} placeholder="Use plan default" />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="assign-reason">Audit Reason (min 10 chars)</label>
            <input id="assign-reason" value={assignReason} onChange={(e) => setAssignReason(e.target.value)} required minLength={10} placeholder="e.g. Approved pilot upgrade override" />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy || !selectedOrgId}>
            Update Subscription
          </button>
        </form>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Organization Subscriptions ({orgSubs.length})</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Organization</th>
                <th>Plan</th>
                <th>Status</th>
                <th>Branches</th>
                <th>Staff</th>
                <th>Storage MB</th>
                <th>Billing Records</th>
              </tr>
            </thead>
            <tbody>
              {orgSubs.map((s) => (
                <tr key={s.organizationId}>
                  <td><strong>{s.organizationName ?? s.organizationId.slice(0, 8)}</strong></td>
                  <td>{s.plan.name} <code>({s.plan.code})</code></td>
                  <td><StatusChip tone={statusTone(s.status)} label={s.status} /></td>
                  <td>{s.usage.branches.used} / {s.usage.branches.limit ?? '∞'}</td>
                  <td>{s.usage.staff.used} / {s.usage.staff.limit ?? '∞'}</td>
                  <td>{s.usage.storageMb.used} / {s.usage.storageMb.limit ?? '∞'}</td>
                  <td>{s.billingRecords.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <form
        className="card"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setConfirmBilling(true);
        }}
      >
        <h2 style={{ marginTop: 0, fontSize: '1.04rem', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Plus size={16} aria-hidden="true" /> Record Manual Billing Entry (Placeholder Provider)
        </h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="bill-org">Organization</label>
            <select id="bill-org" value={billOrgId} onChange={(e) => setBillOrgId(e.target.value)}>
              {orgSubs.map((o) => (
                <option key={o.organizationId} value={o.organizationId}>{o.organizationName ?? o.organizationId.slice(0, 8)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bill-type">Type</label>
            <select id="bill-type" value={billType} onChange={(e) => setBillType(e.target.value as typeof billType)}>
              <option value="invoice">Invoice</option>
              <option value="payment">Payment</option>
              <option value="credit">Credit</option>
              <option value="failed_payment">Failed Payment</option>
              <option value="adjustment">Adjustment</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="bill-amount">Amount (centavos)</label>
            <input id="bill-amount" type="number" value={billAmount} onChange={(e) => setBillAmount(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="bill-status">Status</label>
            <select id="bill-status" value={billStatus} onChange={(e) => setBillStatus(e.target.value as typeof billStatus)}>
              <option value="pending">Pending</option>
              <option value="paid">Paid</option>
              <option value="failed">Failed</option>
              <option value="voided">Voided</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="bill-ref">External Reference</label>
            <input id="bill-ref" value={billRef} onChange={(e) => setBillRef(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="bill-notes">Notes</label>
            <input id="bill-notes" value={billNotes} onChange={(e) => setBillNotes(e.target.value)} />
          </div>
        </div>
        <button type="submit" className="btn btn-secondary" style={{ marginTop: 12 }} disabled={busy || !billOrgId}>
          Record Billing Entry
        </button>
      </form>

      <ConfirmDialog
        open={confirmPlanSave}
        title="Save subscription plan?"
        description={`Upsert plan "${planName}" (${planCode}) and record an immutable platform audit entry?`}
        confirmLabel="Save Plan"
        busy={busy}
        onConfirm={() => void handleSavePlan()}
        onCancel={() => setConfirmPlanSave(false)}
      />

      <ConfirmDialog
        open={confirmAssign}
        title="Update organization subscription?"
        description="This immediately updates backend quota and entitlement enforcement for the selected organization. Tenant data is preserved on expired/cancelled status."
        confirmLabel="Apply Changes"
        busy={busy}
        onConfirm={() => void handleAssignSub()}
        onCancel={() => setConfirmAssign(false)}
      />

      <ConfirmDialog
        open={confirmBilling}
        title="Record manual billing entry?"
        description={`Log a ${billType} of ${billAmount} centavos (${billStatus}) under manual_placeholder? No live gateway charge occurs.`}
        confirmLabel="Record Entry"
        busy={busy}
        onConfirm={() => void handleRecordBilling()}
        onCancel={() => setConfirmBilling(false)}
      />
    </div>
  );
}
