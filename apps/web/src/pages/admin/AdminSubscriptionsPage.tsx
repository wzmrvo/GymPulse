import {
  calculateAnnualBilling,
  calculateSubscriptionQuote,
  formatCentavos,
  type OrganizationSubscriptionDto,
  type SubscriptionAddonDto,
  type SubscriptionDiscountDto,
  type SubscriptionPlanDto,
  type SubscriptionStatus,
} from '@gympulse/shared';
import {
  Archive,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Eye,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type CSSProperties } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PlanBadge, resolvePlanAccent } from '../../components/PlanBadge';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

function formatMoney(centavos: number | null, currency: string): string {
  if (centavos === null) return 'TBD';
  return formatCentavos(centavos, currency);
}

function centavosToPesoInput(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined) return '';
  const pesos = centavos / 100;
  return Number.isInteger(pesos) ? String(pesos) : pesos.toFixed(2);
}

function pesoInputToCentavos(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function slugifyPlanCode(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

function statusTone(status: SubscriptionStatus): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'trialing' || status === 'preview') return 'info';
  if (status === 'pending_payment' || status === 'grace' || status === 'past_due') return 'warning';
  if (status === 'expired' || status === 'cancelled' || status === 'suspended') return 'danger';
  return 'neutral';
}

const BADGE_SWATCHES: Array<{ hex: string; name: string }> = [
  { hex: '#111827', name: 'Black (Solo Gym)' },
  { hex: '#0066FF', name: 'Blue (Multi-Branch)' },
  { hex: '#D4AF37', name: 'Gold (Enterprise)' },
  { hex: '#0F766E', name: 'Emerald' },
  { hex: '#7C3AED', name: 'Violet' },
];

const MATRIX_FEATURES: Array<[string, string]> = [
  ['core_operations', 'Core Gym Ops (Members, QR, ID)'],
  ['csv_export', 'CSV Export & Data Retention'],
  ['public_profile', 'Public Profile & Learning Center'],
  ['value_report_one_number', 'Monthly Value Report'],
  ['multi_branch_dashboard', 'Multi-Branch Dashboard'],
  ['branch_member_transfers', 'Branch Member Transfers'],
  ['online_payments', 'Online Payments (GCash / Maya)'],
  ['promo_codes', 'Promo Codes'],
  ['winback_automations', 'Win-Back Automations'],
  ['basic_insights', 'Basic Business Insights'],
  ['standard_audit_log', 'Standard Audit Log'],
  ['custom_roles', 'Custom Staff Roles'],
  ['advanced_analytics', 'Advanced Profit Insights'],
  ['brand_governance', 'Brand & Franchise Control'],
  ['cross_branch_memberships', 'Cross-Branch Memberships'],
  ['api_access', 'API Access'],
];

const DEFAULT_ENTITLEMENTS: Record<string, boolean> = {
  core_operations: true,
  csv_export: true,
  public_profile: true,
};

