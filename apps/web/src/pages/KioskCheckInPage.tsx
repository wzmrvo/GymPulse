import {
  formatCentavos,
  type KioskBranchInfoDto,
  type KioskCheckInResultDto,
  type KioskCheckOutResultDto,
  type PaymentMethod,
} from '@gympulse/shared';
import {
  CheckCircle2,
  Copy,
  LogIn,
  LogOut,
  QrCode,
  Sparkles,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LoadingState, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

type KioskTab = 'check_in' | 'check_out';
type VisitorMode = 'new_walk_in' | 'existing_member';
type SelectionKind = 'active_membership' | 'walk_in_day' | 'plan';

function durationLabel(durationType: string, days: number | null): string {
  if (durationType === 'custom' && days) return `${days} day(s)`;
  return durationType.charAt(0).toUpperCase() + durationType.slice(1);
}

export function KioskCheckInPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState<KioskBranchInfoDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [tab, setTab] = useState<KioskTab>('check_in');
  const [mode, setMode] = useState<VisitorMode>('new_walk_in');
  const [selectionKind, setSelectionKind] = useState<SelectionKind>('walk_in_day');
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');

  const [fullName, setFullName] = useState('');
  const [phoneE164, setPhoneE164] = useState('');
  const [gymIdInput, setGymIdInput] = useState('');
  const [checkOutGymId, setCheckOutGymId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [checkInResult, setCheckInResult] = useState<KioskCheckInResultDto | null>(null);
  const [checkOutResult, setCheckOutResult] = useState<KioskCheckOutResultDto | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [confirmCheckInOpen, setConfirmCheckInOpen] = useState(false);
  const [confirmCheckOutOpen, setConfirmCheckOutOpen] = useState(false);

  const dailyPlan = info?.plans.find((p) => p.durationType === 'daily') ?? null;
  const hasDailyPlan = Boolean(dailyPlan);

  useEffect(() => {
    setLoading(true);
    setLoadError('');
    apiRequest<{ data: KioskBranchInfoDto }>(`/kiosk/${encodeURIComponent(token)}`)
      .then((res) => {
        setInfo(res.data);
        if (res.data.paymentMethods[0]) setPaymentMethod(res.data.paymentMethods[0]);
        const foundDaily = res.data.plans.find((p) => p.durationType === 'daily');
        if (foundDaily) {
          setSelectionKind('plan');
          setSelectedPlanId(foundDaily.id);
        } else {
          setSelectionKind('walk_in_day');
          setSelectedPlanId('');
        }
      })
      .catch((err) =>
        setLoadError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load gym check-in page. Please ask the front desk.',
        ),
      )
      .finally(() => setLoading(false));
  }, [token]);

  const accent = info?.branding?.accentColor ?? '#0066FF';

  const handleExit = () => {
    setConfirmExitOpen(false);
    window.close();
    // If browser blocks closing a non-script-opened tab, navigate home safely.
    window.setTimeout(() => navigate('/'), 120);
  };

  const selectedPlanObj =
    selectionKind === 'plan' ? info?.plans.find((p) => p.id === selectedPlanId) ?? null : null;

  const describeSelection = (): string => {
    if (selectionKind === 'active_membership') return 'Active Membership';
    if (selectionKind === 'walk_in_day') {
      return info?.walkInRateCentavos !== null && info?.walkInRateCentavos !== undefined
        ? `Walk-In Day Pass (${formatCentavos(info.walkInRateCentavos, info.currencyCode)})`
        : 'Walk-In Day Pass';
    }
    if (selectedPlanObj) {
      return `${selectedPlanObj.name} (${formatCentavos(selectedPlanObj.priceCentavos, selectedPlanObj.currencyCode)})`;
    }
    return 'Selected Plan';
  };

  const requestCheckInConfirm = (e: FormEvent) => {
    e.preventDefault();
    setActionError('');
    setConfirmCheckInOpen(true);
  };

  const executeCheckIn = async () => {
    setActionError('');
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        mode,
        selectionType: selectionKind,
        paymentMethod,
      };
      if (mode === 'new_walk_in') {
        payload.fullName = fullName.trim();
        if (phoneE164.trim()) payload.phoneE164 = phoneE164.trim();
      } else {
        payload.gymId = gymIdInput.trim();
      }
      if (selectionKind === 'plan') {
        payload.planId = selectedPlanId;
      }

      const res = await apiRequest<{ data: KioskCheckInResultDto }>(
        `/kiosk/${encodeURIComponent(token)}/check-in`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setCheckInResult(res.data);
      setCopiedId(false);
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Check-in failed');
    } finally {
      setSubmitting(false);
      setConfirmCheckInOpen(false);
    }
  };

  const requestCheckOutConfirm = (e: FormEvent) => {
    e.preventDefault();
    setActionError('');
    setConfirmCheckOutOpen(true);
  };

  const executeCheckOut = async () => {
    setActionError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ data: KioskCheckOutResultDto }>(
        `/kiosk/${encodeURIComponent(token)}/check-out`,
        {
          method: 'POST',
          body: JSON.stringify({ gymId: checkOutGymId.trim() }),
        },
      );
      setCheckOutResult(res.data);
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Check-out failed');
    } finally {
      setSubmitting(false);
      setConfirmCheckOutOpen(false);
    }
  };

  const copyGymId = async (id: string) => {
    await navigator.clipboard?.writeText(id).catch(() => undefined);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 2000);
  };

  const switchMode = (next: VisitorMode) => {
    setMode(next);
    if (next === 'new_walk_in' && selectionKind === 'active_membership') {
      if (dailyPlan) {
        setSelectionKind('plan');
        setSelectedPlanId(dailyPlan.id);
      } else {
        setSelectionKind('walk_in_day');
        setSelectedPlanId('');
      }
    } else if (next === 'existing_member') {
      setSelectionKind('active_membership');
      setSelectedPlanId('');
    }
  };

  if (loading) {
    return (
      <div className="auth-page">
        <div style={{ width: '100%', maxWidth: 460 }}>
          <LoadingState label="Opening branch check-in..." />
        </div>
      </div>
    );
  }

  if (loadError || !info) {
    return (
      <div className="auth-page">
        <div className="auth-card" style={{ textAlign: 'center' }}>
          <XCircle size={36} style={{ color: 'var(--status-danger-ink)', marginBottom: 8 }} aria-hidden="true" />
          <h1 style={{ margin: '0 0 8px', fontSize: '1.25rem' }}>QR Link Unavailable</h1>
          <p style={{ margin: '0 0 18px', color: 'var(--slate-600)', fontSize: '0.9rem' }}>
            {loadError || 'This entrance QR link is invalid or inactive. Please check with the front desk.'}
          </p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/')}>
            <X size={15} aria-hidden="true" />
            <span>Exit</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="auth-page"
      style={{
        alignItems: 'flex-start',
        paddingTop: 28,
        paddingBottom: 40,
        background: `radial-gradient(circle at 15% 10%, ${accent}18, transparent 42%), var(--bg-page)`,
      }}
    >
      <div
        className="auth-card"
        style={{ maxWidth: 500, borderTop: `5px solid ${accent}`, padding: 24 }}
      >
        {/* Gym Header with Exit Button */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 14,
                background: info.logoUrl ? '#fff' : accent,
                color: '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '1.2rem',
                overflow: 'hidden',
                border: '1px solid var(--border)',
                flexShrink: 0,
              }}
            >
              {info.logoUrl ? (
                <img
                  src={info.logoUrl}
                  alt={`${info.organizationName} logo`}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                info.organizationName.trim().slice(0, 2).toUpperCase()
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: '1.25rem', lineHeight: 1.2 }}>
                {info.organizationName}
              </h1>
              <div style={{ fontSize: '0.82rem', color: 'var(--slate-500)', marginTop: 2 }}>
                {info.branchName} ({info.branchCode})
              </div>
              {info.branding?.tagline && (
                <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)', marginTop: 2 }}>
                  {info.branding.tagline}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setConfirmExitOpen(true)}
            aria-label="Exit kiosk"
            style={{ flexShrink: 0 }}
          >
            <X size={15} aria-hidden="true" />
            <span>Exit</span>
          </button>
        </div>

        {/* Check In / Check Out Tabs */}
        <div className="actions-row" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`btn btn-frontdesk ${tab === 'check_in' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, background: tab === 'check_in' ? accent : undefined }}
            onClick={() => {
              setTab('check_in');
              setActionError('');
              setCheckOutResult(null);
            }}
          >
            <LogIn size={17} aria-hidden="true" />
            <span>Check In</span>
          </button>
          <button
            type="button"
            className={`btn btn-frontdesk ${tab === 'check_out' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1, background: tab === 'check_out' ? accent : undefined }}
            onClick={() => {
              setTab('check_out');
              setActionError('');
              setCheckInResult(null);
            }}
          >
            <LogOut size={17} aria-hidden="true" />
            <span>Check Out</span>
          </button>
        </div>

        {actionError && (
          <div className="alert alert-error" role="alert">
            <XCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {tab === 'check_in' ? (
          checkInResult ? (
            <div
              style={{
                borderRadius: 14,
                border: '1px solid var(--status-success-border)',
                background: 'var(--status-success-bg)',
                padding: 18,
                color: 'var(--status-success-ink)',
                textAlign: 'center',
              }}
            >
              <CheckCircle2 size={38} style={{ marginBottom: 6 }} aria-hidden="true" />
              <h2 style={{ margin: '0 0 4px', fontSize: '1.25rem' }}>
                Welcome, {checkInResult.firstName}!
              </h2>
              <div style={{ fontSize: '0.88rem', marginBottom: 14 }}>
                Checked in at <strong>{checkInResult.branchName}</strong> · {checkInResult.planLabel}
              </div>

              <div
                style={{
                  background: '#ffffff',
                  borderRadius: 10,
                  padding: 14,
                  color: 'var(--ink-900)',
                  border: '1px solid var(--status-success-border)',
                  marginBottom: 14,
                }}
              >
                <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--slate-500)', fontWeight: 700 }}>
                  Save Your Gym ID for Check-Out & Next Visit
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 6 }}>
                  <code style={{ fontSize: '1.25rem', fontWeight: 800, padding: '6px 12px' }}>
                    {checkInResult.gymId}
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyGymId(checkInResult.gymId)}
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>{copiedId ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: 6 }}>
                  {new Date(checkInResult.checkInAt).toLocaleString()}
                </div>
              </div>

              {checkInResult.paymentPending && checkInResult.paymentDueCentavos !== null && (
                <div className="alert alert-info" style={{ textAlign: 'left', marginBottom: 14 }}>
                  <Sparkles size={17} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                  <span>
                    Please pay{' '}
                    <strong>
                      {formatCentavos(checkInResult.paymentDueCentavos, checkInResult.currencyCode)}
                    </strong>{' '}
                    at the front desk. Your check-in is logged and waiting for confirmation.
                  </span>
                </div>
              )}

              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%' }}
                onClick={() => {
                  setCheckInResult(null);
                  setFullName('');
                  setPhoneE164('');
                  setGymIdInput('');
                }}
              >
                Done
              </button>
            </div>
          ) : (
            <form className="form-grid" onSubmit={requestCheckInConfirm}>
              <div className="filter-chips" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className={`filter-chip ${mode === 'new_walk_in' ? 'active' : ''}`}
                  onClick={() => switchMode('new_walk_in')}
                >
                  <UserPlus size={13} aria-hidden="true" />
                  <span>New Walk-In / First Visit</span>
                </button>
                <button
                  type="button"
                  className={`filter-chip ${mode === 'existing_member' ? 'active' : ''}`}
                  onClick={() => switchMode('existing_member')}
                >
                  <Users size={13} aria-hidden="true" />
                  <span>Returning Member</span>
                </button>
              </div>

              {mode === 'new_walk_in' ? (
                <>
                  <div className="field">
                    <label htmlFor="k-name">Your Full Name</label>
                    <input
                      id="k-name"
                      required
                      minLength={2}
                      placeholder="e.g., Maria Santos"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="k-phone">Mobile Number (optional, e.g., +639171234567)</label>
                    <input
                      id="k-phone"
                      placeholder="+639..."
                      value={phoneE164}
                      onChange={(e) => setPhoneE164(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="field">
                  <label htmlFor="k-gymid">Your Gym ID (e.g., GYM-000001)</label>
                  <input
                    id="k-gymid"
                    required
                    placeholder="GYM-000001"
                    value={gymIdInput}
                    onChange={(e) => setGymIdInput(e.target.value.toUpperCase())}
                  />
                </div>
              )}

              <div className="field">
                <label>Select Pass or Plan</label>
                <div style={{ display: 'grid', gap: 8 }}>
                  {mode === 'existing_member' && (
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '11px 12px',
                        borderRadius: 10,
                        border:
                          selectionKind === 'active_membership'
                            ? `2px solid ${accent}`
                            : '1px solid var(--border-strong)',
                        background:
                          selectionKind === 'active_membership' ? `${accent}0d` : '#fff',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="radio"
                          name="pass_choice"
                          checked={selectionKind === 'active_membership'}
                          onChange={() => {
                            setSelectionKind('active_membership');
                            setSelectedPlanId('');
                          }}
                        />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                            Use My Active Membership
                          </div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                            Check in with your existing plan
                          </div>
                        </div>
                      </div>
                      <StatusChip tone="success" label="Active" />
                    </label>
                  )}

                  {/* Only show fallback Walk-In Day Pass when owner has NOT created a Daily plan */}
                  {!hasDailyPlan && (
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '11px 12px',
                        borderRadius: 10,
                        border:
                          selectionKind === 'walk_in_day'
                            ? `2px solid ${accent}`
                            : '1px solid var(--border-strong)',
                        background: selectionKind === 'walk_in_day' ? `${accent}0d` : '#fff',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <input
                          type="radio"
                          name="pass_choice"
                          checked={selectionKind === 'walk_in_day'}
                          onChange={() => {
                            setSelectionKind('walk_in_day');
                            setSelectedPlanId('');
                          }}
                        />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                            Walk-In Day Pass
                          </div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                            Single-day gym access
                          </div>
                        </div>
                      </div>
                      <strong className="tabular-nums" style={{ fontSize: '0.9rem' }}>
                        {info.walkInRateCentavos !== null
                          ? formatCentavos(info.walkInRateCentavos, info.currencyCode)
                          : 'Front desk rate'}
                      </strong>
                    </label>
                  )}

                  {info.plans.map((plan) => {
                    const checked = selectionKind === 'plan' && selectedPlanId === plan.id;
                    return (
                      <label
                        key={plan.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '11px 12px',
                          borderRadius: 10,
                          border: checked
                            ? `2px solid ${accent}`
                            : '1px solid var(--border-strong)',
                          background: checked ? `${accent}0d` : '#fff',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <input
                            type="radio"
                            name="pass_choice"
                            checked={checked}
                            onChange={() => {
                              setSelectionKind('plan');
                              setSelectedPlanId(plan.id);
                            }}
                          />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                              {plan.name}
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--slate-500)' }}>
                              {durationLabel(plan.durationType, plan.durationDays)} membership
                            </div>
                          </div>
                        </div>
                        <strong className="tabular-nums" style={{ fontSize: '0.9rem' }}>
                          {formatCentavos(plan.priceCentavos, plan.currencyCode)}
                        </strong>
                      </label>
                    );
                  })}
                </div>
              </div>

              {selectionKind !== 'active_membership' && (
                <div className="field">
                  <label htmlFor="k-pay">Payment Method (pay at front desk)</label>
                  <select
                    id="k-pay"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  >
                    {info.paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m.replace(/_/g, ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-frontdesk"
                style={{ width: '100%', background: accent }}
                disabled={submitting || (selectionKind === 'plan' && !selectedPlanId)}
              >
                <QrCode size={18} aria-hidden="true" />
                <span>{submitting ? 'Checking In...' : 'Check In Now'}</span>
              </button>
            </form>
          )
        ) : checkOutResult ? (
          <div
            style={{
              borderRadius: 14,
              border: '1px solid var(--status-success-border)',
              background: 'var(--status-success-bg)',
              padding: 18,
              color: 'var(--status-success-ink)',
              textAlign: 'center',
            }}
          >
            <CheckCircle2 size={38} style={{ marginBottom: 6 }} aria-hidden="true" />
            <h2 style={{ margin: '0 0 4px', fontSize: '1.22rem' }}>
              See you next workout, {checkOutResult.firstName}!
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: '0.88rem' }}>
              Checked out of <strong>{checkOutResult.branchName}</strong> · Duration:{' '}
              <strong>{checkOutResult.durationMinutes ?? 0} min</strong>
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%' }}
              onClick={() => {
                setCheckOutResult(null);
                setCheckOutGymId('');
              }}
            >
              Done
            </button>
          </div>
        ) : (
          <form className="form-grid" onSubmit={requestCheckOutConfirm}>
            <div className="field">
              <label htmlFor="k-out-id">Enter Your Gym ID</label>
              <input
                id="k-out-id"
                required
                placeholder="GYM-000001"
                value={checkOutGymId}
                onChange={(e) => setCheckOutGymId(e.target.value.toUpperCase())}
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary btn-frontdesk"
              style={{ width: '100%', background: accent }}
              disabled={submitting || !checkOutGymId.trim()}
            >
              <LogOut size={18} aria-hidden="true" />
              <span>{submitting ? 'Checking Out...' : 'Check Out Now'}</span>
            </button>
          </form>
        )}

        <div className="auth-trust-row">
          <BrandLogo variant="icon" size={18} />
          <span>Powered by GYMPULSE · Instant Front-Desk Sync</span>
        </div>
      </div>

      <ConfirmDialog
        open={confirmExitOpen}
        title="Exit Check-In Kiosk?"
        description="Leave the member self-check-in portal and return to the previous screen or GYMPULSE?"
        confirmLabel="Exit Kiosk"
        onConfirm={handleExit}
        onCancel={() => setConfirmExitOpen(false)}
      />

      <ConfirmDialog
        open={confirmCheckInOpen}
        title="Confirm Check-In"
        description={
          mode === 'new_walk_in'
            ? `Register and check in "${fullName.trim()}" at ${info.branchName} with ${describeSelection()}?${selectionKind !== 'active_membership' ? ` Payment method: ${paymentMethod.replace(/_/g, ' ').toUpperCase()} (pay at front desk).` : ''}`
            : `Check in returning member ${gymIdInput.trim()} at ${info.branchName} with ${describeSelection()}?`
        }
        confirmLabel="Confirm Check-In"
        busy={submitting}
        onConfirm={() => void executeCheckIn()}
        onCancel={() => setConfirmCheckInOpen(false)}
      />

      <ConfirmDialog
        open={confirmCheckOutOpen}
        title="Confirm Check-Out"
        description={`Check out Gym ID ${checkOutGymId.trim()} from ${info.branchName}?`}
        confirmLabel="Confirm Check-Out"
        busy={submitting}
        onConfirm={() => void executeCheckOut()}
        onCancel={() => setConfirmCheckOutOpen(false)}
      />
    </div>
  );
}
