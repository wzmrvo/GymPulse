import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorBanner, StatusChip } from '../components/StateViews';
import { ApiClientError, apiRequest } from '../lib/api';

interface InspectResult {
  organization: {
    id: string;
    name: string;
    slug: string;
    ownerDisplayName: string;
    status: string;
    defaultTimezone: string;
    currencyCode: string;
  };
  branchCount: number;
  staffCount: number;
  auditRecorded: boolean;
}

export function AdminInspectPage() {
  const [searchParams] = useSearchParams();
  const [organizationId, setOrganizationId] = useState(searchParams.get('orgId') ?? '');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<InspectResult | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmInspectOpen, setConfirmInspectOpen] = useState(false);

  useEffect(() => {
    const orgId = searchParams.get('orgId');
    if (orgId) setOrganizationId(orgId);
  }, [searchParams]);

  const requestInspectConfirm = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setConfirmInspectOpen(true);
  };

  const executeInspect = async () => {
    setError('');
    setResult(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ data: InspectResult }>('/admin/inspect', {
        method: 'POST',
        body: JSON.stringify({ organizationId, reason }),
      });
      setResult(res.data);
      setConfirmInspectOpen(false);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Inspection failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audited Break-Glass Inspect</h1>
          <p className="page-subtitle">
            Every lookup writes an immutable platform audit entry BEFORE reading tenant metadata.
          </p>
        </div>
        <StatusChip tone="warning" icon={ShieldAlert} label="Super Admin Only" />
      </div>

      <ErrorBanner message={error} />

      <form className="card form-grid" onSubmit={requestInspectConfirm}>
        <div className="field">
          <label htmlFor="ins-org">Target Organization UUID</label>
          <input
            id="ins-org"
            required
            placeholder="00000000-0000-0000-0000-000000000000"
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="ins-reason">Justification / Ticket Reference (min 15 characters)</label>
          <textarea
            id="ins-reason"
            required
            minLength={15}
            rows={3}
            placeholder="e.g., Ticket #INC-1042: verify branch count per owner support request"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <ShieldAlert size={16} aria-hidden="true" />
            <span>{submitting ? 'Logging & Inspecting...' : 'Record Audit & Inspect'}</span>
          </button>
        </div>
      </form>

      {result && (
        <div className="card">
          <div className="alert alert-success">
            <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <span>Immutable audit record written before read.</span>
          </div>
          <div className="grid-2" style={{ fontSize: '0.9rem' }}>
            <div>
              <strong>Organization</strong>
              <div>
                {result.organization.name} (<code>{result.organization.slug}</code>)
              </div>
            </div>
            <div>
              <strong>Owner</strong>
              <div>{result.organization.ownerDisplayName}</div>
            </div>
            <div>
              <strong>Status / Locale</strong>
              <div>
                <StatusChip
                  tone={result.organization.status === 'active' ? 'success' : 'warning'}
                  label={result.organization.status}
                />{' '}
                {result.organization.defaultTimezone} · {result.organization.currencyCode}
              </div>
            </div>
            <div>
              <strong>Aggregate Counts</strong>
              <div>
                {result.branchCount} branch(es) · {result.staffCount} staff membership(s)
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmInspectOpen}
        title="Confirm Break-Glass Inspection?"
        description={`This will permanently record an immutable platform audit log entry BEFORE reading metadata for organization ${organizationId.trim()}. Continue?`}
        confirmLabel="Log & Inspect"
        danger
        busy={submitting}
        onConfirm={() => void executeInspect()}
        onCancel={() => setConfirmInspectOpen(false)}
      />
    </div>
  );
}
