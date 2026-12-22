import type { BranchDto } from '@gympulse/shared';
import {
  CheckCircle2,
  Circle,
  Download,
  FileSpreadsheet,
  Rocket,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBanner, LoadingState, StatusChip } from '../components/StateViews';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiRequest } from '../lib/api';

interface WizardStep {
  key: string;
  title: string;
  description: string;
  href: string;
  completed: boolean;
}

interface WizardPayload {
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  steps: WizardStep[];
  milestones: {
    fiveMembersImported: boolean;
    firstQrCheckIn: boolean;
    firstReminderSent: boolean;
    firstPaymentRecorded: boolean;
  };
  setupImportAddon: {
    code: string;
    name: string;
    priceRangePhp: string;
  };
}

interface DryRunResult {
  jobId: string;
  headers: string[];
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errorRows: number;
  issues: Array<{ rowNumber: number; kind: string; message: string }>;
  quotaCheck: {
    currentUsed: number;
    softCap: number | null;
    projectedUsed: number;
    willExceedSoftCap: boolean;
    message: string;
  };
  previewSample: Array<{ rowNumber: number; fullName: string; phone: string | null; smsConsent: boolean }>;
}

const SAMPLE_CSV = `full_name,phone_e164,notes,sms_consent
Juan Dela Cruz,+639171234567,Morning regular,true
Maria Santos,+639189876543,Prefers email,false`;

