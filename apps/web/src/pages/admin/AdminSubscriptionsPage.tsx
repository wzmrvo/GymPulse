import {
  calculateSubscriptionQuote,
  formatCentavos,
  type OrganizationSubscriptionDto,
  type SubscriptionAddonDto,
  type SubscriptionDiscountDto,
  type SubscriptionPlanDto,
  type SubscriptionStatus,
} from '@gympulse/shared';
import { Archive, CheckCircle2, CreditCard, Eye, Plus, RotateCcw, Save, Tag } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatMoney(centavos: number | null, currency: string): string {
  if (centavos === null) return 'TBD (unpriced)';
  return formatCentavos(centavos, currency);
}

function statusTone(status: SubscriptionStatus): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'trialing' || status === 'preview') return 'info';
  if (status === 'pending_payment' || status === 'grace' || status === 'past_due') return 'warning';
  if (status === 'expired' || status === 'cancelled' || status === 'suspended') return 'danger';
  return 'neutral';
}

const MATRIX_FEATURES: Array<[string, string]> = [
  ['core_operations', 'Core Ops (Members, QR, Payments, Digital ID)'],
  ['csv_export', 'CSV Export & Post-Expiry Retention'],
  ['public_profile', 'Public Gym Profile & Learning Center'],
  ['value_report_one_number', 'One-Number Value Report'],
  ['multi_branch_dashboard', 'Multi-Branch Dashboard'],
  ['branch_member_transfers', 'Cross-Branch Member Transfers'],
  ['online_payments', 'Online Payments (GCash, Maya, QR Ph)'],
  ['promo_codes', 'Promo Codes'],
  ['winback_automations', 'Win-Back Automations'],
  ['basic_insights', 'Basic GYMPULSE Insights'],
  ['standard_audit_log', 'Standard Audit Log'],
  ['custom_roles', 'Custom Staff Role Profiles'],
  ['advanced_analytics', 'Advanced Insights & Operating Profit'],
  ['brand_governance', 'Brand & Franchise Governance'],
  ['cross_branch_memberships', 'Cross-Branch Memberships'],
  ['api_access', 'API Access'],
];

type TabKey = 'plans' | 'addons' | 'matrix';

