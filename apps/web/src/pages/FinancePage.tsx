import {
  formatCentavos,
  type BranchDto,
  type CursorPage,
  type FinancePeriodReportDto,
  type FinanceSummaryDto,
  type MemberDto,
  type MemberPaymentDto,
  type OperatingExpenseDto,
  type PaymentReceiptDto,
} from '@gympulse/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorBanner, LoadingState } from '../components/StateViews';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

export function FinancePage() {
  const { auth, selectedBranchId } = useAuth();
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [members, setMembers] = useState<MemberDto[]>([]);
  const [payments, setPayments] = useState<MemberPaymentDto[]>([]);
  const [expenses, setExpenses] = useState<OperatingExpenseDto[]>([]);
  const [summary, setSummary] = useState<FinanceSummaryDto | null>(null);
  const [periodReport, setPeriodReport] = useState<FinancePeriodReportDto | null>(null);
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [receipt, setReceipt] = useState<PaymentReceiptDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirmPayTarget, setConfirmPayTarget] = useState<MemberPaymentDto | null>(null);
  const [refundTarget, setRefundTarget] = useState<MemberPaymentDto | null>(null);
  const [confirmExpenseOpen, setConfirmExpenseOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const [payForm, setPayForm] = useState({
    branchId: '',
    memberId: '',
    purpose: 'membership' as 'membership' | 'walk_in' | 'freeze_fee' | 'other',
    paymentMethod: 'cash' as 'cash' | 'gcash' | 'bank_transfer' | 'other_manual',
    amountPesos: '1500',
    externalReference: '',
    confirmNow: false,
  });

  const [expForm, setExpForm] = useState({
    branchId: '',
    category: 'utilities',
    description: '',
    amountPesos: '',
    expenseDate: new Date().toISOString().slice(0, 10),
  });

  const isManagerOrOwner = auth?.role === 'owner' || auth?.role === 'branch_manager';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedBranchId !== 'ALL' ? `?branchId=${selectedBranchId}` : '';
      const [bRes, mRes, pRes] = await Promise.all([
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
        apiRequest<CursorPage<MemberDto>>('/members?limit=100'),
        apiRequest<CursorPage<MemberPaymentDto>>(`/finance/payments${qs}`),
      ]);
      setBranches(bRes.data);
      setMembers(mRes.data);
      setPayments(pRes.data);
      if (bRes.data[0]) {
        setPayForm((f) => ({ ...f, branchId: f.branchId || bRes.data[0]!.id }));
        setExpForm((f) => ({ ...f, branchId: f.branchId || bRes.data[0]!.id }));
      }
      if (isManagerOrOwner) {
        const repQs = new URLSearchParams({ period: reportPeriod });
        if (selectedBranchId !== 'ALL') repQs.set('branchId', selectedBranchId);
        const [eRes, sRes, rRes] = await Promise.all([
          apiRequest<{ data: OperatingExpenseDto[] }>(`/finance/expenses${qs}`),
          apiRequest<{ data: FinanceSummaryDto }>(`/finance/summary${qs}`),
          apiRequest<{ data: FinancePeriodReportDto }>(`/finance/reports?${repQs.toString()}`),
        ]);
        setExpenses(eRes.data);
        setSummary(sRes.data);
        setPeriodReport(rRes.data);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load finance data');
    } finally {
      setLoading(false);
    }
  }, [isManagerOrOwner, selectedBranchId, reportPeriod]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiRequest('/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          branchId: payForm.branchId,
          memberId: payForm.memberId || null,
          purpose: payForm.purpose,
          paymentMethod: payForm.paymentMethod,
          amountCentavos: Math.round(Number(payForm.amountPesos) * 100),
          externalReference: payForm.externalReference || null,
          confirmNow: payForm.confirmNow,
        }),
      });
      setSuccess(payForm.confirmNow ? 'Payment confirmed.' : 'Payment saved as pending — confirm after verifying receipt of funds.');
      setPayForm((f) => ({ ...f, externalReference: '' }));
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record payment');
    }
  };

  const handleConfirm = async (id: string) => {
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/finance/payments/${id}/confirm`, { method: 'POST' });
      setSuccess('Payment confirmed and Payment Record numbered.');
      setConfirmPayTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to confirm payment');
    } finally {
      setBusyAction(false);
    }
  };

  const handleViewReceipt = async (id: string) => {
    setError('');
    try {
      const res = await apiRequest<{ data: PaymentReceiptDto }>(`/finance/payments/${id}/receipt`);
      setReceipt(res.data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load Payment Record');
    }
  };

  const handleRefund = async (p: MemberPaymentDto) => {
    const rem = p.amountCentavos - p.refundedCentavos;
    if (rem <= 0) return;
    setError('');
    setBusyAction(true);
    try {
      await apiRequest(`/finance/payments/${p.id}/refunds`, {
        method: 'POST',
        body: JSON.stringify({ amountCentavos: rem, reason: 'full_refund_studio' }),
      });
      setSuccess('Refund recorded retaining original branch.');
      setRefundTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Refund failed');
    } finally {
      setBusyAction(false);
    }
  };

  const requestExpenseConfirm = (e: FormEvent) => {
    e.preventDefault();
    setConfirmExpenseOpen(true);
  };

  const executeExpense = async () => {
    setError('');
    setBusyAction(true);
    try {
      await apiRequest('/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          branchId: expForm.branchId,
          category: expForm.category,
          description: expForm.description,
          amountCentavos: Math.round(Number(expForm.amountPesos) * 100),
          expenseDate: expForm.expenseDate,
        }),
      });
      setSuccess('Operating expense recorded.');
      setExpForm((f) => ({ ...f, description: '', amountPesos: '' }));
      setConfirmExpenseOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to record expense');
    } finally {
      setBusyAction(false);
    }
  };

  if (loading && payments.length === 0) return <LoadingState label="Loading finance..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Payments & Finance</h1>
          <p className="page-subtitle">Gym-to-member domain only. Zero card data stored. Gross ≠ Profit.</p>
        </div>
      </div>

      <ErrorBanner message={error} />
      {success && <div className="alert alert-success">{success}</div>}

      {summary && (
        <div className="grid-4">
          <div className="card">
            <div className="stat-label">Gross Revenue</div>
            <div className="stat-value" style={{ fontSize: '1.4rem' }}>{formatCentavos(summary.grossRevenueCentavos, summary.currencyCode)}</div>
            <div style={{ color: 'var(--ink-muted)', fontSize: '0.82rem' }}>Refunds: −{formatCentavos(summary.refundsCentavos, summary.currencyCode)}</div>
          </div>
          <div className="card">
            <div className="stat-label">Net Revenue</div>
            <div className="stat-value" style={{ fontSize: '1.4rem' }}>{formatCentavos(summary.netRevenueCentavos, summary.currencyCode)}</div>
            <div style={{ color: 'var(--ink-muted)', fontSize: '0.82rem' }}>Gross − Refunds</div>
          </div>
          <div className="card">
            <div className="stat-label">Operating Profit</div>
            <div className="stat-value" style={{ fontSize: '1.4rem' }}>{formatCentavos(summary.operatingProfitCentavos, summary.currencyCode)}</div>
            <div style={{ color: 'var(--ink-muted)', fontSize: '0.82rem' }}>Expenses: −{formatCentavos(summary.operatingExpensesCentavos, summary.currencyCode)}</div>
          </div>
          <div className="card">
            <div className="stat-label">Outstanding Pending</div>
            <div className="stat-value" style={{ fontSize: '1.4rem' }}>
              {formatCentavos(periodReport?.outstandingPendingCentavos ?? 0, summary.currencyCode)}
            </div>
            <div style={{ color: 'var(--ink-muted)', fontSize: '0.82rem' }}>
              {periodReport?.outstandingPendingCount ?? 0} awaiting confirmation
            </div>
          </div>
        </div>
      )}

      {periodReport && (
        <div className="card">
          <div className="page-header" style={{ marginBottom: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.04rem' }}>Period & Branch Revenue Report</h2>
              <p className="page-subtitle" style={{ fontSize: '0.8rem' }}>
                {periodReport.fromDate} → {periodReport.toDate}
              </p>
            </div>
            <div className="filter-chips" style={{ marginBottom: 0 }}>
              {(['daily', 'monthly', 'yearly'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`filter-chip ${reportPeriod === p ? 'active' : ''}`}
                  style={{ textTransform: 'capitalize' }}
                  onClick={() => setReportPeriod(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Gross</th>
                  <th>Refunds</th>
                  <th>Net Revenue</th>
                  <th>Expenses</th>
                  <th>Operating Profit</th>
                </tr>
              </thead>
              <tbody>
                {periodReport.byBranch.map((br) => (
                  <tr key={br.branchId}>
                    <td><strong>{br.branchName}</strong></td>
                    <td className="tabular-nums">{formatCentavos(br.grossRevenueCentavos, periodReport.currencyCode)}</td>
                    <td className="tabular-nums">−{formatCentavos(br.refundsCentavos, periodReport.currencyCode)}</td>
                    <td className="tabular-nums">{formatCentavos(br.netRevenueCentavos, periodReport.currencyCode)}</td>
                    <td className="tabular-nums">−{formatCentavos(br.operatingExpensesCentavos, periodReport.currencyCode)}</td>
                    <td className="tabular-nums"><strong>{formatCentavos(br.operatingProfitCentavos, periodReport.currencyCode)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <form className="card form-grid" onSubmit={handleRecordPayment}>
        <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Record Manual Payment</h2>
        <div className="grid-3">
          <div className="field">
            <label>Branch</label>
            <select value={payForm.branchId} onChange={(e) => setPayForm({ ...payForm, branchId: e.target.value })}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Member (optional for walk-in)</label>
            <select value={payForm.memberId} onChange={(e) => setPayForm({ ...payForm, memberId: e.target.value })}>
              <option value="">Walk-in / Anonymous</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.fullName} ({m.gymId})</option>)}
            </select>
          </div>
          <div className="field">
            <label>Purpose</label>
            <select value={payForm.purpose} onChange={(e) => setPayForm({ ...payForm, purpose: e.target.value as 'membership' | 'walk_in' })}>
              <option value="membership">Membership</option>
              <option value="walk_in">Walk-in</option>
              <option value="freeze_fee">Freeze Fee</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="field">
            <label>Method</label>
            <select value={payForm.paymentMethod} onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value as 'cash' | 'gcash' | 'bank_transfer' })}>
              <option value="cash">Cash</option>
              <option value="gcash">GCash (manual ref)</option>
              <option value="bank_transfer">Bank Transfer</option>
            </select>
          </div>
          <div className="field">
            <label>Amount (PHP)</label>
            <input type="number" step="0.01" min="0.01" required value={payForm.amountPesos} onChange={(e) => setPayForm({ ...payForm, amountPesos: e.target.value })} />
          </div>
          <div className="field">
            <label>External Reference (optional)</label>
            <input value={payForm.externalReference} onChange={(e) => setPayForm({ ...payForm, externalReference: e.target.value })} />
          </div>
        </div>
        <div className="actions-row" style={{ justifyContent: 'space-between' }}>
          <label className="checkbox-item">
            <input type="checkbox" checked={payForm.confirmNow} onChange={(e) => setPayForm({ ...payForm, confirmNow: e.target.checked })} />
            I confirm funds have actually been received
          </label>
          <button type="submit" className="btn btn-primary">Record Payment</button>
        </div>
      </form>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.08rem' }}>Payments</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Receipt</th><th>Member</th><th>Method</th><th>Amount</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td><code>{p.receiptNumber ?? 'pending'}</code></td>
                  <td>{p.memberName ?? 'Walk-in'}</td>
                  <td>{p.paymentMethod}</td>
                  <td>{formatCentavos(p.amountCentavos, p.currencyCode)}{p.refundedCentavos > 0 ? ` (ref ${formatCentavos(p.refundedCentavos, p.currencyCode)})` : ''}</td>
                  <td><span className={`badge ${p.status === 'confirmed' ? 'badge-green' : 'badge-amber'}`}>{p.status}</span></td>
                  <td className="actions-row">
                    {p.status === 'pending' && (
                      <button type="button" className="btn btn-primary" style={{ padding: '4px 8px', fontSize: '0.78rem' }} onClick={() => setConfirmPayTarget(p)}>Confirm</button>
                    )}
                    {p.status === 'confirmed' && (
                      <>
                        <button type="button" className="btn btn-secondary" style={{ padding: '4px 8px', fontSize: '0.78rem' }} onClick={() => handleViewReceipt(p.id)}>Record</button>
                        {isManagerOrOwner && p.refundedCentavos < p.amountCentavos && (
                          <button type="button" className="btn btn-danger" style={{ padding: '4px 8px', fontSize: '0.78rem' }} onClick={() => setRefundTarget(p)}>Refund</button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {isManagerOrOwner && (
        <form className="card form-grid" onSubmit={requestExpenseConfirm}>
          <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Record Operating Expense ({expenses.length} logged)</h2>
          <div className="grid-3">
            <div className="field">
              <label>Branch</label>
              <select value={expForm.branchId} onChange={(e) => setExpForm({ ...expForm, branchId: e.target.value })}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Category</label>
              <input required value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} />
            </div>
            <div className="field">
              <label>Amount (PHP)</label>
              <input type="number" step="0.01" min="0.01" required value={expForm.amountPesos} onChange={(e) => setExpForm({ ...expForm, amountPesos: e.target.value })} />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Description</label>
              <input required value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} />
            </div>
            <div className="field">
              <label>Date</label>
              <input type="date" required value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} />
            </div>
          </div>
          <div><button type="submit" className="btn btn-primary">Record Expense</button></div>
        </form>
      )}

      {receipt && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="alert alert-info" style={{ fontSize: '0.8rem' }}>{receipt.disclaimer}</div>
            <h2 style={{ marginTop: 0 }}>{receipt.organizationName}</h2>
            <p style={{ margin: '4px 0' }}><strong>Record #:</strong> {receipt.receiptNumber}</p>
            <p style={{ margin: '4px 0' }}><strong>Branch:</strong> {receipt.branchName}</p>
            <p style={{ margin: '4px 0' }}><strong>Member:</strong> {receipt.memberName ?? 'Walk-in'}</p>
            <p style={{ margin: '4px 0' }}><strong>Amount:</strong> {formatCentavos(receipt.amountCentavos, receipt.currencyCode)}</p>
            <p style={{ margin: '4px 0' }}><strong>Method:</strong> {receipt.paymentMethod} {receipt.externalReference ? `(${receipt.externalReference})` : ''}</p>
            <p style={{ margin: '4px 0' }}><strong>Paid At:</strong> {new Date(receipt.paidAt).toLocaleString()}</p>
            <div className="actions-row no-print" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => window.print()}>Print</button>
              <button type="button" className="btn btn-primary" onClick={() => setReceipt(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmPayTarget)}
        title="Confirm Payment Received?"
        description={
          confirmPayTarget
            ? `Confirm receipt of ${formatCentavos(confirmPayTarget.amountCentavos, confirmPayTarget.currencyCode)} via ${confirmPayTarget.paymentMethod} from ${confirmPayTarget.memberName ?? 'Walk-in'}? This assigns an immutable Payment Record number.`
            : ''
        }
        confirmLabel="Confirm Payment"
        busy={busyAction}
        onConfirm={() => confirmPayTarget && void handleConfirm(confirmPayTarget.id)}
        onCancel={() => setConfirmPayTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(refundTarget)}
        title="Issue Full Refund?"
        description={
          refundTarget
            ? `Refund ${formatCentavos(refundTarget.amountCentavos - refundTarget.refundedCentavos, refundTarget.currencyCode)} to ${refundTarget.memberName ?? 'Walk-in'}? This permanently appends a refund entry under the original branch.`
            : ''
        }
        confirmLabel="Issue Refund"
        danger
        busy={busyAction}
        onConfirm={() => refundTarget && void handleRefund(refundTarget)}
        onCancel={() => setRefundTarget(null)}
      />

      <ConfirmDialog
        open={confirmExpenseOpen}
        title="Record Operating Expense?"
        description={`Record "${expForm.description}" (${expForm.category}) for PHP ${Number(expForm.amountPesos || 0).toFixed(2)} on ${expForm.expenseDate}?`}
        confirmLabel="Record Expense"
        busy={busyAction}
        onConfirm={() => void executeExpense()}
        onCancel={() => setConfirmExpenseOpen(false)}
      />
    </div>
  );
}