export function OnboardingWizardPage() {
  const { auth } = useAuth();
  const { showToast } = useToast();
  const [wizard, setWizard] = useState<WizardPayload | null>(null);
  const [branches, setBranches] = useState<BranchDto[]>([]);
  const [branchId, setBranchId] = useState('');
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [colName, setColName] = useState('full_name');
  const [colPhone, setColPhone] = useState('phone_e164');
  const [colNotes, setColNotes] = useState('notes');
  const [colConsent, setColConsent] = useState('sms_consent');
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [wRes, bRes] = await Promise.all([
        apiRequest<{ data: WizardPayload }>('/onboarding/wizard'),
        apiRequest<{ data: BranchDto[] }>('/branches?status=active'),
      ]);
      setWizard(wRes.data);
      setBranches(bRes.data);
      if (bRes.data[0] && !branchId) setBranchId(bRes.data[0].id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load onboarding wizard');
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFileUpload = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setDryRun(null);
      }
    };
    reader.readAsText(file);
  };

  const downloadTemplate = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gympulse-member-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadErrorsCsv = (job: DryRunResult) => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['row_number,kind,message', ...job.issues.map((i) => [i.rowNumber, i.kind, i.message].map(esc).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import-errors-${job.jobId.slice(0, 8)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runDryRun = async (e: FormEvent) => {
    e.preventDefault();
    if (!branchId) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: DryRunResult }>('/members/import/dry-run', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          csvText,
          mapping: {
            fullName: colName.trim() || 'full_name',
            phone: colPhone.trim() || undefined,
            notes: colNotes.trim() || undefined,
            smsConsent: colConsent.trim() || undefined,
          },
        }),
      });
      setDryRun(res.data);
      showToast(`Dry run complete: ${res.data.validRows} valid, ${res.data.duplicateRows} duplicate, ${res.data.errorRows} error(s).`, 'success');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Dry run failed');
    } finally {
      setBusy(false);
    }
  };

  const commitImport = async () => {
    if (!branchId || !dryRun) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: { importedRows: number } }>('/members/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          csvText,
          idempotencyKey: `ui-imp-${dryRun.jobId}`,
          mapping: {
            fullName: colName.trim() || 'full_name',
            phone: colPhone.trim() || undefined,
            notes: colNotes.trim() || undefined,
            smsConsent: colConsent.trim() || undefined,
          },
          allowSoftGrace: dryRun.quotaCheck.willExceedSoftCap,
        }),
      });
      showToast(`Imported ${res.data.importedRows} member(s) cleanly.`, 'success');
      setDryRun(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Import commit failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !wizard) return <LoadingState label="Loading onboarding wizard..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Rocket size={23} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>Onboarding Wizard</span>
          </h1>
          <p className="page-subtitle">
            Get {auth?.organization?.name ?? 'your gym'} ready in under 15 minutes with guided setup and validated CSV member import.
          </p>
        </div>
        {wizard && (
          <StatusChip
            tone={wizard.completedCount === wizard.totalSteps ? 'success' : 'info'}
            label={`${wizard.completedCount} / ${wizard.totalSteps} Complete (${wizard.progressPct}%)`}
          />
        )}
      </div>

      <ErrorBanner message={error} />

      {wizard && (
        <>
          <section className="card" style={{ marginBottom: 18 }}>
            <div style={{ height: 10, borderRadius: 999, background: 'var(--slate-100)', overflow: 'hidden', marginBottom: 16 }}>
              <div style={{ width: `${wizard.progressPct}%`, height: '100%', background: 'var(--primary-700)' }} />
            </div>
            <div className="grid-2" style={{ gap: 12 }}>
              {wizard.steps.map((s, idx) => (
                <Link
                  key={s.key}
                  to={s.href}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    textDecoration: 'none',
                    color: 'inherit',
                    background: s.completed ? 'var(--success-tint)' : 'var(--surface)',
                  }}
                >
                  {s.completed ? (
                    <CheckCircle2 size={19} style={{ color: 'var(--primary-700)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                  ) : (
                    <Circle size={19} style={{ color: 'var(--slate-400)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                  )}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                      {idx + 1}. {s.title}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>{s.description}</div>
                  </div>
                </Link>
              ))}
            </div>
          </section>

          <section className="card" style={{ marginBottom: 18 }}>
            <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Trial Milestones</h2>
            <div className="grid-4" style={{ gap: 10 }}>
              {[
                ['5 Members Imported', wizard.milestones.fiveMembersImported],
                ['First QR Check-In', wizard.milestones.firstQrCheckIn],
                ['First Reminder Sent', wizard.milestones.firstReminderSent],
                ['First Payment Recorded', wizard.milestones.firstPaymentRecorded],
              ].map(([label, done]) => (
                <div
                  key={label as string}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.84rem',
                    fontWeight: 600,
                    background: done ? 'var(--success-tint)' : 'var(--surface-subtle)',
                  }}
                >
                  {done ? (
                    <CheckCircle2 size={16} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
                  ) : (
                    <Circle size={16} style={{ color: 'var(--slate-400)' }} aria-hidden="true" />
                  )}
                  <span>{label as string}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      <section className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: '1.06rem', display: 'flex', alignItems: 'center', gap: 7 }}>
            <FileSpreadsheet size={18} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <span>CSV Member Import (Dry Run → Commit)</span>
          </h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={downloadTemplate}>
            <Download size={14} aria-hidden="true" /> Download Template
          </button>
        </div>

        <form onSubmit={(e) => void runDryRun(e)} className="form-grid" style={{ gap: 12 }}>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="imp-branch">Target Home Branch</label>
              <select id="imp-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="imp-file">Upload CSV File (optional)</label>
              <input id="imp-file" type="file" accept=".csv,text/csv" onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)} />
            </div>
          </div>

          <div className="grid-4">
            <div className="field">
              <label htmlFor="map-name">Full Name column</label>
              <input id="map-name" value={colName} onChange={(e) => setColName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="map-phone">Phone column</label>
              <input id="map-phone" value={colPhone} onChange={(e) => setColPhone(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="map-notes">Notes column</label>
              <input id="map-notes" value={colNotes} onChange={(e) => setColNotes(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="map-consent">SMS Consent column</label>
              <input id="map-consent" value={colConsent} onChange={(e) => setColConsent(e.target.value)} />
            </div>
          </div>

          <div className="field">
            <label htmlFor="imp-csv">CSV Content</label>
            <textarea
              id="imp-csv"
              rows={5}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setDryRun(null);
              }}
              style={{ fontFamily: 'monospace', fontSize: '0.82rem' }}
            />
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={busy || !branchId}>
              <Upload size={14} aria-hidden="true" /> Run Validation Dry Run
            </button>
            {dryRun && dryRun.validRows > 0 && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void commitImport()}>
                Commit {dryRun.validRows} Valid Member(s)
              </button>
            )}
            {dryRun && dryRun.issues.length > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => downloadErrorsCsv(dryRun)}>
                <Download size={14} aria-hidden="true" /> Download Error Report ({dryRun.issues.length})
              </button>
            )}
          </div>
        </form>

        {dryRun && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <StatusChip tone="info" label={`${dryRun.totalRows} total`} />
              <StatusChip tone="success" label={`${dryRun.validRows} valid`} />
              <StatusChip tone="warning" label={`${dryRun.duplicateRows} duplicate`} />
              <StatusChip tone={dryRun.errorRows > 0 ? 'danger' : 'neutral'} label={`${dryRun.errorRows} errors`} />
            </div>
            <div style={{ fontSize: '0.84rem', color: dryRun.quotaCheck.willExceedSoftCap ? 'var(--status-warning-ink)' : 'var(--slate-600)', marginBottom: 8 }}>
              {dryRun.quotaCheck.message}
            </div>
            {dryRun.issues.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Issue</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dryRun.issues.slice(0, 15).map((iss, idx) => (
                      <tr key={`${iss.rowNumber}-${idx}`}>
                        <td>{iss.rowNumber}</td>
                        <td><code>{iss.kind}</code></td>
                        <td style={{ fontSize: '0.82rem' }}>{iss.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {wizard && (
        <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, background: 'var(--success-tint)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={20} style={{ color: 'var(--primary-700)' }} aria-hidden="true" />
            <div>
              <strong>Need done-for-you migration? {wizard.setupImportAddon.name}</strong>
              <div style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>
                Optional guided onboarding & spreadsheet cleanup ({wizard.setupImportAddon.priceRangePhp}).
              </div>
            </div>
          </div>
          <Link to="/subscription" className="btn btn-secondary btn-sm">Request Add-On</Link>
        </div>
      )}
    </div>
  );
}