export function AdminSubscriptionsPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<TabKey>('plans');
  const [plans, setPlans] = useState<SubscriptionPlanDto[]>([]);
  const [orgSubs, setOrgSubs] = useState<OrganizationSubscriptionDto[]>([]);
  const [addons, setAddons] = useState<SubscriptionAddonDto[]>([]);
  const [discounts, setDiscounts] = useState<SubscriptionDiscountDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Plan form
  const [planCode, setPlanCode] = useState('solo_gym');
  const [planName, setPlanName] = useState('Solo Gym');
  const [planDesc, setPlanDesc] = useState('');
  const [monthlyPrice, setMonthlyPrice] = useState('129000');
  const [annualPrice, setAnnualPrice] = useState('1290000');
  const [includedBranches, setIncludedBranches] = useState('1');
  const [maxBranches, setMaxBranches] = useState('1');
  const [maxStaff, setMaxStaff] = useState('');
  const [maxStorageMb, setMaxStorageMb] = useState('');
  const [maxMembers, setMaxMembers] = useState('');
  const [extraBranchPrice, setExtraBranchPrice] = useState('');
  const [extraBranchAnnualPrice, setExtraBranchAnnualPrice] = useState('');
  const [analyticsTier, setAnalyticsTier] = useState<'basic' | 'standard' | 'advanced' | 'enterprise'>('basic');
  const [supportLevel, setSupportLevel] = useState<'community' | 'standard' | 'priority' | 'dedicated'>('standard');
  const [supportSlaLabel, setSupportSlaLabel] = useState('Email (2 business days)');
  const [smsMonthlyAllowance, setSmsMonthlyAllowance] = useState('');
  const [maxCustomRoles, setMaxCustomRoles] = useState('');
  const [maxActivePromoCodes, setMaxActivePromoCodes] = useState('');
  const [maxWinbackAutomations, setMaxWinbackAutomations] = useState('');
  const [auditLogRetentionDays, setAuditLogRetentionDays] = useState('');
  const [badgeLabel, setBadgeLabel] = useState('');
  const [badgeColor, setBadgeColor] = useState('#0066FF');
  const [badgePublicVisible, setBadgePublicVisible] = useState(false);
  const [displayOrder, setDisplayOrder] = useState('10');
  const [isPrimaryTier, setIsPrimaryTier] = useState(false);
  const [pricingStatus, setPricingStatus] = useState<'provisional' | 'approved'>('provisional');
  const [trialDays, setTrialDays] = useState('30');
  const [planStatus, setPlanStatus] = useState<'active' | 'archived'>('active');
  const [planEntitlements, setPlanEntitlements] = useState<Record<string, boolean>>({});
  const [planReason, setPlanReason] = useState('');
  const [confirmPlanSave, setConfirmPlanSave] = useState(false);

  // Archive/activate toggle confirmation
  const [statusToggleTarget, setStatusToggleTarget] = useState<{ plan: SubscriptionPlanDto; nextStatus: 'active' | 'archived' } | null>(null);
  const [statusToggleReason, setStatusToggleReason] = useState('');

  // Assign subscription state
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [assignPlanId, setAssignPlanId] = useState('');
  const [assignStatus, setAssignStatus] = useState<SubscriptionStatus>('trialing');
  const [assignPeriod, setAssignPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [assignBranchCount, setAssignBranchCount] = useState('1');
  const [overrideBranches, setOverrideBranches] = useState('');
  const [overrideStaff, setOverrideStaff] = useState('');
  const [overrideStorage, setOverrideStorage] = useState('');
  const [assignReason, setAssignReason] = useState('');
  const [confirmAssign, setConfirmAssign] = useState(false);

  // Manual Payment Activation Modal
  const [activateTarget, setActivateTarget] = useState<OrganizationSubscriptionDto | null>(null);
  const [actRef, setActRef] = useState('');
  const [actAmount, setActAmount] = useState('0');
  const [actPeriod, setActPeriod] = useState<'monthly' | 'annual'>('annual');
  const [actBranches, setActBranches] = useState('1');
  const [actReason, setActReason] = useState('');

  // Billing record form
  const [billOrgId, setBillOrgId] = useState('');
  const [billType, setBillType] = useState<'invoice' | 'payment' | 'credit' | 'failed_payment' | 'adjustment'>('invoice');
  const [billAmount, setBillAmount] = useState('0');
  const [billStatus, setBillStatus] = useState<'pending' | 'paid' | 'failed' | 'voided'>('pending');
  const [billRef, setBillRef] = useState('');
  const [billNotes, setBillNotes] = useState('');
  const [confirmBilling, setConfirmBilling] = useState(false);

  // Add-on form
  const [addonCode, setAddonCode] = useState('');
  const [addonName, setAddonName] = useState('');
  const [addonDesc, setAddonDesc] = useState('');
  const [addonType, setAddonType] = useState<SubscriptionAddonDto['addonType']>('sms_credits');
  const [addonQty, setAddonQty] = useState('500');
  const [addonPrice, setAddonPrice] = useState('');
  const [addonFreq, setAddonFreq] = useState<SubscriptionAddonDto['billingFrequency']>('one_time');
  const [addonEligibleAnnual, setAddonEligibleAnnual] = useState(false);
  const [addonStatus, setAddonStatus] = useState<'active' | 'archived'>('active');
  const [addonReason, setAddonReason] = useState('');

  // Discount form
  const [discCode, setDiscCode] = useState('');
  const [discName, setDiscName] = useState('');
  const [discType, setDiscType] = useState<'percent' | 'fixed_centavos'>('percent');
  const [discAmount, setDiscAmount] = useState('10');
  const [discMax, setDiscMax] = useState('');
  const [discStatus, setDiscStatus] = useState<'active' | 'archived'>('active');
  const [discReason, setDiscReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [plansRes, orgsRes, addonsRes, discountsRes] = await Promise.all([
        apiRequest<{ data: SubscriptionPlanDto[] }>('/admin/subscriptions/plans'),
        apiRequest<{ data: OrganizationSubscriptionDto[] }>('/admin/subscriptions/organizations'),
        apiRequest<{ data: SubscriptionAddonDto[] }>('/admin/subscriptions/addons'),
        apiRequest<{ data: SubscriptionDiscountDto[] }>('/admin/subscriptions/discounts'),
      ]);
      setPlans(plansRes.data);
      setOrgSubs(orgsRes.data);
      setAddons(addonsRes.data);
      setDiscounts(discountsRes.data);
      if (orgsRes.data.length > 0 && !selectedOrgId) {
        const first = orgsRes.data[0]!;
        setSelectedOrgId(first.organizationId);
        setBillOrgId(first.organizationId);
        setAssignPlanId(first.plan.id);
        setAssignStatus(first.status);
        setAssignPeriod(first.billingPeriod);
        setAssignBranchCount(String(first.selectedBranchCount || 1));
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

  const resetNewPlanForm = () => {
    setPlanCode('');
    setPlanName('');
    setPlanDesc('');
    setMonthlyPrice('');
    setAnnualPrice('');
    setIncludedBranches('1');
    setMaxBranches('');
    setMaxStaff('');
    setMaxStorageMb('1024');
    setMaxMembers('');
    setExtraBranchPrice('');
    setExtraBranchAnnualPrice('');
    setAnalyticsTier('standard');
    setSupportLevel('standard');
    setSupportSlaLabel('');
    setSmsMonthlyAllowance('');
    setMaxCustomRoles('');
    setMaxActivePromoCodes('');
    setMaxWinbackAutomations('');
    setAuditLogRetentionDays('');
    setBadgeLabel('');
    setBadgeColor('#0066FF');
    setBadgePublicVisible(false);
    setDisplayOrder('20');
    setIsPrimaryTier(false);
    setPricingStatus('provisional');
    setTrialDays('30');
    setPlanStatus('active');
    setPlanEntitlements({ core_operations: true, csv_export: true, public_profile: true });
    setPlanReason('');
    document.getElementById('plan-code')?.focus();
  };

  const populatePlan = (p: SubscriptionPlanDto) => {
    setPlanCode(p.code);
    setPlanName(p.name);
    setPlanDesc(p.description ?? '');
    setMonthlyPrice(p.monthlyPriceCentavos !== null ? String(p.monthlyPriceCentavos) : '');
    setAnnualPrice(p.annualPriceCentavos !== null ? String(p.annualPriceCentavos) : '');
    setIncludedBranches(String(p.includedBranches ?? 1));
    setMaxBranches(p.maxBranches !== null ? String(p.maxBranches) : '');
    setMaxStaff(p.maxStaff !== null ? String(p.maxStaff) : '');
    setMaxStorageMb(p.maxStorageMb !== null ? String(p.maxStorageMb) : '');
    setMaxMembers(p.maxMembers !== null ? String(p.maxMembers) : '');
    setExtraBranchPrice(p.additionalBranchPriceCentavos !== null ? String(p.additionalBranchPriceCentavos) : '');
    setExtraBranchAnnualPrice(p.additionalBranchAnnualCentavos !== null ? String(p.additionalBranchAnnualCentavos) : '');
    setAnalyticsTier((p.analyticsTier as typeof analyticsTier) || 'standard');
    setSupportLevel((p.supportLevel as typeof supportLevel) || 'standard');
    setSupportSlaLabel(p.supportSlaLabel ?? '');
    setSmsMonthlyAllowance(p.smsMonthlyAllowance !== null ? String(p.smsMonthlyAllowance) : '');
    setMaxCustomRoles(p.maxCustomRoles !== null ? String(p.maxCustomRoles) : '');
    setMaxActivePromoCodes(p.maxActivePromoCodes !== null ? String(p.maxActivePromoCodes) : '');
    setMaxWinbackAutomations(p.maxWinbackAutomations !== null ? String(p.maxWinbackAutomations) : '');
    setAuditLogRetentionDays(p.auditLogRetentionDays !== null ? String(p.auditLogRetentionDays) : '');
    setBadgeLabel(p.badgeLabel ?? '');
    setBadgeColor(p.badgeColor ?? '#0066FF');
    setBadgePublicVisible(Boolean(p.badgePublicVisible));
    setDisplayOrder(String(p.displayOrder ?? 10));
    setIsPrimaryTier(Boolean(p.isPrimaryTier));
    setPricingStatus(p.pricingStatus ?? 'provisional');
    setTrialDays(String(p.trialDays));
    setPlanStatus(p.status === 'archived' ? 'archived' : 'active');
    setPlanEntitlements({ ...(p.entitlements ?? {}) });
  };

  const openActivateModal = (sub: OrganizationSubscriptionDto) => {
    const quote = calculateSubscriptionQuote({
      monthlyBaseCentavos: sub.plan.monthlyPriceCentavos,
      annualBaseCentavos: sub.plan.annualPriceCentavos,
      includedBranches: sub.plan.includedBranches,
      extraBranchMonthlyCentavos: sub.plan.additionalBranchPriceCentavos,
      extraBranchAnnualCentavos: sub.plan.additionalBranchAnnualCentavos,
      billingPeriod: sub.billingPeriod,
      branchCount: sub.selectedBranchCount || 1,
      currencyCode: sub.plan.currencyCode,
    });
    const pendingBill = sub.billingRecords.find((b) => b.status === 'pending');
    setActivateTarget(sub);
    setActPeriod(sub.billingPeriod);
    setActBranches(String(sub.selectedBranchCount || 1));
    setActAmount(String(quote.totalDueCentavos ?? 0));
    setActRef(pendingBill?.externalRef ?? '');
    setActReason('Manual payment confirmed and verified via finance ledger');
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
          includedBranches: Math.max(1, Number(includedBranches) || 1),
          maxBranches: maxBranches.trim() === '' ? null : Number(maxBranches),
          maxStaff: maxStaff.trim() === '' ? null : Number(maxStaff),
          maxStorageMb: maxStorageMb.trim() === '' ? null : Number(maxStorageMb),
          maxMembers: maxMembers.trim() === '' ? null : Number(maxMembers),
          additionalBranchPriceCentavos: extraBranchPrice.trim() === '' ? null : Number(extraBranchPrice),
          additionalBranchAnnualCentavos: extraBranchAnnualPrice.trim() === '' ? null : Number(extraBranchAnnualPrice),
          analyticsTier,
          supportLevel,
          supportSlaLabel: supportSlaLabel.trim() || null,
          smsMonthlyAllowance: smsMonthlyAllowance.trim() === '' ? null : Number(smsMonthlyAllowance),
          maxCustomRoles: maxCustomRoles.trim() === '' ? null : Number(maxCustomRoles),
          maxActivePromoCodes: maxActivePromoCodes.trim() === '' ? null : Number(maxActivePromoCodes),
          maxWinbackAutomations: maxWinbackAutomations.trim() === '' ? null : Number(maxWinbackAutomations),
          auditLogRetentionDays: auditLogRetentionDays.trim() === '' ? null : Number(auditLogRetentionDays),
          badgeLabel: badgeLabel.trim() || null,
          badgeColor: badgeColor.trim() || '#0066FF',
          badgePublicVisible,
          displayOrder: Math.max(1, Number(displayOrder) || 10),
          isPrimaryTier,
          pricingStatus,
          grandfatherExisting: true,
          entitlements: planEntitlements,
          trialDays: Number(trialDays) || 0,
          status: planStatus,
          reason: planReason.trim(),
        }),
      });
      showToast(`Saved plan "${planCode}".`, 'success');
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

  const handleTogglePlanStatus = async () => {
    if (!statusToggleTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/subscriptions/plans/${statusToggleTarget.plan.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: statusToggleTarget.nextStatus,
          reason: statusToggleReason.trim() || `Changed status to ${statusToggleTarget.nextStatus}`,
        }),
      });
      showToast(`Plan "${statusToggleTarget.plan.code}" marked ${statusToggleTarget.nextStatus}.`, 'success');
      setStatusToggleTarget(null);
      setStatusToggleReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update plan status');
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
          selectedBranchCount: Math.max(1, Number(assignBranchCount) || 1),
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

  const handleActivateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!activateTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/subscriptions/organizations/${activateTarget.organizationId}/activate`, {
        method: 'POST',
        body: JSON.stringify({
          paymentReference: actRef.trim(),
          amountCentavos: Number(actAmount) || 0,
          billingPeriod: actPeriod,
          selectedBranchCount: Math.max(1, Number(actBranches) || 1),
          reason: actReason.trim(),
        }),
      });
      showToast(`Activated ${activateTarget.organizationName ?? 'organization'} with locked pricing snapshot.`, 'success');
      setActivateTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to activate subscription');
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

  const handleSaveAddon = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/subscriptions/addons', {
        method: 'POST',
        body: JSON.stringify({
          code: addonCode.trim(),
          name: addonName.trim(),
          description: addonDesc.trim() || null,
          addonType,
          unitQuantity: Math.max(1, Number(addonQty) || 1),
          monthlyPriceCentavos: addonPrice.trim() === '' ? null : Number(addonPrice),
          currencyCode: 'PHP',
          billingFrequency: addonFreq,
          eligiblePlanCodes: ['solo_gym', 'multi_branch', 'enterprise'],
          annualDiscountEligible: addonEligibleAnnual,
          status: addonStatus,
          reason: addonReason.trim(),
        }),
      });
      showToast(`Saved add-on "${addonCode}".`, 'success');
      setAddonCode('');
      setAddonName('');
      setAddonDesc('');
      setAddonPrice('');
      setAddonReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save add-on');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDiscount = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/subscriptions/discounts', {
        method: 'POST',
        body: JSON.stringify({
          code: discCode.trim().toUpperCase(),
          name: discName.trim(),
          discountType: discType,
          valueAmount: Number(discAmount) || 0,
          maxRedemptions: discMax.trim() === '' ? null : Number(discMax),
          status: discStatus,
          reason: discReason.trim(),
        }),
      });
      showToast(`Saved discount "${discCode.toUpperCase()}".`, 'success');
      setDiscCode('');
      setDiscName('');
      setDiscMax('');
      setDiscReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save discount');
    } finally {
      setBusy(false);
    }
  };

  if (loading && plans.length === 0) return <LoadingState label="Loading subscription controls..." />;

  const activePlans = plans.filter((p) => p.status === 'active');
  const pendingActivationOrgs = orgSubs.filter((s) => s.status === 'pending_payment' || s.status === 'preview');

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Subscription Plans & Control Center</h1>
          <p className="page-subtitle">
            Full Super Admin authority over plans, pricing, add-ons, discounts, entitlements, and manual payment activation.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {pendingActivationOrgs.length > 0 && (
            <StatusChip tone="warning" label={`${pendingActivationOrgs.length} Pending Review`} />
          )}
          <StatusChip tone="info" icon={CreditCard} label="Org-level Billing" />
        </div>
      </div>

      <ErrorBanner message={error} />

      <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
        <button type="button" className={`btn btn-sm ${tab === 'plans' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('plans')}>
          <CreditCard size={14} aria-hidden="true" /> Plans & Organizations
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'addons' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('addons')}>
          <Tag size={14} aria-hidden="true" /> Add-Ons & Discounts
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'matrix' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('matrix')}>
          <Eye size={14} aria-hidden="true" /> Feature Matrix (Preview-as-Plan)
        </button>
      </div>

      {tab === 'plans' && (
        <>
          <div className="card" style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Configured Plans ({plans.length})</h2>
              <button type="button" className="btn btn-primary btn-sm" onClick={resetNewPlanForm}>
                <Plus size={14} aria-hidden="true" /> Add New Plan
              </button>
            </div>
            {plans.length === 0 ? (
              <EmptyState icon={CreditCard} title="No plans found" description="Create a subscription plan below." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name & Badge</th>
                      <th>Monthly</th>
                      <th>Annual (10 mo)</th>
                      <th>Branches</th>
                      <th>Extra Branch</th>
                      <th>Pricing</th>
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
                          {p.isPrimaryTier && (
                            <span style={{ marginLeft: 6, fontSize: '0.7rem', padding: '2px 6px', borderRadius: 99, background: '#e0f2fe', color: '#0369a1' }}>Primary</span>
                          )}
                          {p.badgeLabel && (
                            <div style={{ marginTop: 2, fontSize: '0.72rem', color: p.badgeColor ?? 'var(--slate-600)' }}>
                              Badge: {p.badgeLabel}
                            </div>
                          )}
                        </td>
                        <td>{formatMoney(p.monthlyPriceCentavos, p.currencyCode)}</td>
                        <td>{formatMoney(p.annualPriceCentavos, p.currencyCode)}</td>
                        <td>{p.includedBranches} incl. / {p.maxBranches ?? '∞'} max</td>
                        <td>
                          {p.additionalBranchPriceCentavos !== null
                            ? `${formatMoney(p.additionalBranchPriceCentavos, p.currencyCode)}/mo`
                            : '—'}
                        </td>
                        <td>
                          <StatusChip tone={p.pricingStatus === 'approved' ? 'success' : 'warning'} label={p.pricingStatus} />
                        </td>
                        <td><StatusChip tone={p.status === 'active' ? 'success' : 'neutral'} label={p.status} /></td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} onClick={() => populatePlan(p)}>
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setStatusToggleTarget({ plan: p, nextStatus: p.status === 'active' ? 'archived' : 'active' });
                              setStatusToggleReason(p.status === 'active' ? 'Archived via Super Admin control center' : 'Reactivated via Super Admin control center');
                            }}
                          >
                            {p.status === 'active' ? <><Archive size={13} /> Archive</> : <><RotateCcw size={13} /> Restore</>}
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
                <Save size={16} aria-hidden="true" /> Create / Edit Subscription Plan
              </h2>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="plan-code">Code</label>
                  <input id="plan-code" value={planCode} onChange={(e) => setPlanCode(e.target.value)} required placeholder="e.g. solo_gym or studio_pro" />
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
                  <label htmlFor="plan-annual">Annual (centavos, 10 mo)</label>
                  <input id="plan-annual" type="number" min="0" value={annualPrice} onChange={(e) => setAnnualPrice(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="plan-incl-branches">Included Branches</label>
                  <input id="plan-incl-branches" type="number" min="1" value={includedBranches} onChange={(e) => setIncludedBranches(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="plan-branches">Max Branches (blank = unlimited)</label>
                  <input id="plan-branches" type="number" min="1" value={maxBranches} onChange={(e) => setMaxBranches(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="plan-extra-branch">Extra Branch Monthly (centavos)</label>
                  <input id="plan-extra-branch" type="number" min="0" value={extraBranchPrice} onChange={(e) => setExtraBranchPrice(e.target.value)} placeholder="e.g. 49500" />
                </div>
                <div className="field">
                  <label htmlFor="plan-extra-branch-ann">Extra Branch Annual (centavos)</label>
                  <input id="plan-extra-branch-ann" type="number" min="0" value={extraBranchAnnualPrice} onChange={(e) => setExtraBranchAnnualPrice(e.target.value)} placeholder="e.g. 495000" />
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
                  <label htmlFor="plan-sms">Monthly SMS Allowance</label>
                  <input id="plan-sms" type="number" min="0" value={smsMonthlyAllowance} onChange={(e) => setSmsMonthlyAllowance(e.target.value)} placeholder="blank = TBD" />
                </div>
                <div className="field">
                  <label htmlFor="plan-roles">Max Custom Roles</label>
                  <input id="plan-roles" type="number" min="0" value={maxCustomRoles} onChange={(e) => setMaxCustomRoles(e.target.value)} placeholder="blank = unlimited" />
                </div>
                <div className="field">
                  <label htmlFor="plan-promos">Max Active Promo Codes</label>
                  <input id="plan-promos" type="number" min="0" value={maxActivePromoCodes} onChange={(e) => setMaxActivePromoCodes(e.target.value)} placeholder="blank = unlimited" />
                </div>
                <div className="field">
                  <label htmlFor="plan-winback">Max Win-Back Automations</label>
                  <input id="plan-winback" type="number" min="0" value={maxWinbackAutomations} onChange={(e) => setMaxWinbackAutomations(e.target.value)} placeholder="blank = unlimited" />
                </div>
                <div className="field">
                  <label htmlFor="plan-audit-days">Audit Log Retention (days)</label>
                  <input id="plan-audit-days" type="number" min="0" value={auditLogRetentionDays} onChange={(e) => setAuditLogRetentionDays(e.target.value)} placeholder="blank = unlimited" />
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
                  <label htmlFor="plan-sla">Support SLA Label</label>
                  <input id="plan-sla" value={supportSlaLabel} onChange={(e) => setSupportSlaLabel(e.target.value)} placeholder="e.g. Email (1 business day)" />
                </div>
                <div className="field">
                  <label htmlFor="plan-badge-label">Subscription Badge Label</label>
                  <input id="plan-badge-label" value={badgeLabel} onChange={(e) => setBadgeLabel(e.target.value)} placeholder="Distinct from Verified badge" />
                </div>
                <div className="field">
                  <label htmlFor="plan-badge-color">Badge Color</label>
                  <input id="plan-badge-color" value={badgeColor} onChange={(e) => setBadgeColor(e.target.value)} placeholder="#0066FF" />
                </div>
                <div className="field">
                  <label htmlFor="plan-pricing-status">Pricing Status</label>
                  <select id="plan-pricing-status" value={pricingStatus} onChange={(e) => setPricingStatus(e.target.value as 'provisional' | 'approved')}>
                    <option value="provisional">Provisional</option>
                    <option value="approved">Approved</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="plan-order">Display Order</label>
                  <input id="plan-order" type="number" min="1" value={displayOrder} onChange={(e) => setDisplayOrder(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="plan-trial">Trial Days</label>
                  <input id="plan-trial" type="number" min="0" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 16, marginTop: 10, flexWrap: 'wrap', fontSize: '0.84rem' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={isPrimaryTier} onChange={(e) => setIsPrimaryTier(e.target.checked)} />
                  <span>Primary Tier (shown on public /pricing)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={badgePublicVisible} onChange={(e) => setBadgePublicVisible(e.target.checked)} />
                  <span>Badge Publicly Visible</span>
                </label>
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
                <input id="plan-reason" value={planReason} onChange={(e) => setPlanReason(e.target.value)} required minLength={10} placeholder="e.g. Updated Enterprise pricing after approval" />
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
                        setAssignBranchCount(String(row.selectedBranchCount || 1));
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
                    <option value="preview">Preview</option>
                    <option value="pending_payment">Pending Payment</option>
                    <option value="trialing">Trialing</option>
                    <option value="active">Active</option>
                    <option value="grace">Grace</option>
                    <option value="past_due">Past Due</option>
                    <option value="suspended">Suspended (data preserved)</option>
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
                  <label htmlFor="assign-branch-count">Selected Branch Count</label>
                  <input id="assign-branch-count" type="number" min="1" value={assignBranchCount} onChange={(e) => setAssignBranchCount(e.target.value)} />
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
                    <th>Billing</th>
                    <th>Branches</th>
                    <th>Staff</th>
                    <th>Price Lock</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {orgSubs.map((s) => (
                    <tr key={s.organizationId}>
                      <td><strong>{s.organizationName ?? s.organizationId.slice(0, 8)}</strong></td>
                      <td>{s.plan.name} <code>({s.plan.code})</code></td>
                      <td><StatusChip tone={statusTone(s.status)} label={s.status} /></td>
                      <td>{s.billingPeriod} · {s.selectedBranchCount} br.</td>
                      <td>{s.usage.branches.used} / {s.usage.branches.limit ?? '∞'}</td>
                      <td>{s.usage.staff.used} / {s.usage.staff.limit ?? '∞'}</td>
                      <td>{s.priceLockedUntil ? new Date(s.priceLockedUntil).toLocaleDateString() : '—'}</td>
                      <td>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => openActivateModal(s)}>
                          <CheckCircle2 size={13} aria-hidden="true" /> {s.status === 'pending_payment' ? 'Confirm & Activate' : 'Activate'}
                        </button>
                      </td>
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
        </>
      )}

      {tab === 'addons' && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Add-Ons ({addons.length})</h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 0 }}>
              Direct operational-cost add-ons (like SMS packs) default to <strong>not eligible</strong> for annual discounts.
            </p>
            <div className="table-wrap" style={{ marginBottom: 14 }}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Price</th>
                    <th>Annual Disc.</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {addons.map((a) => (
                    <tr key={a.id}>
                      <td><code>{a.code}</code></td>
                      <td><strong>{a.name}</strong></td>
                      <td>{a.addonType}</td>
                      <td>{formatMoney(a.monthlyPriceCentavos, a.currencyCode)}</td>
                      <td>{a.annualDiscountEligible ? 'Eligible' : 'Excluded'}</td>
                      <td><StatusChip tone={a.status === 'active' ? 'success' : 'neutral'} label={a.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleSaveAddon}>
              <h3 style={{ fontSize: '0.94rem', marginTop: 0 }}>Upsert Add-On</h3>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="addon-code">Code</label>
                  <input id="addon-code" value={addonCode} onChange={(e) => setAddonCode(e.target.value)} required placeholder="sms_pack_1000" />
                </div>
                <div className="field">
                  <label htmlFor="addon-name">Name</label>
                  <input id="addon-name" value={addonName} onChange={(e) => setAddonName(e.target.value)} required placeholder="1,000 SMS Pack" />
                </div>
                <div className="field">
                  <label htmlFor="addon-type">Type</label>
                  <select id="addon-type" value={addonType} onChange={(e) => setAddonType(e.target.value as SubscriptionAddonDto['addonType'])}>
                    <option value="sms_credits">SMS Credits</option>
                    <option value="extra_storage_mb">Extra Storage (MB)</option>
                    <option value="extra_branch">Extra Branch</option>
                    <option value="extra_staff">Extra Staff</option>
                    <option value="integration">Integration</option>
                    <option value="support">Support</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="addon-qty">Unit Quantity</label>
                  <input id="addon-qty" type="number" min="1" value={addonQty} onChange={(e) => setAddonQty(e.target.value)} required />
                </div>
                <div className="field">
                  <label htmlFor="addon-price">Price (centavos, blank = TBD)</label>
                  <input id="addon-price" type="number" min="0" value={addonPrice} onChange={(e) => setAddonPrice(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="addon-freq">Billing Frequency</label>
                  <select id="addon-freq" value={addonFreq} onChange={(e) => setAddonFreq(e.target.value as SubscriptionAddonDto['billingFrequency'])}>
                    <option value="one_time">One-Time</option>
                    <option value="monthly">Monthly</option>
                    <option value="usage">Usage-Based</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="addon-status">Status</label>
                  <select id="addon-status" value={addonStatus} onChange={(e) => setAddonStatus(e.target.value as 'active' | 'archived')}>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: '0.84rem' }}>
                <input type="checkbox" checked={addonEligibleAnnual} onChange={(e) => setAddonEligibleAnnual(e.target.checked)} />
                <span>Eligible for 10-month annual discount</span>
              </label>
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="addon-desc">Description</label>
                <input id="addon-desc" value={addonDesc} onChange={(e) => setAddonDesc(e.target.value)} />
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="addon-reason">Audit Reason (min 10 chars)</label>
                <input id="addon-reason" value={addonReason} onChange={(e) => setAddonReason(e.target.value)} required minLength={10} placeholder="Configured pilot SMS add-on pack" />
              </div>
              <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }} disabled={busy}>
                Save Add-On
              </button>
            </form>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Discounts & Promos ({discounts.length})</h2>
            <div className="table-wrap" style={{ marginBottom: 14 }}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Value</th>
                    <th>Redemptions</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {discounts.length === 0 ? (
                    <tr><td colSpan={5} style={{ color: 'var(--slate-500)' }}>No discounts configured yet.</td></tr>
                  ) : (
                    discounts.map((d) => (
                      <tr key={d.id}>
                        <td><code>{d.code}</code></td>
                        <td>{d.name}</td>
                        <td>{d.discountType === 'percent' ? `${d.valueAmount}%` : formatCentavos(d.valueAmount, 'PHP')}</td>
                        <td>{d.redemptionCount} / {d.maxRedemptions ?? '∞'}</td>
                        <td><StatusChip tone={d.status === 'active' ? 'success' : 'neutral'} label={d.status} /></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleSaveDiscount}>
              <h3 style={{ fontSize: '0.94rem', marginTop: 0 }}>Upsert Discount</h3>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="disc-code">Code (UPPERCASE)</label>
                  <input id="disc-code" value={discCode} onChange={(e) => setDiscCode(e.target.value.toUpperCase())} required placeholder="LAUNCH20" />
                </div>
                <div className="field">
                  <label htmlFor="disc-name">Name</label>
                  <input id="disc-name" value={discName} onChange={(e) => setDiscName(e.target.value)} required placeholder="Launch Partner Discount" />
                </div>
                <div className="field">
                  <label htmlFor="disc-type">Type</label>
                  <select id="disc-type" value={discType} onChange={(e) => setDiscType(e.target.value as 'percent' | 'fixed_centavos')}>
                    <option value="percent">Percent (%)</option>
                    <option value="fixed_centavos">Fixed (centavos)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="disc-val">Value</label>
                  <input id="disc-val" type="number" min="0" value={discAmount} onChange={(e) => setDiscAmount(e.target.value)} required />
                </div>
                <div className="field">
                  <label htmlFor="disc-max">Max Redemptions</label>
                  <input id="disc-max" type="number" min="1" value={discMax} onChange={(e) => setDiscMax(e.target.value)} placeholder="Unlimited" />
                </div>
                <div className="field">
                  <label htmlFor="disc-status">Status</label>
                  <select id="disc-status" value={discStatus} onChange={(e) => setDiscStatus(e.target.value as 'active' | 'archived')}>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label htmlFor="disc-reason">Audit Reason (min 10 chars)</label>
                <input id="disc-reason" value={discReason} onChange={(e) => setDiscReason(e.target.value)} required minLength={10} placeholder="Approved launch promotional campaign" />
              </div>
              <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }} disabled={busy}>
                Save Discount
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'matrix' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Feature Entitlement Matrix (Active Plans)</h2>
          <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)', marginTop: 0 }}>
            Live view of backend entitlements across all active plans. Essential privacy, security, CSV export, and post-expiry data retention remain enabled on every tier.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Entitlement Key</th>
                  <th>Feature</th>
                  {activePlans.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_FEATURES.map(([key, label]) => (
                  <tr key={key}>
                    <td><code>{key}</code></td>
                    <td>{label}</td>
                    {activePlans.map((p) => {
                      const enabled = p.entitlements?.[key] === true;
                      return (
                        <td key={p.id}>
                          <StatusChip tone={enabled ? 'success' : 'neutral'} label={enabled ? 'Included' : 'Locked'} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manual Payment Activation Modal */}
      {activateTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(11, 19, 43, 0.55)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <form className="card" style={{ width: '100%', maxWidth: 480 }} onSubmit={handleActivateOrg}>
            <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>
              Confirm Payment & Activate Subscription
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)', marginTop: 0 }}>
              Organization: <strong>{activateTarget.organizationName ?? activateTarget.organizationId.slice(0, 8)}</strong> · Plan: <strong>{activateTarget.plan.name}</strong>
              <br />
              Activating locks the pricing snapshot{actPeriod === 'annual' ? ' for 12 months' : ''}, logs a paid billing record, and writes an immutable history & audit entry.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="act-ref">Payment Reference</label>
                <input id="act-ref" value={actRef} onChange={(e) => setActRef(e.target.value)} required minLength={2} placeholder="e.g. GCASH-2026-0001" />
              </div>
              <div className="field">
                <label htmlFor="act-amt">Confirmed Amount (centavos)</label>
                <input id="act-amt" type="number" min="0" value={actAmount} onChange={(e) => setActAmount(e.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="act-period">Billing Period</label>
                <select id="act-period" value={actPeriod} onChange={(e) => setActPeriod(e.target.value as 'monthly' | 'annual')}>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual (12-mo price lock)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="act-br">Confirmed Branches</label>
                <input id="act-br" type="number" min="1" value={actBranches} onChange={(e) => setActBranches(e.target.value)} required />
              </div>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="act-reason">Verification Reason (min 10 chars)</label>
              <input id="act-reason" value={actReason} onChange={(e) => setActReason(e.target.value)} required minLength={10} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActivateTarget(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <CheckCircle2 size={14} aria-hidden="true" /> Confirm & Activate
              </button>
            </div>
          </form>
        </div>
      )}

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
        open={Boolean(statusToggleTarget)}
        title={statusToggleTarget?.nextStatus === 'archived' ? 'Archive plan?' : 'Restore plan?'}
        description={`Set plan "${statusToggleTarget?.plan.name}" (${statusToggleTarget?.plan.code}) to ${statusToggleTarget?.nextStatus}? Existing organizations retain their records.`}
        confirmLabel={statusToggleTarget?.nextStatus === 'archived' ? 'Archive Plan' : 'Restore Plan'}
        danger={statusToggleTarget?.nextStatus === 'archived'}
        busy={busy}
        onConfirm={() => void handleTogglePlanStatus()}
        onCancel={() => setStatusToggleTarget(null)}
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
