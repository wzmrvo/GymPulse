import type { PlatformConfigDto, PlatformConfigVersionDto } from '@gympulse/shared';
import { History, RotateCcw, Save, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PasswordInput } from '../../components/PasswordInput';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

export function AdminConfigCenterPage() {
  const { showToast } = useToast();
  const [configs, setConfigs] = useState<PlatformConfigDto[]>([]);
  const [selected, setSelected] = useState<PlatformConfigDto | null>(null);
  const [versions, setVersions] = useState<PlatformConfigVersionDto[]>([]);
  const [jsonText, setJsonText] = useState('{}');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);

  // Rollback modal
  const [rollbackTarget, setRollbackTarget] = useState<number | null>(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [reauthPassword, setReauthPassword] = useState('');

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ data: PlatformConfigDto[] }>('/admin/configs');
      setConfigs(res.data);
      if (res.data.length > 0 && !selected) {
        const first = res.data[0]!;
        setSelected(first);
        setJsonText(JSON.stringify(first.value, null, 2));
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load platform configurations');
    } finally {
      setLoading(false);
    }
  }, [selected]);

  useEffect(() => {
    void loadConfigs();
  }, [loadConfigs]);

  useEffect(() => {
    if (!selected) return;
    apiRequest<{ data: PlatformConfigVersionDto[] }>(
      `/admin/configs/${encodeURIComponent(selected.configKey)}/versions`,
    )
      .then((res) => setVersions(res.data))
      .catch(() => setVersions([]));
  }, [selected]);

  const handleSave = async () => {
    if (!selected) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(jsonText) as Record<string, unknown>;
    } catch {
      setError('Invalid JSON payload. Please check syntax before saving.');
      setConfirmSave(false);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: PlatformConfigDto }>(
        `/admin/configs/${encodeURIComponent(selected.configKey)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            value: parsed,
            effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : undefined,
            expectedVersion: selected.version,
            reason: reason.trim(),
          }),
        },
      );
      showToast(`Saved ${selected.configKey} (v${res.data.version}).`, 'success');
      setSelected(res.data);
      setJsonText(JSON.stringify(res.data.value, null, 2));
      setReason('');
      setEffectiveFrom('');
      setConfirmSave(false);
      await loadConfigs();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save configuration');
      setConfirmSave(false);
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!selected || rollbackTarget === null) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<{ data: PlatformConfigDto }>(
        `/admin/configs/${encodeURIComponent(selected.configKey)}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetVersion: rollbackTarget,
            reason: rollbackReason.trim(),
            reauthPassword,
          }),
        },
      );
      showToast(`Rolled back ${selected.configKey} to v${rollbackTarget} (now v${res.data.version}).`, 'success');
      setSelected(res.data);
      setJsonText(JSON.stringify(res.data.value, null, 2));
      setRollbackTarget(null);
      setRollbackReason('');
      setReauthPassword('');
      await loadConfigs();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Rollback failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading && configs.length === 0) return <LoadingState label="Loading configuration engine..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Configuration Engine</h1>
          <p className="page-subtitle">
            Persistent, versioned, cached platform policies. Secrets, API keys, and passwords are blocked by design.
          </p>
        </div>
        <StatusChip tone="info" icon={Settings2} label="Versioned & Audited" />
      </div>

      <ErrorBanner message={error} />

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.02rem' }}>Platform Policies ({configs.length})</h2>
          {configs.length === 0 ? (
            <EmptyState icon={Settings2} title="No configurations found" description="Apply migration 0009 to seed platform policies." />
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {configs.map((cfg) => {
                const active = selected?.configKey === cfg.configKey;
                return (
                  <button
                    key={cfg.configKey}
                    type="button"
                    onClick={() => {
                      setSelected(cfg);
                      setJsonText(JSON.stringify(cfg.value, null, 2));
                      setReason('');
                    }}
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 10,
                      border: active ? '2px solid var(--brand-600)' : '1px solid var(--slate-200)',
                      background: active ? 'var(--brand-50, #eff6ff)' : '#fff',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <code>{cfg.configKey}</code>
                      <span style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
                        v{cfg.version} · {cfg.category}
                      </span>
                    </div>
                    {cfg.description && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)', marginTop: 4 }}>
                        {cfg.description}
                      </div>
                    )}
                    {cfg.isProposedDefault && (
                      <div style={{ marginTop: 6 }}>
                        <StatusChip tone="warning" label="Proposed Default" />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gap: 18 }}>
          {selected && (
            <>
              <form
                className="card"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  if (reason.trim().length < 10) {
                    setError('Please enter at least 10 characters explaining this change.');
                    return;
                  }
                  setConfirmSave(true);
                }}
              >
                <div className="page-header" style={{ marginBottom: 10 }}>
                  <h2 style={{ margin: 0, fontSize: '1.02rem' }}>
                    Edit <code>{selected.configKey}</code>
                  </h2>
                  <StatusChip tone="neutral" label={`v${selected.version}`} />
                </div>
                <div className="field">
                  <label htmlFor="cfg-json">Policy Value (JSON)</label>
                  <textarea
                    id="cfg-json"
                    rows={10}
                    style={{ fontFamily: 'monospace', fontSize: '0.84rem' }}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    required
                  />
                </div>
                <div className="field" style={{ marginTop: 10 }}>
                  <label htmlFor="cfg-effective">Effective From (optional future schedule)</label>
                  <input
                    id="cfg-effective"
                    type="datetime-local"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginTop: 10 }}>
                  <label htmlFor="cfg-edit-reason">Audit Reason (min 10 chars)</label>
                  <input
                    id="cfg-edit-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    minLength={10}
                    required
                    placeholder="e.g. Adjust warning storage threshold before pilot"
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy}>
                  <Save size={15} aria-hidden="true" /> Save New Version
                </button>
              </form>

              <div className="card">
                <h2 style={{ marginTop: 0, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <History size={16} aria-hidden="true" /> Version History
                </h2>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Version</th>
                        <th>Effective</th>
                        <th>Reason</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {versions.map((v) => (
                        <tr key={v.id}>
                          <td><strong>v{v.version}</strong></td>
                          <td style={{ fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                            {new Date(v.effectiveFrom).toLocaleString()}
                          </td>
                          <td style={{ fontSize: '0.82rem', color: 'var(--slate-600)' }}>{v.reason}</td>
                          <td>
                            {v.version !== selected.version && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setRollbackTarget(v.version);
                                  setRollbackReason(`Restore prior verified configuration v${v.version}`);
                                }}
                              >
                                <RotateCcw size={13} aria-hidden="true" /> Rollback
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmSave}
        title="Publish configuration version?"
        description={`Save new version of "${selected?.configKey}" with immediate cache invalidation and immutable audit log entry?`}
        confirmLabel="Publish"
        busy={busy}
        onConfirm={() => void handleSave()}
        onCancel={() => setConfirmSave(false)}
      />

      {rollbackTarget !== null && selected && (
        <div className="modal-backdrop" onClick={() => setRollbackTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <h3 style={{ marginTop: 0 }}>
              Rollback {selected.configKey} to v{rollbackTarget}
            </h3>
            <p style={{ fontSize: '0.85rem', color: 'var(--slate-600)' }}>
              Password reauthentication is required to roll back a centralized platform configuration.
            </p>
            <div className="field">
              <label htmlFor="rb-reason">Reason (min 10 chars)</label>
              <input id="rb-reason" value={rollbackReason} onChange={(e) => setRollbackReason(e.target.value)} minLength={10} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="rb-pw">Admin Password Confirmation</label>
              <PasswordInput id="rb-pw" value={reauthPassword} onChange={(e) => setReauthPassword(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setRollbackTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || rollbackReason.trim().length < 10 || reauthPassword.length < 8}
                onClick={() => void handleRollback()}
              >
                Confirm Rollback
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