type TabKey = 'plans' | 'organizations' | 'addons' | 'matrix';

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

  // Plan Drawer state (Create / Edit)
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [planCode, setPlanCode] = useState('');
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [monthlyPeso, setMonthlyPeso] = useState('');
  const [annualPeso, setAnnualPeso] = useState('');
  const [includedBranches, setIncludedBranches] = useState('1');
  const [maxBranches, setMaxBranches] = useState('');
  const [extraBranchPeso, setExtraBranchPeso] = useState('');
  const [extraBranchAnnualPeso, setExtraBranchAnnualPeso] = useState('');
  const [maxStaff, setMaxStaff] = useState('');
  const [maxStorageMb, setMaxStorageMb] = useState('1024');
  const [maxMembers, setMaxMembers] = useState('');
  const [smsMonthlyAllowance, setSmsMonthlyAllowance] = useState('');
  const [maxCustomRoles, setMaxCustomRoles] = useState('');
  const [maxActivePromoCodes, setMaxActivePromoCodes] = useState('');
  const [maxWinbackAutomations, setMaxWinbackAutomations] = useState('');
  const [auditLogRetentionDays, setAuditLogRetentionDays] = useState('');
  const [analyticsTier, setAnalyticsTier] = useState<'basic' | 'standard' | 'advanced' | 'enterprise'>('standard');
  const [supportLevel, setSupportLevel] = useState<'community' | 'standard' | 'priority' | 'dedicated'>('standard');
  const [supportSlaLabel, setSupportSlaLabel] = useState('');
  const [badgeLabel, setBadgeLabel] = useState('');
  const [badgeColor, setBadgeColor] = useState('#111827');
  const [badgePublicVisible, setBadgePublicVisible] = useState(false);
  const [displayOrder, setDisplayOrder] = useState('10');
  const [isPrimaryTier, setIsPrimaryTier] = useState(true);
  const [pricingStatus, setPricingStatus] = useState<'provisional' | 'approved'>('provisional');
  const [trialDays, setTrialDays] = useState('30');
  const [planStatus, setPlanStatus] = useState<'active' | 'archived'>('active');
  const [planEntitlements, setPlanEntitlements] = useState<Record<string, boolean>>({ ...DEFAULT_ENTITLEMENTS });
  const [planReason, setPlanReason] = useState('');

  // Archive / Restore confirmation
  const [statusToggleTarget, setStatusToggleTarget] = useState<{ plan: SubscriptionPlanDto; nextStatus: 'active' | 'archived' } | null>(null);

  // Delete Plan Modal
  const [deleteTarget, setDeleteTarget] = useState<SubscriptionPlanDto | null>(null);
  const [deleteReassignId, setDeleteReassignId] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  // Organizations filter & drawers
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState<string>('all');
  const [assignTarget, setAssignTarget] = useState<OrganizationSubscriptionDto | null>(null);
  const [assignPlanId, setAssignPlanId] = useState('');
  const [assignStatus, setAssignStatus] = useState<SubscriptionStatus>('trialing');
  const [assignPeriod, setAssignPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [assignBranchCount, setAssignBranchCount] = useState('1');
  const [overrideBranches, setOverrideBranches] = useState('');
  const [overrideStaff, setOverrideStaff] = useState('');
  const [overrideStorage, setOverrideStorage] = useState('');
  const [assignReason, setAssignReason] = useState('');

  // Manual Payment Activation Modal
  const [activateTarget, setActivateTarget] = useState<OrganizationSubscriptionDto | null>(null);
  const [actRef, setActRef] = useState('');
  const [actPeso, setActPeso] = useState('0');
  const [actPeriod, setActPeriod] = useState<'monthly' | 'annual'>('annual');
  const [actBranches, setActBranches] = useState('1');
  const [actReason, setActReason] = useState('');

  // Manual Billing Modal
  const [billTarget, setBillTarget] = useState<OrganizationSubscriptionDto | null>(null);
  const [billType, setBillType] = useState<'invoice' | 'payment' | 'credit' | 'failed_payment' | 'adjustment'>('payment');
  const [billPeso, setBillPeso] = useState('0');
  const [billStatus, setBillStatus] = useState<'pending' | 'paid' | 'failed' | 'voided'>('paid');
  const [billRef, setBillRef] = useState('');
  const [billNotes, setBillNotes] = useState('');

  // Add-on form
  const [addonCode, setAddonCode] = useState('');
  const [addonName, setAddonName] = useState('');
  const [addonDesc, setAddonDesc] = useState('');
  const [addonType, setAddonType] = useState<SubscriptionAddonDto['addonType']>('sms_credits');
  const [addonQty, setAddonQty] = useState('500');
  const [addonPeso, setAddonPeso] = useState('');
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
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load subscription data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activePlans = useMemo(() => plans.filter((p) => p.status === 'active'), [plans]);

  const orgCountByPlan = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of orgSubs) {
      map[s.plan.id] = (map[s.plan.id] ?? 0) + 1;
    }
    return map;
  }, [orgSubs]);

  const pendingOrgs = useMemo(
    () => orgSubs.filter((s) => s.status === 'pending_payment' || s.status === 'preview'),
    [orgSubs],
  );

  const lockedAnnualCount = useMemo(
    () => orgSubs.filter((s) => Boolean(s.priceLockedUntil)).length,
    [orgSubs],
  );

  const filteredOrgs = useMemo(() => {
    const q = orgSearch.trim().toLowerCase();
    return orgSubs.filter((s) => {
      if (orgStatusFilter !== 'all' && s.status !== orgStatusFilter) return false;
      if (!q) return true;
      return (
        (s.organizationName ?? '').toLowerCase().includes(q) ||
        s.plan.name.toLowerCase().includes(q) ||
        s.plan.code.toLowerCase().includes(q)
      );
    });
  }, [orgSubs, orgSearch, orgStatusFilter]);

  const openCreatePlanDrawer = () => {
    setEditingPlanId(null);
    setCodeManuallyEdited(false);
    setAdvancedOpen(false);
    setPlanCode('');
    setPlanName('');
    setPlanDesc('');
    setMonthlyPeso('');
    setAnnualPeso('');
    setIncludedBranches('1');
    setMaxBranches('1');
    setExtraBranchPeso('');
    setExtraBranchAnnualPeso('');
    setMaxStaff('');
    setMaxStorageMb('1024');
    setMaxMembers('');
    setSmsMonthlyAllowance('');
    setMaxCustomRoles('');
    setMaxActivePromoCodes('');
    setMaxWinbackAutomations('');
    setAuditLogRetentionDays('');
    setAnalyticsTier('standard');
    setSupportLevel('standard');
    setSupportSlaLabel('Email (1 business day)');
    setBadgeLabel('');
    setBadgeColor('#111827');
    setBadgePublicVisible(false);
    setDisplayOrder(String((plans.length + 1) * 10));
    setIsPrimaryTier(false);
    setPricingStatus('provisional');
    setTrialDays('30');
    setPlanStatus('active');
    setPlanEntitlements({ ...DEFAULT_ENTITLEMENTS });
    setPlanReason('Created subscription plan via Super Admin');
    setError('');
    setPlanDrawerOpen(true);
  };

  const openEditPlanDrawer = (p: SubscriptionPlanDto) => {
    setEditingPlanId(p.id);
    setCodeManuallyEdited(true);
    setAdvancedOpen(false);
    setPlanCode(p.code);
    setPlanName(p.name);
    setPlanDesc(p.description ?? '');
    setMonthlyPeso(centavosToPesoInput(p.monthlyPriceCentavos));
    setAnnualPeso(centavosToPesoInput(p.annualPriceCentavos));
    setIncludedBranches(String(p.includedBranches ?? 1));
    setMaxBranches(p.maxBranches !== null ? String(p.maxBranches) : '');
    setExtraBranchPeso(centavosToPesoInput(p.additionalBranchPriceCentavos));
    setExtraBranchAnnualPeso(centavosToPesoInput(p.additionalBranchAnnualCentavos));
    setMaxStaff(p.maxStaff !== null ? String(p.maxStaff) : '');
    setMaxStorageMb(p.maxStorageMb !== null ? String(p.maxStorageMb) : '');
    setMaxMembers(p.maxMembers !== null ? String(p.maxMembers) : '');
    setSmsMonthlyAllowance(p.smsMonthlyAllowance !== null ? String(p.smsMonthlyAllowance) : '');
    setMaxCustomRoles(p.maxCustomRoles !== null ? String(p.maxCustomRoles) : '');
    setMaxActivePromoCodes(p.maxActivePromoCodes !== null ? String(p.maxActivePromoCodes) : '');
    setMaxWinbackAutomations(p.maxWinbackAutomations !== null ? String(p.maxWinbackAutomations) : '');
    setAuditLogRetentionDays(p.auditLogRetentionDays !== null ? String(p.auditLogRetentionDays) : '');
    setAnalyticsTier((p.analyticsTier as typeof analyticsTier) || 'standard');
    setSupportLevel((p.supportLevel as typeof supportLevel) || 'standard');
    setSupportSlaLabel(p.supportSlaLabel ?? '');
    setBadgeLabel(p.badgeLabel ?? '');
    setBadgeColor(p.badgeColor ?? resolvePlanAccent(p.code).accentColor);
    setBadgePublicVisible(Boolean(p.badgePublicVisible));
    setDisplayOrder(String(p.displayOrder ?? 10));
    setIsPrimaryTier(Boolean(p.isPrimaryTier));
    setPricingStatus(p.pricingStatus ?? 'provisional');
    setTrialDays(String(p.trialDays));
    setPlanStatus(p.status === 'archived' ? 'archived' : 'active');
    setPlanEntitlements({ ...(p.entitlements ?? {}) });
    setPlanReason('Updated subscription plan via Super Admin');
    setError('');
    setPlanDrawerOpen(true);
  };

  const applyTenMonthAnnual = () => {
    const monthlyCents = pesoInputToCentavos(monthlyPeso);
    if (monthlyCents !== null) {
      const calc = calculateAnnualBilling(monthlyCents);
      setAnnualPeso(centavosToPesoInput(calc.annualTotalCentavos));
    }
    const extraCents = pesoInputToCentavos(extraBranchPeso);
    if (extraCents !== null) {
      const calc = calculateAnnualBilling(extraCents);
      setExtraBranchAnnualPeso(centavosToPesoInput(calc.annualTotalCentavos));
    }
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    const resolvedCode = (planCode.trim() || slugifyPlanCode(planName)).toLowerCase();
    if (resolvedCode.length < 2) {
      setError('Enter a plan name with at least 2 letters or numbers.');
      return;
    }
    const reason = planReason.trim() || (editingPlanId ? 'Updated subscription plan via Super Admin' : 'Created subscription plan via Super Admin');
    if (reason.length < 10) {
      setError('Audit note must be at least 10 characters.');
      setAdvancedOpen(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/subscriptions/plans', {
        method: 'POST',
        body: JSON.stringify({
          code: resolvedCode,
          name: planName.trim(),
          description: planDesc.trim() || null,
          monthlyPriceCentavos: pesoInputToCentavos(monthlyPeso),
          annualPriceCentavos: pesoInputToCentavos(annualPeso),
          currencyCode: 'PHP',
          includedBranches: Math.max(1, Number(includedBranches) || 1),
          maxBranches: maxBranches.trim() === '' ? null : Number(maxBranches),
          maxStaff: maxStaff.trim() === '' ? null : Number(maxStaff),
          maxStorageMb: maxStorageMb.trim() === '' ? null : Number(maxStorageMb),
          maxMembers: maxMembers.trim() === '' ? null : Number(maxMembers),
          additionalBranchPriceCentavos: pesoInputToCentavos(extraBranchPeso),
          additionalBranchAnnualCentavos: pesoInputToCentavos(extraBranchAnnualPeso),
          analyticsTier,
          supportLevel,
          supportSlaLabel: supportSlaLabel.trim() || null,
          smsMonthlyAllowance: smsMonthlyAllowance.trim() === '' ? null : Number(smsMonthlyAllowance),
          maxCustomRoles: maxCustomRoles.trim() === '' ? null : Number(maxCustomRoles),
          maxActivePromoCodes: maxActivePromoCodes.trim() === '' ? null : Number(maxActivePromoCodes),
          maxWinbackAutomations: maxWinbackAutomations.trim() === '' ? null : Number(maxWinbackAutomations),
          auditLogRetentionDays: auditLogRetentionDays.trim() === '' ? null : Number(auditLogRetentionDays),
          badgeLabel: badgeLabel.trim() || planName.trim(),
          badgeColor: badgeColor.trim() || '#111827',
          badgePublicVisible,
          displayOrder: Math.max(1, Number(displayOrder) || 10),
          isPrimaryTier,
          pricingStatus,
          grandfatherExisting: true,
          entitlements: planEntitlements,
          trialDays: Number(trialDays) || 0,
          status: planStatus,
          reason,
        }),
      });
      showToast(editingPlanId ? `Updated "${planName}".` : `Created "${planName}".`, 'success');
      setPlanDrawerOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save plan');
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
          reason:
            statusToggleTarget.nextStatus === 'archived'
              ? 'Archived via Super Admin subscription plans view'
              : 'Restored to active via Super Admin subscription plans view',
        }),
      });
      showToast(`"${statusToggleTarget.plan.name}" marked ${statusToggleTarget.nextStatus}.`, 'success');
      setStatusToggleTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update plan status');
      setStatusToggleTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const openDeleteModal = (p: SubscriptionPlanDto) => {
    const replacements = activePlans.filter((x) => x.id !== p.id);
    setDeleteTarget(p);
    setDeleteReassignId(replacements[0]?.id ?? '');
    setDeleteReason('Deleted subscription plan via Super Admin');
    setError('');
  };

  const handleDeletePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    const assignedCount = orgCountByPlan[deleteTarget.id] ?? 0;
    const reason = deleteReason.trim() || 'Deleted subscription plan via Super Admin';
    if (reason.length < 10) {
      setError('Deletion reason must be at least 10 characters.');
      return;
    }
    if (assignedCount > 0 && !deleteReassignId) {
      setError('Select an active replacement plan for assigned organizations.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/subscriptions/plans/${deleteTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          ...(assignedCount > 0 ? { reassignToPlanId: deleteReassignId } : {}),
          reason,
        }),
      });
      showToast(
        assignedCount > 0
          ? `Migrated ${assignedCount} org(s) and deleted "${deleteTarget.name}".`
          : `Deleted "${deleteTarget.name}".`,
        'success',
      );
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to delete plan');
    } finally {
      setBusy(false);
    }
  };

  const openAssignDrawer = (sub: OrganizationSubscriptionDto) => {
    setAssignTarget(sub);
    setAssignPlanId(sub.plan.id);
    setAssignStatus(sub.status);
    setAssignPeriod(sub.billingPeriod);
    setAssignBranchCount(String(sub.selectedBranchCount || 1));
    setOverrideBranches(sub.overrideQuotas?.maxBranches !== undefined && sub.overrideQuotas.maxBranches !== null ? String(sub.overrideQuotas.maxBranches) : '');
    setOverrideStaff(sub.overrideQuotas?.maxStaff !== undefined && sub.overrideQuotas.maxStaff !== null ? String(sub.overrideQuotas.maxStaff) : '');
    setOverrideStorage(sub.overrideQuotas?.maxStorageMb !== undefined && sub.overrideQuotas.maxStorageMb !== null ? String(sub.overrideQuotas.maxStorageMb) : '');
    setAssignReason('Updated organization subscription via Super Admin');
    setError('');
  };

  const handleAssignSub = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    setBusy(true);
    setError('');
    try {
      const overrideQuotas: Record<string, number | null> = {};
      if (overrideBranches.trim() !== '') overrideQuotas.maxBranches = Number(overrideBranches);
      if (overrideStaff.trim() !== '') overrideQuotas.maxStaff = Number(overrideStaff);
      if (overrideStorage.trim() !== '') overrideQuotas.maxStorageMb = Number(overrideStorage);

      await apiRequest(`/admin/subscriptions/organizations/${assignTarget.organizationId}`, {
        method: 'PUT',
        body: JSON.stringify({
          planId: assignPlanId,
          status: assignStatus,
          billingPeriod: assignPeriod,
          selectedBranchCount: Math.max(1, Number(assignBranchCount) || 1),
          autoRenew: false,
          overrideQuotas: Object.keys(overrideQuotas).length > 0 ? overrideQuotas : undefined,
          reason: assignReason.trim() || 'Updated organization subscription via Super Admin',
        }),
      });
      showToast(`Updated subscription for ${assignTarget.organizationName ?? 'organization'}.`, 'success');
      setAssignTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update organization subscription');
    } finally {
      setBusy(false);
    }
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
    setActPeso(centavosToPesoInput(quote.totalDueCentavos));
    setActRef(pendingBill?.externalRef ?? '');
    setActReason('Manual payment confirmed and verified via finance ledger');
    setError('');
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
          amountCentavos: pesoInputToCentavos(actPeso) ?? 0,
          billingPeriod: actPeriod,
          selectedBranchCount: Math.max(1, Number(actBranches) || 1),
          reason: actReason.trim() || 'Manual payment confirmed via Super Admin',
        }),
      });
      showToast(`Activated ${activateTarget.organizationName ?? 'organization'} with locked pricing.`, 'success');
      setActivateTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to activate subscription');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordBilling = async (e: FormEvent) => {
    e.preventDefault();
    if (!billTarget) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/subscriptions/organizations/${billTarget.organizationId}/billing`, {
        method: 'POST',
        body: JSON.stringify({
          recordType: billType,
          amountCentavos: pesoInputToCentavos(billPeso) ?? 0,
          currencyCode: 'PHP',
          status: billStatus,
          externalRef: billRef.trim() || null,
          notes: billNotes.trim() || null,
        }),
      });
      showToast('Manual payment record saved.', 'success');
      setBillTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record billing entry');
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
          code: addonCode.trim().toLowerCase(),
          name: addonName.trim(),
          description: addonDesc.trim() || null,
          addonType,
          unitQuantity: Math.max(1, Number(addonQty) || 1),
          monthlyPriceCentavos: pesoInputToCentavos(addonPeso),
          currencyCode: 'PHP',
          billingFrequency: addonFreq,
          eligiblePlanCodes: activePlans.map((p) => p.code),
          annualDiscountEligible: addonEligibleAnnual,
          status: addonStatus,
          reason: addonReason.trim() || 'Saved add-on via Super Admin',
        }),
      });
      showToast(`Saved add-on "${addonName}".`, 'success');
      setAddonCode('');
      setAddonName('');
      setAddonDesc('');
      setAddonPeso('');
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
          valueAmount: discType === 'fixed_centavos' ? pesoInputToCentavos(discAmount) ?? 0 : Number(discAmount) || 0,
          maxRedemptions: discMax.trim() === '' ? null : Number(discMax),
          status: discStatus,
          reason: discReason.trim() || 'Saved discount via Super Admin',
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

  if (loading && plans.length === 0) return <LoadingState label="Loading subscription control center..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Subscriptions</h1>
          <p className="page-subtitle">
            Create, edit, archive, or delete plans, manage organization subscriptions, and confirm manual payments.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreatePlanDrawer}>
          <Plus size={16} aria-hidden="true" /> New Plan
        </button>
      </div>

      <ErrorBanner message={error} />

      <div className="kpi-strip">
        <div className="kpi-tile">
          <span className="kpi-tile-label">Active Plans</span>
          <span className="kpi-tile-value">{activePlans.length}</span>
          <span className="kpi-tile-meta">{plans.length - activePlans.length} archived</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-tile-label">Organizations</span>
          <span className="kpi-tile-value">{orgSubs.length}</span>
          <span className="kpi-tile-meta">Org-level billing</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-tile-label">Awaiting Activation</span>
          <span className="kpi-tile-value">{pendingOrgs.length}</span>
          <span className="kpi-tile-meta">Preview & pending review</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-tile-label">Price-Locked Annual</span>
          <span className="kpi-tile-value">{lockedAnnualCount}</span>
          <span className="kpi-tile-meta">12-month term lock</span>
        </div>
      </div>

      <div style={{ marginBottom: 18 }}>
        <div className="segmented-control" role="tablist" aria-label="Subscription management views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'plans'}
            className={`segmented-btn ${tab === 'plans' ? 'is-active' : ''}`}
            onClick={() => setTab('plans')}
          >
            <CreditCard size={14} aria-hidden="true" />
            <span>Plans</span>
            <span className="segmented-count-tag">{plans.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'organizations'}
            className={`segmented-btn ${tab === 'organizations' ? 'is-active' : ''}`}
            onClick={() => setTab('organizations')}
          >
            <Building2 size={14} aria-hidden="true" />
            <span>Organizations</span>
            {pendingOrgs.length > 0 && <span className="segmented-count-tag">{pendingOrgs.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'addons'}
            className={`segmented-btn ${tab === 'addons' ? 'is-active' : ''}`}
            onClick={() => setTab('addons')}
          >
            <Tag size={14} aria-hidden="true" />
            <span>Add-Ons & Discounts</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'matrix'}
            className={`segmented-btn ${tab === 'matrix' ? 'is-active' : ''}`}
            onClick={() => setTab('matrix')}
          >
            <Eye size={14} aria-hidden="true" />
            <span>Feature Matrix</span>
          </button>
        </div>
      </div>

      {/* ============================ PLANS VIEW ============================ */}
      {tab === 'plans' && (
        <>
          {plans.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No subscription plans configured"
              description="Create your first subscription plan to publish pricing and enforce entitlements."
            />
          ) : (
            <div className="plan-tier-grid">
              {plans.map((p) => {
                const orgCount = orgCountByPlan[p.id] ?? 0;
                const statusClass =
                  p.status === 'archived'
                    ? 'is-archived'
                    : p.pricingStatus === 'approved'
                      ? 'is-approved'
                      : 'is-draft';
                const statusText =
                  p.status === 'archived'
                    ? 'Archived'
                    : p.pricingStatus === 'approved'
                      ? 'Approved'
                      : 'Draft price';

                const accent = resolvePlanAccent(p.code, p.badgeColor);

                return (
                  <article
                    key={p.id}
                    className={`plan-tier-card plan-tier-card-accent ${p.status === 'archived' ? 'is-archived' : ''}`}
                    style={{ '--plan-accent': accent.badgeBackground } as CSSProperties}
                  >
                    <div className="plan-card-header">
                      <div style={{ minWidth: 0 }}>
                        <div className="plan-card-eyebrow">
                          {p.isPrimaryTier ? 'Public Tier' : 'Custom Plan'} · <code>{p.code}</code>
                        </div>
                        <h2 className="plan-card-title">{p.name}</h2>
                      </div>
                      <span className={`plan-status-tag ${statusClass}`}>{statusText}</span>
                    </div>

                    <p className="plan-card-desc">
                      {p.description || 'Configurable subscription plan managed by Super Admin.'}
                    </p>

                    <div className="plan-price-row">
                      <div className="plan-price-main">
                        <span className="plan-price-amount">
                          {p.monthlyPriceCentavos !== null ? formatMoney(p.monthlyPriceCentavos, p.currencyCode) : 'TBD'}
                        </span>
                        <span className="plan-price-unit">/ month</span>
                      </div>
                      <div className="plan-price-sub">
                        Annual: <strong>{formatMoney(p.annualPriceCentavos, p.currencyCode)}</strong> / yr
                        {p.additionalBranchPriceCentavos !== null
                          ? ` · +${formatMoney(p.additionalBranchPriceCentavos, p.currencyCode)}/branch`
                          : ''}
                      </div>
                    </div>

                    <div className="plan-spec-grid">
                      <div className="plan-spec-kv">
                        <span>Branches</span>
                        <strong>{p.includedBranches} incl. / {p.maxBranches ?? '∞'} max</strong>
                      </div>
                      <div className="plan-spec-kv">
                        <span>Organizations</span>
                        <strong>{orgCount} assigned</strong>
                      </div>
                      <div className="plan-spec-kv">
                        <span>Storage / Staff</span>
                        <strong>{p.maxStorageMb ? `${p.maxStorageMb} MB` : '∞'} · {p.maxStaff ?? '∞'}</strong>
                      </div>
                      <div className="plan-spec-kv">
                        <span>Analytics / Trial</span>
                        <strong>{p.analyticsTier} · {p.trialDays}d</strong>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <PlanBadge code={p.code} label={p.badgeLabel ?? p.name} color={p.badgeColor} />
                      <span style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                        {Object.values(p.entitlements ?? {}).filter(Boolean).length} features enabled
                      </span>
                    </div>

                    <div className="plan-card-footer">
                      <button type="button" className="icon-btn" onClick={() => openEditPlanDrawer(p)}>
                        <Pencil size={13} aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setStatusToggleTarget({
                            plan: p,
                            nextStatus: p.status === 'active' ? 'archived' : 'active',
                          })
                        }
                      >
                        {p.status === 'active' ? (
                          <><Archive size={13} aria-hidden="true" /> Archive</>
                        ) : (
                          <><RotateCcw size={13} aria-hidden="true" /> Restore</>
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-danger"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => openDeleteModal(p)}
                        aria-label={`Delete ${p.name} plan`}
                      >
                        <Trash2 size={13} aria-hidden="true" /> Delete
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ========================= ORGANIZATIONS VIEW ======================== */}
      {tab === 'organizations' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 360 }}>
              <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)' }} aria-hidden="true" />
              <input
                type="search"
                placeholder="Search organization or plan..."
                value={orgSearch}
                onChange={(e) => setOrgSearch(e.target.value)}
                style={{ paddingLeft: 34, width: '100%' }}
              />
            </div>
            <select
              aria-label="Filter by subscription status"
              value={orgStatusFilter}
              onChange={(e) => setOrgStatusFilter(e.target.value)}
              style={{ width: 'auto', minWidth: 170 }}
            >
              <option value="all">All Statuses</option>
              <option value="pending_payment">Pending Payment</option>
              <option value="preview">Preview</option>
              <option value="trialing">Trialing</option>
              <option value="active">Active</option>
              <option value="grace">Grace</option>
              <option value="past_due">Past Due</option>
              <option value="suspended">Suspended</option>
              <option value="expired">Expired</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          {filteredOrgs.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No matching organizations"
              description="Adjust your search or status filter."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organization</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Billing</th>
                    <th>Usage (Br / Staff / MB)</th>
                    <th>Price Lock</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrgs.map((s) => (
                    <tr key={s.organizationId}>
                      <td>
                        <strong>{s.organizationName ?? s.organizationId.slice(0, 8)}</strong>
                        <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                          {s.billingRecords.length} payment record(s)
                        </div>
                      </td>
                      <td>
                        <strong>{s.plan.name}</strong>
                        <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)' }}>
                          <code>{s.plan.code}</code>
                        </div>
                      </td>
                      <td>
                        <StatusChip tone={statusTone(s.status)} label={s.status.replace('_', ' ')} />
                      </td>
                      <td>
                        {s.billingPeriod === 'annual' ? 'Annual' : 'Monthly'} · {s.selectedBranchCount} br.
                      </td>
                      <td className="tabular-nums">
                        {s.usage.branches.used}/{s.usage.branches.limit ?? '∞'} · {s.usage.staff.used}/{s.usage.staff.limit ?? '∞'} · {s.usage.storageMb.used}/{s.usage.storageMb.limit ?? '∞'}
                      </td>
                      <td className="tabular-nums">
                        {s.priceLockedUntil ? new Date(s.priceLockedUntil).toLocaleDateString() : '—'}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="icon-btn" onClick={() => openAssignDrawer(s)}>
                            <Pencil size={13} aria-hidden="true" /> Assign
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => {
                              setBillTarget(s);
                              setBillType('payment');
                              setBillStatus('paid');
                              setBillPeso('');
                              setBillRef('');
                              setBillNotes('');
                            }}
                          >
                            <Plus size={13} aria-hidden="true" /> Bill
                          </button>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => openActivateModal(s)}>
                            <CheckCircle2 size={13} aria-hidden="true" />{' '}
                            {s.status === 'pending_payment' ? 'Confirm' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ====================== ADD-ONS & DISCOUNTS VIEW ===================== */}
      {tab === 'addons' && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Add-Ons ({addons.length})</h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 0 }}>
              Direct-cost add-ons (like SMS packs) stay excluded from the 10-month annual discount.
            </p>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead>
                  <tr>
                    <th>Add-On</th>
                    <th>Type</th>
                    <th>Price</th>
                    <th>Annual Disc.</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {addons.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.name}</strong>
                        <div style={{ fontSize: '0.73rem', color: 'var(--slate-500)' }}><code>{a.code}</code></div>
                      </td>
                      <td>{a.addonType}</td>
                      <td className="tabular-nums">{formatMoney(a.monthlyPriceCentavos, a.currencyCode)}</td>
                      <td>{a.annualDiscountEligible ? 'Eligible' : 'Excluded'}</td>
                      <td><StatusChip tone={a.status === 'active' ? 'success' : 'neutral'} label={a.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleSaveAddon} style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <h3 style={{ fontSize: '0.9rem', marginTop: 0, marginBottom: 10 }}>Add or Update Add-On</h3>
              <div className="form-row-2">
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
                  <label htmlFor="addon-price">Price (PHP)</label>
                  <div className="peso-input-wrap">
                    <span className="peso-prefix">₱</span>
                    <input id="addon-price" type="number" step="0.01" min="0" value={addonPeso} onChange={(e) => setAddonPeso(e.target.value)} placeholder="500" />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="addon-freq">Billing Frequency</label>
                  <select id="addon-freq" value={addonFreq} onChange={(e) => setAddonFreq(e.target.value as SubscriptionAddonDto['billingFrequency'])}>
                    <option value="one_time">One-Time</option>
                    <option value="monthly">Monthly</option>
                    <option value="usage">Usage-Based</option>
                  </select>
                </div>
              </div>
              <label className={`entitlement-chip ${addonEligibleAnnual ? 'is-on' : ''}`} style={{ marginTop: 10 }}>
                <input type="checkbox" checked={addonEligibleAnnual} onChange={(e) => setAddonEligibleAnnual(e.target.checked)} />
                <span>Eligible for 10-month annual discount</span>
              </label>
              <div className="form-row-2" style={{ marginTop: 10 }}>
                <div className="field">
                  <label htmlFor="addon-reason">Audit Note</label>
                  <input id="addon-reason" value={addonReason} onChange={(e) => setAddonReason(e.target.value)} placeholder="Configured pilot SMS pack" />
                </div>
                <div className="field">
                  <label htmlFor="addon-status">Status</label>
                  <select id="addon-status" value={addonStatus} onChange={(e) => setAddonStatus(e.target.value as 'active' | 'archived')}>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy}>
                <Save size={14} aria-hidden="true" /> Save Add-On
              </button>
            </form>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Discounts & Promos ({discounts.length})</h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--slate-600)', marginTop: 0 }}>
              Platform-level promotional codes applied to SaaS organization subscriptions.
            </p>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Value</th>
                    <th>Usage</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {discounts.length === 0 ? (
                    <tr><td colSpan={4} style={{ color: 'var(--slate-500)' }}>No discounts configured yet.</td></tr>
                  ) : (
                    discounts.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.name}</strong>
                          <div style={{ fontSize: '0.73rem', color: 'var(--slate-500)' }}><code>{d.code}</code></div>
                        </td>
                        <td className="tabular-nums">
                          {d.discountType === 'percent' ? `${d.valueAmount}%` : formatCentavos(d.valueAmount, 'PHP')}
                        </td>
                        <td className="tabular-nums">{d.redemptionCount} / {d.maxRedemptions ?? '∞'}</td>
                        <td><StatusChip tone={d.status === 'active' ? 'success' : 'neutral'} label={d.status} /></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleSaveDiscount} style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <h3 style={{ fontSize: '0.9rem', marginTop: 0, marginBottom: 10 }}>Add or Update Discount</h3>
              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="disc-code">Code</label>
                  <input id="disc-code" value={discCode} onChange={(e) => setDiscCode(e.target.value.toUpperCase())} required placeholder="LAUNCH20" />
                </div>
                <div className="field">
                  <label htmlFor="disc-name">Name</label>
                  <input id="disc-name" value={discName} onChange={(e) => setDiscName(e.target.value)} required placeholder="Launch Partner" />
                </div>
                <div className="field">
                  <label htmlFor="disc-type">Type</label>
                  <select id="disc-type" value={discType} onChange={(e) => setDiscType(e.target.value as 'percent' | 'fixed_centavos')}>
                    <option value="percent">Percent (%)</option>
                    <option value="fixed_centavos">Fixed Amount (PHP)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="disc-val">{discType === 'percent' ? 'Percent (%)' : 'Amount (PHP)'}</label>
                  <input id="disc-val" type="number" step="0.01" min="0" value={discAmount} onChange={(e) => setDiscAmount(e.target.value)} required />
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
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="disc-reason">Audit Note</label>
                <input id="disc-reason" value={discReason} onChange={(e) => setDiscReason(e.target.value)} placeholder="Launch promotional campaign" />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy}>
                <Save size={14} aria-hidden="true" /> Save Discount
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ======================== FEATURE MATRIX VIEW ======================== */}
      {tab === 'matrix' && (
        <div className="card">
          <div style={{ marginBottom: 14 }}>
            <h2 style={{ margin: '0 0 4px', fontSize: '1.06rem' }}>Feature Entitlement Matrix</h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--slate-600)' }}>
              Enforced on the backend across all {activePlans.length} active plan(s). Essential privacy, security, CSV export, and post-expiry retention stay enabled everywhere.
            </p>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Feature</th>
                  {activePlans.map((p) => (
                    <th key={p.id} style={{ textAlign: 'center' }}>
                      <div>{p.name}</div>
                      <div style={{ fontSize: '0.7rem', fontWeight: 500, color: 'var(--slate-500)' }}>
                        {formatMoney(p.monthlyPriceCentavos, p.currencyCode)}/mo
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_FEATURES.map(([key, label]) => (
                  <tr key={key}>
                    <td>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>{label}</div>
                      <code style={{ fontSize: '0.72rem', color: 'var(--slate-500)' }}>{key}</code>
                    </td>
                    {activePlans.map((p) => {
                      const enabled = p.entitlements?.[key] === true;
                      return (
                        <td key={p.id} style={{ textAlign: 'center' }}>
                          {enabled ? (
                            <span className="matrix-check-on" title="Included"><Check size={14} strokeWidth={2.6} /></span>
                          ) : (
                            <span className="matrix-check-off" title="Locked"><Minus size={13} /></span>
                          )}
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

      {/* ==================== CREATE / EDIT PLAN DRAWER ===================== */}
      {planDrawerOpen && (
        <div
          className="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPlanDrawerOpen(false);
          }}
        >
          <form className="drawer-panel" onSubmit={handleSavePlan}>
            <div className="drawer-header">
              <div>
                <h2 className="drawer-title">
                  {editingPlanId ? `Edit ${planName || 'Plan'}` : 'New Subscription Plan'}
                </h2>
                <p className="drawer-subtitle">
                  Set name, Peso pricing, branch limits, and included features.
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setPlanDrawerOpen(false)} aria-label="Close drawer">
                <X size={16} />
              </button>
            </div>

            <div className="drawer-body">
              <div className="drawer-section">
                <h3 className="drawer-section-title">1. Plan Basics</h3>
                <div className="field">
                  <label htmlFor="plan-name">Plan Name</label>
                  <input
                    id="plan-name"
                    value={planName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPlanName(val);
                      if (!editingPlanId && !codeManuallyEdited) {
                        setPlanCode(slugifyPlanCode(val));
                      }
                    }}
                    required
                    placeholder="e.g. Starter Gym"
                  />
                </div>
                <div className="field">
                  <label htmlFor="plan-desc">Short Description</label>
                  <input
                    id="plan-desc"
                    value={planDesc}
                    onChange={(e) => setPlanDesc(e.target.value)}
                    placeholder="e.g. For independent single-location gyms"
                  />
                </div>
              </div>

              <div className="drawer-section">
                <h3 className="drawer-section-title">
                  <span>2. Pricing & Branches</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 26, fontSize: '0.72rem' }}
                    onClick={applyTenMonthAnnual}
                  >
                    Apply 10-mo annual (2 mo free)
                  </button>
                </h3>
                <div className="form-row-2">
                  <div className="field">
                    <label htmlFor="plan-monthly">Monthly Price</label>
                    <div className="peso-input-wrap">
                      <span className="peso-prefix">₱</span>
                      <input id="plan-monthly" type="number" step="0.01" min="0" value={monthlyPeso} onChange={(e) => setMonthlyPeso(e.target.value)} placeholder="1290" />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="plan-annual">Annual Price (12 months)</label>
                    <div className="peso-input-wrap">
                      <span className="peso-prefix">₱</span>
                      <input id="plan-annual" type="number" step="0.01" min="0" value={annualPeso} onChange={(e) => setAnnualPeso(e.target.value)} placeholder="12900" />
                    </div>
                  </div>
                </div>
                <div className="form-row-3">
                  <div className="field">
                    <label htmlFor="plan-incl-branches">Included Branches</label>
                    <input id="plan-incl-branches" type="number" min="1" value={includedBranches} onChange={(e) => setIncludedBranches(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="plan-branches">Max Branches</label>
                    <input id="plan-branches" type="number" min="1" value={maxBranches} onChange={(e) => setMaxBranches(e.target.value)} placeholder="Unlimited" />
                  </div>
                  <div className="field">
                    <label htmlFor="plan-extra-branch">Extra Branch / mo</label>
                    <div className="peso-input-wrap">
                      <span className="peso-prefix">₱</span>
                      <input id="plan-extra-branch" type="number" step="0.01" min="0" value={extraBranchPeso} onChange={(e) => setExtraBranchPeso(e.target.value)} placeholder="495" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="drawer-section">
                <h3 className="drawer-section-title">3. Included Features</h3>
                <div className="entitlement-grid">
                  {MATRIX_FEATURES.map(([key, label]) => {
                    const checked = Boolean(planEntitlements[key]);
                    return (
                      <label key={key} className={`entitlement-chip ${checked ? 'is-on' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setPlanEntitlements((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  className="drawer-advanced-toggle"
                  onClick={() => setAdvancedOpen((o) => !o)}
                  aria-expanded={advancedOpen}
                >
                  <span>Advanced Settings (code, limits, badge & audit)</span>
                  {advancedOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {advancedOpen && (
                  <div className="drawer-section" style={{ marginTop: 14 }}>
                    <div className="form-row-2">
                      <div className="field">
                        <label htmlFor="plan-code">Plan Code (auto-generated)</label>
                        <input
                          id="plan-code"
                          value={planCode}
                          onChange={(e) => {
                            setCodeManuallyEdited(true);
                            setPlanCode(e.target.value);
                          }}
                          disabled={Boolean(editingPlanId)}
                          placeholder="starter_gym"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-extra-branch-ann">Extra Branch / yr</label>
                        <div className="peso-input-wrap">
                          <span className="peso-prefix">₱</span>
                          <input id="plan-extra-branch-ann" type="number" step="0.01" min="0" value={extraBranchAnnualPeso} onChange={(e) => setExtraBranchAnnualPeso(e.target.value)} placeholder="4950" />
                        </div>
                      </div>
                    </div>

                    <div className="form-row-3">
                      <div className="field">
                        <label htmlFor="plan-staff">Max Staff</label>
                        <input id="plan-staff" type="number" min="1" value={maxStaff} onChange={(e) => setMaxStaff(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-storage">Storage (MB)</label>
                        <input id="plan-storage" type="number" min="10" value={maxStorageMb} onChange={(e) => setMaxStorageMb(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-members">Max Members</label>
                        <input id="plan-members" type="number" min="1" value={maxMembers} onChange={(e) => setMaxMembers(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-trial">Trial Days</label>
                        <input id="plan-trial" type="number" min="0" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-sms">SMS / month</label>
                        <input id="plan-sms" type="number" min="0" value={smsMonthlyAllowance} onChange={(e) => setSmsMonthlyAllowance(e.target.value)} placeholder="TBD" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-roles">Custom Roles</label>
                        <input id="plan-roles" type="number" min="0" value={maxCustomRoles} onChange={(e) => setMaxCustomRoles(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-promos">Promo Codes</label>
                        <input id="plan-promos" type="number" min="0" value={maxActivePromoCodes} onChange={(e) => setMaxActivePromoCodes(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-winback">Win-Back Flows</label>
                        <input id="plan-winback" type="number" min="0" value={maxWinbackAutomations} onChange={(e) => setMaxWinbackAutomations(e.target.value)} placeholder="Unlimited" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-audit-days">Audit Days</label>
                        <input id="plan-audit-days" type="number" min="0" value={auditLogRetentionDays} onChange={(e) => setAuditLogRetentionDays(e.target.value)} placeholder="Unlimited" />
                      </div>
                    </div>

                    <div className="form-row-2">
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
                        <label htmlFor="plan-sla">Support Response Target</label>
                        <input id="plan-sla" value={supportSlaLabel} onChange={(e) => setSupportSlaLabel(e.target.value)} placeholder="Email (1 business day)" />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-order">Display Order</label>
                        <input id="plan-order" type="number" min="1" value={displayOrder} onChange={(e) => setDisplayOrder(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="plan-badge-label">Badge Text</label>
                        <input id="plan-badge-label" value={badgeLabel} onChange={(e) => setBadgeLabel(e.target.value)} placeholder={planName || 'Defaults to plan name'} />
                      </div>
                      <div className="field">
                        <label>Badge Color</label>
                        <div className="color-swatches">
                          {BADGE_SWATCHES.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`color-swatch ${badgeColor.toUpperCase() === swatch.hex.toUpperCase() ? 'is-selected' : ''}`}
                              style={{
                                background:
                                  swatch.hex === '#D4AF37'
                                    ? 'linear-gradient(135deg, #D4AF37 0%, #B37E08 100%)'
                                    : swatch.hex,
                              }}
                              onClick={() => setBadgeColor(swatch.hex)}
                              title={swatch.name}
                              aria-label={`Select badge color ${swatch.name}`}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="field">
                        <label htmlFor="plan-pricing-status">Pricing Status</label>
                        <select id="plan-pricing-status" value={pricingStatus} onChange={(e) => setPricingStatus(e.target.value as 'provisional' | 'approved')}>
                          <option value="provisional">Draft / Provisional</option>
                          <option value="approved">Approved</option>
                        </select>
                      </div>
                      <div className="field">
                        <label htmlFor="plan-status">Availability</label>
                        <select id="plan-status" value={planStatus} onChange={(e) => setPlanStatus(e.target.value as 'active' | 'archived')}>
                          <option value="active">Active</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                    </div>

                    <div className="entitlement-grid">
                      <label className={`entitlement-chip ${isPrimaryTier ? 'is-on' : ''}`}>
                        <input type="checkbox" checked={isPrimaryTier} onChange={(e) => setIsPrimaryTier(e.target.checked)} />
                        <span>Show on public /pricing page</span>
                      </label>
                      <label className={`entitlement-chip ${badgePublicVisible ? 'is-on' : ''}`}>
                        <input type="checkbox" checked={badgePublicVisible} onChange={(e) => setBadgePublicVisible(e.target.checked)} />
                        <span>Show badge on public profile</span>
                      </label>
                    </div>

                    <div className="field">
                      <label htmlFor="plan-reason">Audit Note</label>
                      <input
                        id="plan-reason"
                        value={planReason}
                        onChange={(e) => setPlanReason(e.target.value)}
                        placeholder="Short note saved to platform audit log"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="drawer-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setPlanDrawerOpen(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Save size={14} aria-hidden="true" /> {editingPlanId ? 'Save Changes' : 'Create Plan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== ASSIGN ORGANIZATION DRAWER ==================== */}
      {assignTarget && (
        <div
          className="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setAssignTarget(null);
          }}
        >
          <form className="drawer-panel" style={{ maxWidth: 480 }} onSubmit={handleAssignSub}>
            <div className="drawer-header">
              <div>
                <h2 className="drawer-title">Assign Subscription</h2>
                <p className="drawer-subtitle">{assignTarget.organizationName ?? assignTarget.organizationId}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setAssignTarget(null)} aria-label="Close drawer">
                <X size={16} />
              </button>
            </div>
            <div className="drawer-body">
              <div className="field">
                <label htmlFor="assign-plan">Plan (Active Only)</label>
                <select id="assign-plan" value={assignPlanId} onChange={(e) => setAssignPlanId(e.target.value)} required>
                  {activePlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatMoney(p.monthlyPriceCentavos, p.currencyCode)}/mo
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-row-2">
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
              </div>
              <div className="form-row-2">
                <div className="field">
                  <label htmlFor="assign-branch-count">Selected Branches</label>
                  <input id="assign-branch-count" type="number" min="1" value={assignBranchCount} onChange={(e) => setAssignBranchCount(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="ov-branches">Override Max Branches</label>
                  <input id="ov-branches" type="number" min="1" value={overrideBranches} onChange={(e) => setOverrideBranches(e.target.value)} placeholder="Plan default" />
                </div>
                <div className="field">
                  <label htmlFor="ov-staff">Override Max Staff</label>
                  <input id="ov-staff" type="number" min="1" value={overrideStaff} onChange={(e) => setOverrideStaff(e.target.value)} placeholder="Plan default" />
                </div>
                <div className="field">
                  <label htmlFor="ov-storage">Override Storage (MB)</label>
                  <input id="ov-storage" type="number" min="1" value={overrideStorage} onChange={(e) => setOverrideStorage(e.target.value)} placeholder="Plan default" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="assign-reason">Audit Note</label>
                <input id="assign-reason" value={assignReason} onChange={(e) => setAssignReason(e.target.value)} placeholder="Optional note" />
              </div>
            </div>
            <div className="drawer-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setAssignTarget(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Apply Changes</button>
            </div>
          </form>
        </div>
      )}

      {/* ======================== DELETE PLAN MODAL ========================= */}
      {deleteTarget && (
        <div
          className="drawer-backdrop"
          style={{ justifyContent: 'center', alignItems: 'center', padding: 16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setDeleteTarget(null);
          }}
        >
          <form className="modal-card-clean" onSubmit={handleDeletePlan}>
            <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem', color: 'var(--status-danger-ink)' }}>
              Delete Plan: {deleteTarget.name}
            </h2>
            {(orgCountByPlan[deleteTarget.id] ?? 0) > 0 ? (
              <>
                <p style={{ fontSize: '0.86rem', color: 'var(--slate-600)', margin: '0 0 14px' }}>
                  <strong>{orgCountByPlan[deleteTarget.id]} organization(s)</strong> currently use this plan. Choose a replacement plan to move them before deleting.
                </p>
                <div className="field" style={{ marginBottom: 12 }}>
                  <label htmlFor="del-reassign">Move Organizations To</label>
                  <select id="del-reassign" value={deleteReassignId} onChange={(e) => setDeleteReassignId(e.target.value)} required>
                    {activePlans
                      .filter((p) => p.id !== deleteTarget.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatMoney(p.monthlyPriceCentavos, p.currencyCode)}/mo)
                        </option>
                      ))}
                  </select>
                </div>
              </>
            ) : (
              <p style={{ fontSize: '0.86rem', color: 'var(--slate-600)', margin: '0 0 14px' }}>
                No organizations use this plan. Deleting it removes it permanently and records an audit entry.
              </p>
            )}
            <div className="field">
              <label htmlFor="del-reason">Audit Note</label>
              <input id="del-reason" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} placeholder="Reason for deleting plan" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-danger" disabled={busy}>
                <Trash2 size={14} aria-hidden="true" /> Delete Plan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== CONFIRM & ACTIVATE MODAL ====================== */}
      {activateTarget && (
        <div
          className="drawer-backdrop"
          style={{ justifyContent: 'center', alignItems: 'center', padding: 16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setActivateTarget(null);
          }}
        >
          <form className="modal-card-clean" onSubmit={handleActivateOrg}>
            <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Confirm Payment & Activate</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)', margin: '0 0 14px' }}>
              <strong>{activateTarget.organizationName ?? activateTarget.organizationId.slice(0, 8)}</strong> · {activateTarget.plan.name}.
              Locks pricing{actPeriod === 'annual' ? ' for 12 months' : ''} and marks the payment as received.
            </p>
            <div className="form-row-2">
              <div className="field">
                <label htmlFor="act-ref">Payment Reference</label>
                <input id="act-ref" value={actRef} onChange={(e) => setActRef(e.target.value)} required minLength={2} placeholder="GCASH-2026-0001" />
              </div>
              <div className="field">
                <label htmlFor="act-peso">Amount Received</label>
                <div className="peso-input-wrap">
                  <span className="peso-prefix">₱</span>
                  <input id="act-peso" type="number" step="0.01" min="0" value={actPeso} onChange={(e) => setActPeso(e.target.value)} required />
                </div>
              </div>
              <div className="field">
                <label htmlFor="act-period">Billing Period</label>
                <select id="act-period" value={actPeriod} onChange={(e) => setActPeriod(e.target.value as 'monthly' | 'annual')}>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual (12-mo lock)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="act-br">Confirmed Branches</label>
                <input id="act-br" type="number" min="1" value={actBranches} onChange={(e) => setActBranches(e.target.value)} required />
              </div>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="act-reason">Verification Note</label>
              <input id="act-reason" value={actReason} onChange={(e) => setActReason(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActivateTarget(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <CheckCircle2 size={14} aria-hidden="true" /> Confirm & Activate
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ====================== MANUAL BILLING MODAL ======================== */}
      {billTarget && (
        <div
          className="drawer-backdrop"
          style={{ justifyContent: 'center', alignItems: 'center', padding: 16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setBillTarget(null);
          }}
        >
          <form className="modal-card-clean" onSubmit={handleRecordBilling}>
            <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Log Manual Payment</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)', margin: '0 0 16px' }}>
              <strong>{billTarget.organizationName ?? billTarget.organizationId.slice(0, 8)}</strong> · Manual offline payment record (Bank transfer, GCash, or Cash).
            </p>
            <div className="form-row-2">
              <div className="field">
                <label htmlFor="bill-type">Type</label>
                <select id="bill-type" value={billType} onChange={(e) => setBillType(e.target.value as typeof billType)}>
                  <option value="payment">Payment</option>
                  <option value="invoice">Invoice</option>
                  <option value="credit">Credit</option>
                  <option value="failed_payment">Failed Payment</option>
                  <option value="adjustment">Adjustment</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="bill-status">Status</label>
                <select id="bill-status" value={billStatus} onChange={(e) => setBillStatus(e.target.value as typeof billStatus)}>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="voided">Voided</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="bill-peso">Amount (PHP)</label>
                <div className="peso-input-wrap">
                  <span className="peso-prefix">₱</span>
                  <input id="bill-peso" type="number" step="0.01" min="0" value={billPeso} onChange={(e) => setBillPeso(e.target.value)} required placeholder="1290" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="bill-ref">Reference #</label>
                <input id="bill-ref" value={billRef} onChange={(e) => setBillRef(e.target.value)} placeholder="OR / GCash Ref" />
              </div>
            </div>
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="bill-notes">Notes (optional)</label>
              <input id="bill-notes" value={billNotes} onChange={(e) => setBillNotes(e.target.value)} placeholder="Optional memo" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setBillTarget(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Record Entry</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(statusToggleTarget)}
        title={statusToggleTarget?.nextStatus === 'archived' ? 'Archive plan?' : 'Restore plan?'}
        description={`Set "${statusToggleTarget?.plan.name}" (${statusToggleTarget?.plan.code}) to ${statusToggleTarget?.nextStatus}? Existing organizations keep all records.`}
        confirmLabel={statusToggleTarget?.nextStatus === 'archived' ? 'Archive Plan' : 'Restore Plan'}
        danger={statusToggleTarget?.nextStatus === 'archived'}
        busy={busy}
        onConfirm={() => void handleTogglePlanStatus()}
        onCancel={() => setStatusToggleTarget(null)}
      />
    </div>
  );
}
