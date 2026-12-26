import { formatCentavos } from '@gympulse/shared';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, KeyRound, Lock, LogOut, QrCode } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';

interface PortalMe {
  gymName: string;
  gymSlug: string;
  homeBranchName: string;
  member: { gymId: string; fullName: string; status: string };
  membership: { planName: string; status: string; startDate: string; endDate: string } | null;
  hasActiveQr: boolean;
  entitlements: { multiBranchInfo: boolean; receiptsDownload: boolean };
}

interface PortalPayment {
  id: string;
  purpose: string;
  paymentMethod: string;
  amountCentavos: number;
  currencyCode: string;
  status: string;
  receiptNumber: string | null;
  paidAt: string | null;
}

interface PortalInstallment {
  id: string;
  seqNumber: number;
  dueDate: string;
  amountDueCentavos: number;
  amountPaidCentavos: number;
  remainingCentavos: number;
  overdue: boolean;
}

const API_BASE = '/api/v1/portal';

async function portalFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string } };
  if (!res.ok) {
    throw new Error(body.error?.message ?? 'Request failed');
  }
  return body.data as T;
}

export function MemberPortalPage() {
  const [params] = useSearchParams();
  const [gymSlug, setGymSlug] = useState(params.get('gym') ?? '');
  const [gymId, setGymId] = useState(params.get('id') ?? '');
  const [code, setCode] = useState('');
  const [me, setMe] = useState<PortalMe | null>(null);
  const [payments, setPayments] = useState<PortalPayment[]>([]);
  const [installments, setInstallments] = useState<PortalInstallment[]>([]);
  const [branches, setBranches] = useState<Array<{ name: string; address: string | null }>>([]);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [receiptMsg, setReceiptMsg] = useState('');

  const loadPortal = useCallback(async () => {
    setLoading(true);
    try {
      const profile = await portalFetch<PortalMe>('/me');
      setMe(profile);
      const [pay, inst, qr] = await Promise.all([
        portalFetch<PortalPayment[]>('/payments'),
        portalFetch<PortalInstallment[]>('/installments'),
        portalFetch<{ qrPayload: string }>('/qr'),
      ]);
      setPayments(pay);
      setInstallments(inst);
      const url = await QRCode.toDataURL(qr.qrPayload, { width: 220, margin: 2 });
      setQrDataUrl(url);
      if (profile.entitlements.multiBranchInfo) {
        portalFetch<Array<{ name: string; address: string | null }>>('/branches')
          .then(setBranches)
          .catch(() => setBranches([]));
      }
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const handleExchange = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await portalFetch('/exchange', {
        method: 'POST',
        body: JSON.stringify({ gymSlug: gymSlug.trim(), gymId: gymId.trim(), code: code.trim() }),
      });
      setCode('');
      await loadPortal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await portalFetch('/logout', { method: 'POST' }).catch(() => undefined);
    setMe(null);
    setQrDataUrl('');
    setPayments([]);
    setInstallments([]);
  };

  const viewReceipt = async (paymentId: string) => {
    setReceiptMsg('');
    try {
      const r = await portalFetch<{ receiptNumber: string; amountCentavos: number; currencyCode: string; disclaimer: string }>(
        `/payments/${paymentId}/receipt`,
      );
      setReceiptMsg(`Receipt ${r.receiptNumber}: ${formatCentavos(r.amountCentavos, r.currencyCode)} — ${r.disclaimer}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Receipt unavailable');
    }
  };

  if (loading) {
    return (
      <main style={{ maxWidth: 420, margin: '0 auto', padding: '40px 16px', textAlign: 'center' }}>
        Loading member pass...
      </main>
    );
  }

  if (!me) {
    return (
      <main style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div className="card" style={{ width: '100%', maxWidth: 380, display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <BrandLogo size={34} showWordmark subtitle="Member Portal" />
          </div>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--slate-600)', textAlign: 'center' }}>
            Enter your gym code, Gym ID, and the one-time access code from your front desk.
          </p>
          {error && <div className="alert alert-error">{error}</div>}
          <form onSubmit={(e) => void handleExchange(e)} style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: '0.82rem' }}>
              Gym Slug
              <input className="input" required placeholder="e.g. bakal-gym" value={gymSlug} onChange={(e) => setGymSlug(e.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: '0.82rem' }}>
              Your Gym ID
              <input className="input" required placeholder="e.g. BKL-0001" value={gymId} onChange={(e) => setGymId(e.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: '0.82rem' }}>
              One-Time Access Code
              <input
                className="input"
                required
                placeholder="XXXX-XXXX"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={submitting} style={{ width: '100%' }}>
              <KeyRound size={15} aria-hidden="true" />
              <span>{submitting ? 'Checking...' : 'Open My Pass'}</span>
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 440, margin: '0 auto', padding: '16px 14px 40px', display: 'grid', gap: 14 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', textTransform: 'uppercase' }}>{me.gymName}</div>
          <h1 style={{ fontSize: '1.15rem', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {me.member.fullName}
          </h1>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleLogout()}>
          <LogOut size={14} aria-hidden="true" />
          <span>Exit</span>
        </button>
      </header>

      {error && <div className="alert alert-error">{error}</div>}
      {receiptMsg && <div className="alert alert-success">{receiptMsg}</div>}

      <section className="card" style={{ textAlign: 'center', display: 'grid', gap: 8, justifyItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', fontWeight: 600 }}>
          <QrCode size={15} aria-hidden="true" />
          <span>Check-In Pass · {me.member.gymId}</span>
        </div>
        {qrDataUrl && <img src={qrDataUrl} alt={`Check-in QR for ${me.member.gymId}`} width={190} height={190} style={{ borderRadius: 8, background: '#fff', padding: 6 }} />}
        <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>
          {me.membership ? (
            <><strong>{me.membership.planName}</strong> · {me.membership.status} · expires {me.membership.endDate}</>
          ) : (
            'No active membership recorded yet.'
          )}
        </div>
      </section>

      {installments.length > 0 && (
        <section className="card" style={{ display: 'grid', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: '0.96rem' }}>Installments Due</h2>
          {installments.map((it) => (
            <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem', borderTop: '1px solid var(--border)', paddingTop: 6 }}>
              <div>
                <div style={{ fontWeight: 600 }}>Installment #{it.seqNumber}</div>
                <div style={{ fontSize: '0.76rem', color: it.overdue ? 'var(--status-danger-ink)' : 'var(--slate-500)' }}>
                  Due {it.dueDate}{it.overdue ? ' · Overdue' : ''}
                </div>
              </div>
              <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {it.remainingCentavos > 0 ? formatCentavos(it.remainingCentavos) : 'Paid'}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: '0.96rem' }}>Payment History</h2>
        {payments.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--slate-500)' }}>No payments recorded yet.</p>
        ) : (
          payments.map((p) => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: '0.84rem', borderTop: '1px solid var(--border)', paddingTop: 6 }}>
              <div>
                <div style={{ fontWeight: 600 }}>{formatCentavos(p.amountCentavos, p.currencyCode)}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>
                  {p.status} · {p.paymentMethod.replace(/_/g, ' ')}
                </div>
              </div>
              {me.entitlements.receiptsDownload ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void viewReceipt(p.id)}>
                  <Download size={12} aria-hidden="true" />
                  <span>Receipt</span>
                </button>
              ) : (
                <span style={{ fontSize: '0.72rem', color: 'var(--slate-400)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <Lock size={11} aria-hidden="true" /> Multi-Branch+
                </span>
              )}
            </div>
          ))
        )}
      </section>

      {me.entitlements.multiBranchInfo && branches.length > 0 && (
        <section className="card" style={{ display: 'grid', gap: 6 }}>
          <h2 style={{ margin: 0, fontSize: '0.96rem' }}>Accessible Branches</h2>
          {branches.map((b) => (
            <div key={b.name} style={{ fontSize: '0.82rem', borderTop: '1px solid var(--border)', paddingTop: 6 }}>
              <strong>{b.name}</strong>{b.address ? ` — ${b.address}` : ''}
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
