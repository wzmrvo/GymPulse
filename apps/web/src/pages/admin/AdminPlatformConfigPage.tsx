import type {
  AdminRoleDto,
  AdminUserRoleDto,
  GymRankConfigDto,
  GymRankDisputeDto,
  HelpGuideDto,
  HelpGuideKind,
  SupportTicketDto,
} from '@gympulse/shared';
import { BookOpen, LifeBuoy, Save, ShieldCheck, Sliders, Trophy } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PasswordInput } from '../../components/PasswordInput';
import { EmptyState, ErrorBanner, LoadingState, StatusChip } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { ApiClientError, apiRequest } from '../../lib/api';

export function AdminPlatformConfigPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'gymrank' | 'disputes' | 'roles' | 'cms' | 'support'>('gymrank');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // GymRank Config
  const [cfg, setCfg] = useState<GymRankConfigDto | null>(null);
  const [wVisits, setWVisits] = useState('0.4');
  const [wUnique, setWUnique] = useState('0.3');
  const [wEngage, setWEngage] = useState('0.15');
  const [wConsist, setWConsist] = useState('0.15');
  const [minVisits, setMinVisits] = useState('0');
  const [minMembers, setMinMembers] = useState('0');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [cfgReason, setCfgReason] = useState('');
  const [confirmCfg, setConfirmCfg] = useState(false);

  // Learning Center CMS
  const [guides, setGuides] = useState<HelpGuideDto[]>([]);
  const [gSlug, setGSlug] = useState('');
  const [gKind, setGKind] = useState<HelpGuideKind>('tutorial');
  const [gModule, setGModule] = useState('onboarding');
  const [gTitle, setGTitle] = useState('');
  const [gSummary, setGSummary] = useState('');
  const [gStepsText, setGStepsText] = useState('');
  const [gVideoPlaceholder, setGVideoPlaceholder] = useState('');
  const [gPublished, setGPublished] = useState(true);
  const [confirmGuide, setConfirmGuide] = useState(false);

  // Support Tickets
  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [activeTicket, setActiveTicket] = useState<SupportTicketDto | null>(null);
  const [tStatus, setTStatus] = useState<SupportTicketDto['status']>('in_progress');
  const [tNote, setTNote] = useState('');

  // GymRank Disputes
  const [disputes, setDisputes] = useState<GymRankDisputeDto[]>([]);
  const [activeDispute, setActiveDispute] = useState<GymRankDisputeDto | null>(null);
  const [dStatus, setDStatus] = useState<'under_review' | 'resolved' | 'dismissed'>('resolved');
  const [dNote, setDNote] = useState('');

  // Delegated Admin Roles
  const [roles, setRoles] = useState<AdminRoleDto[]>([]);
  const [admins, setAdmins] = useState<AdminUserRoleDto[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRoleCode, setAssignRoleCode] = useState('billing_admin');
  const [assignRoleReason, setAssignRoleReason] = useState('');
  const [assignRolePw, setAssignRolePw] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cfgRes, guideRes, ticketRes, dispRes, rolesRes, adminsRes] = await Promise.all([
        apiRequest<{ data: GymRankConfigDto }>('/gymrank/config'),
        apiRequest<{ data: HelpGuideDto[] }>('/admin/learning-guides'),
        apiRequest<{ data: SupportTicketDto[] }>('/admin/support/tickets'),
        apiRequest<{ data: GymRankDisputeDto[] }>('/admin/gymrank/disputes'),
        apiRequest<{ data: AdminRoleDto[] }>('/admin/roles'),
        apiRequest<{ data: AdminUserRoleDto[] }>('/admin/admins'),
      ]);
      const c = cfgRes.data;
      setCfg(c);
      setWVisits(String(c.weights.visits));
      setWUnique(String(c.weights.unique_members));
      setWEngage(String(c.weights.engagement));
      setWConsist(String(c.weights.consistency));
      setMinVisits(String(c.minValidVisits));
      setMinMembers(String(c.minActiveMembers));
      setVerifiedOnly(c.requireVerifiedOnly);
      setGuides(guideRes.data);
      setTickets(ticketRes.data);
      setDisputes(dispRes.data);
      setRoles(rolesRes.data);
      setAdmins(adminsRes.data);
      if (adminsRes.data.length > 0 && !assignUserId) {
        setAssignUserId(adminsRes.data[0]!.userId);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load platform configuration');
    } finally {
      setLoading(false);
    }
  }, [assignUserId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async () => {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/admin/gymrank/config', {
        method: 'PATCH',
        body: JSON.stringify({
          weights: {
            visits: Number(wVisits),
            unique_members: Number(wUnique),
            engagement: Number(wEngage),
            consistency: Number(wConsist),
          },
          minValidVisits: Number(minVisits),
          minActiveMembers: Number(minMembers),
          requireVerifiedOnly: verifiedOnly,
          reason: cfgReason.trim(),
        }),
      });
      showToast('GymRank rules updated. Live leaderboard uses new scoring config.', 'success');
      setCfgReason('');
      setConfirmCfg(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update GymRank config');
      setConfirmCfg(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGuide = async () => {
    setBusy(true);
    setError('');
    try {
      const steps = gStepsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiRequest('/admin/learning-guides', {
        method: 'POST',
        body: JSON.stringify({
          slug: gSlug.trim(),
          kind: gKind,
          moduleKey: gModule.trim() || 'general',
          title: gTitle.trim(),
          summary: gSummary.trim(),
          steps,
          videoPlaceholderLabel: gVideoPlaceholder.trim() || null,
          sortOrder: 100,
          isPublished: gPublished,
        }),
      });
      showToast(`Upserted Learning Center guide "${gSlug}".`, 'success');
      setConfirmGuide(false);
      setGSlug('');
      setGTitle('');
      setGSummary('');
      setGStepsText('');
      setGVideoPlaceholder('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save learning guide');
      setConfirmGuide(false);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateTicket = async () => {
    if (!activeTicket) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/admin/support/tickets/${activeTicket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: tStatus,
          resolutionNote: tNote.trim() || null,
        }),
      });
      showToast(`Support ticket status set to ${tStatus}.`, 'success');
      setActiveTicket(null);
      setTNote('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update support ticket');
      setActiveTicket(null);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !cfg) return <LoadingState label="Loading platform controls..." />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">GymRank, Learning CMS & Support</h1>
          <p className="page-subtitle">
            Manage configurable GymRank scoring rules, publish Learning Center guides, and triage gym support tickets.
          </p>
        </div>
        <StatusChip tone="info" icon={Sliders} label="Platform Config" />
      </div>

      <div className="quick-actions" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className={`quick-action-btn ${tab === 'gymrank' ? 'quick-action-btn-primary' : ''}`}
          onClick={() => setTab('gymrank')}
        >
          <Trophy size={15} aria-hidden="true" />
          <span>GymRank Rules</span>
        </button>
        <button
          type="button"
          className={`quick-action-btn ${tab === 'disputes' ? 'quick-action-btn-primary' : ''}`}
          onClick={() => setTab('disputes')}
        >
          <Trophy size={15} aria-hidden="true" />
          <span>Disputes ({disputes.filter((d) => d.status === 'open').length})</span>
        </button>
        <button
          type="button"
          className={`quick-action-btn ${tab === 'roles' ? 'quick-action-btn-primary' : ''}`}
          onClick={() => setTab('roles')}
        >
          <ShieldCheck size={15} aria-hidden="true" />
          <span>Admin Roles ({admins.length})</span>
        </button>
        <button
          type="button"
          className={`quick-action-btn ${tab === 'cms' ? 'quick-action-btn-primary' : ''}`}
          onClick={() => setTab('cms')}
        >
          <BookOpen size={15} aria-hidden="true" />
          <span>Learning Center CMS ({guides.length})</span>
        </button>
        <button
          type="button"
          className={`quick-action-btn ${tab === 'support' ? 'quick-action-btn-primary' : ''}`}
          onClick={() => setTab('support')}
        >
          <LifeBuoy size={15} aria-hidden="true" />
          <span>Support Tickets ({tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length} open)</span>
        </button>
      </div>

      <ErrorBanner message={error} />

      {tab === 'gymrank' && cfg && (
        <form
          className="card"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (cfgReason.trim().length < 10) {
              setError('Please enter at least 10 characters for the GymRank config reason.');
              return;
            }
            setConfirmCfg(true);
          }}
        >
          <div className="page-header" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Configurable GymRank Scoring Rules</h2>
            {cfg.isProposedDefault && <StatusChip tone="warning" label="Proposed Default" />}
          </div>
          <p style={{ marginTop: 0, fontSize: '0.86rem', color: 'var(--slate-600)' }}>
            Final competition rules remain an open product decision. Adjust weights and eligibility thresholds below; all changes write to immutable <code>audit_logs</code>.
          </p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="w-visits">Weight: Visits (0–1)</label>
              <input id="w-visits" type="number" step="0.05" min="0" max="1" value={wVisits} onChange={(e) => setWVisits(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="w-unique">Weight: Unique Members (0–1)</label>
              <input id="w-unique" type="number" step="0.05" min="0" max="1" value={wUnique} onChange={(e) => setWUnique(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="w-engage">Weight: Engagement % (0–1)</label>
              <input id="w-engage" type="number" step="0.05" min="0" max="1" value={wEngage} onChange={(e) => setWEngage(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="w-consist">Weight: Consistency % (0–1)</label>
              <input id="w-consist" type="number" step="0.05" min="0" max="1" value={wConsist} onChange={(e) => setWConsist(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="min-visits">Min Valid Visits Threshold</label>
              <input id="min-visits" type="number" min="0" value={minVisits} onChange={(e) => setMinVisits(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="min-members">Min Active Members Threshold</label>
              <input id="min-members" type="number" min="0" value={minMembers} onChange={(e) => setMinMembers(e.target.value)} />
            </div>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: '0.88rem' }}>
            <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
            <span>Require Super Admin verified badge to appear on leaderboard</span>
          </label>
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="cfg-reason">Audit Reason (min 10 chars)</label>
            <input id="cfg-reason" value={cfgReason} onChange={(e) => setCfgReason(e.target.value)} required minLength={10} placeholder="e.g. Raise minimum visit threshold for monthly season" />
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy}>
            <Save size={15} aria-hidden="true" /> Save Scoring Config
          </button>
        </form>
      )}

      {tab === 'disputes' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>GymRank Disputes</h2>
          {disputes.length === 0 ? (
            <EmptyState icon={Trophy} title="No disputes filed" description="Gym disputes submitted via GymRank governance appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Organization</th>
                    <th>Period</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {disputes.map((d) => (
                    <tr key={d.id}>
                      <td><strong>{d.organizationName ?? d.organizationId.slice(0, 8)}</strong></td>
                      <td><code>{d.period}</code></td>
                      <td style={{ fontSize: '0.84rem' }}>{d.reason}</td>
                      <td><StatusChip tone={d.status === 'resolved' ? 'success' : d.status === 'dismissed' ? 'neutral' : 'warning'} label={d.status} /></td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveDispute(d);
                            setDStatus('resolved');
                            setDNote(d.resolutionNote ?? '');
                          }}
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'roles' && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Delegated Roles Directory</h2>
            <div style={{ display: 'grid', gap: 10 }}>
              {roles.map((r) => (
                <div key={r.code} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--slate-200)' }}>
                  <div><strong>{r.name}</strong> <code>({r.code})</code></div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)' }}>{r.description}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--slate-500)', marginTop: 4 }}>
                    Permissions: {r.permissions.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: 'grid', gap: 16 }}>
            <form
              className="card"
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                setBusy(true);
                setError('');
                try {
                  await apiRequest('/admin/admins/assign-role', {
                    method: 'POST',
                    body: JSON.stringify({
                      userId: assignUserId,
                      roleCode: assignRoleCode,
                      reason: assignRoleReason.trim(),
                      reauthPassword: assignRolePw,
                    }),
                  });
                  showToast('Delegated role assigned.', 'success');
                  setAssignRoleReason('');
                  setAssignRolePw('');
                  await loadAll();
                } catch (err) {
                  setError(err instanceof ApiClientError ? err.message : 'Unable to assign role');
                } finally {
                  setBusy(false);
                }
              }}
            >
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Assign Delegated Admin Role</h2>
              <div className="field">
                <label htmlFor="ar-user">Platform Admin Account</label>
                <select id="ar-user" value={assignUserId} onChange={(e) => setAssignUserId(e.target.value)}>
                  {admins.map((a) => (
                    <option key={a.userId} value={a.userId}>{a.fullName} ({a.email})</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="ar-role">Role</label>
                <select id="ar-role" value={assignRoleCode} onChange={(e) => setAssignRoleCode(e.target.value)}>
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>{r.name}</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="ar-reason">Audit Reason (min 10 chars)</label>
                <input id="ar-reason" value={assignRoleReason} onChange={(e) => setAssignRoleReason(e.target.value)} minLength={10} required />
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="ar-pw">Owner Password Confirmation</label>
                <PasswordInput id="ar-pw" value={assignRolePw} onChange={(e) => setAssignRolePw(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy || !assignUserId}>
                Assign Role
              </button>
            </form>
            <div className="card">
              <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Active Platform Admins</h2>
              {admins.map((a) => (
                <div key={a.userId} style={{ padding: '8px 0', borderBottom: '1px solid var(--slate-100)', fontSize: '0.84rem' }}>
                  <strong>{a.fullName}</strong> ({a.email}) — Roles: <code>{a.roles.join(', ')}</code>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'cms' && (
        <div className="grid-2">
          <form
            className="card"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setConfirmGuide(true);
            }}
          >
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Create / Update Guide</h2>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="g-slug">Slug (lowercase-dashes)</label>
                <input id="g-slug" value={gSlug} onChange={(e) => setGSlug(e.target.value)} required placeholder="qr-setup-guide" />
              </div>
              <div className="field">
                <label htmlFor="g-kind">Kind</label>
                <select id="g-kind" value={gKind} onChange={(e) => setGKind(e.target.value as HelpGuideKind)}>
                  <option value="tutorial">Tutorial</option>
                  <option value="troubleshooting">Troubleshooting</option>
                  <option value="faq">FAQ</option>
                  <option value="recommendation">Recommendation</option>
                  <option value="operational_alert">Operational Alert</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="g-module">Module Key</label>
                <input id="g-module" value={gModule} onChange={(e) => setGModule(e.target.value)} required />
              </div>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="g-title">Title</label>
              <input id="g-title" value={gTitle} onChange={(e) => setGTitle(e.target.value)} required />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="g-summary">Summary</label>
              <textarea id="g-summary" rows={2} value={gSummary} onChange={(e) => setGSummary(e.target.value)} required />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="g-steps">Steps (one per line)</label>
              <textarea id="g-steps" rows={4} value={gStepsText} onChange={(e) => setGStepsText(e.target.value)} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="g-video">Video Placeholder Label (no fabricated URLs)</label>
              <input id="g-video" value={gVideoPlaceholder} onChange={(e) => setGVideoPlaceholder(e.target.value)} placeholder="Video tutorial slot — not yet recorded" />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.88rem' }}>
              <input type="checkbox" checked={gPublished} onChange={(e) => setGPublished(e.target.checked)} />
              <span>Published in tenant Help & Learn</span>
            </label>
            <div style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>Save Guide</button>
            </div>
          </form>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Existing Guides ({guides.length})</h2>
            <div style={{ display: 'grid', gap: 10 }}>
              {guides.map((g) => (
                <div key={g.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--slate-200)', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{g.title}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>
                      <code>{g.slug}</code> · {g.kind} · {g.moduleKey}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <StatusChip tone={g.isPublished ? 'success' : 'neutral'} label={g.isPublished ? 'Published' : 'Draft'} />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setGSlug(g.slug ?? '');
                        setGKind(g.kind);
                        setGModule(g.moduleKey ?? 'general');
                        setGTitle(g.title);
                        setGSummary(g.summary);
                        setGStepsText((g.steps ?? []).join('\n'));
                        setGVideoPlaceholder(g.videoPlaceholderLabel ?? '');
                        setGPublished(g.isPublished ?? true);
                      }}
                    >
                      Edit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'support' && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.04rem' }}>Support Tickets Queue</h2>
          {tickets.length === 0 ? (
            <EmptyState icon={LifeBuoy} title="No support tickets" description="Tickets submitted by gym owners or managers appear here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Created</th>
                    <th>Organization</th>
                    <th>Subject</th>
                    <th>Category</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>{new Date(t.createdAt).toLocaleString()}</td>
                      <td><strong>{t.organizationName ?? t.organizationId.slice(0, 8)}</strong></td>
                      <td>
                        <div>{t.subject}</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)' }}>{t.description}</div>
                        {t.resolutionNote && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--brand-700)', marginTop: 2 }}>Note: {t.resolutionNote}</div>
                        )}
                      </td>
                      <td><code>{t.category}</code></td>
                      <td><StatusChip tone={t.priority === 'urgent' || t.priority === 'high' ? 'danger' : 'neutral'} label={t.priority} /></td>
                      <td><StatusChip tone={t.status === 'resolved' || t.status === 'closed' ? 'success' : 'warning'} label={t.status} /></td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActiveTicket(t);
                            setTStatus(t.status === 'open' ? 'resolved' : t.status);
                            setTNote(t.resolutionNote ?? '');
                          }}
                        >
                          Triage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmCfg}
        title="Update GymRank scoring config?"
        description="The live platform leaderboard will immediately apply the updated weights and eligibility thresholds."
        confirmLabel="Save Rules"
        busy={busy}
        onConfirm={() => void handleSaveConfig()}
        onCancel={() => setConfirmCfg(false)}
      />

      <ConfirmDialog
        open={confirmGuide}
        title="Save Learning Center guide?"
        description={`Save guide "${gTitle}" (${gSlug}) to the CMS? Published guides are visible to all gyms.`}
        confirmLabel="Save Guide"
        busy={busy}
        onConfirm={() => void handleSaveGuide()}
        onCancel={() => setConfirmGuide(false)}
      />

      {activeDispute && (
        <div className="modal-backdrop" onClick={() => setActiveDispute(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <h3 style={{ marginTop: 0 }}>Review GymRank Dispute</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--slate-600)' }}>{activeDispute.reason}</p>
            <div className="field">
              <label htmlFor="d-status">Decision</label>
              <select id="d-status" value={dStatus} onChange={(e) => setDStatus(e.target.value as typeof dStatus)}>
                <option value="under_review">Under Review</option>
                <option value="resolved">Resolved</option>
                <option value="dismissed">Dismissed</option>
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="d-note">Resolution Note</label>
              <textarea id="d-note" rows={3} value={dNote} onChange={(e) => setDNote(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActiveDispute(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || dNote.trim().length < 5}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await apiRequest(`/admin/gymrank/disputes/${activeDispute.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ status: dStatus, resolutionNote: dNote.trim() }),
                    });
                    showToast('Dispute updated.', 'success');
                    setActiveDispute(null);
                    await loadAll();
                  } catch (err) {
                    setError(err instanceof ApiClientError ? err.message : 'Unable to update dispute');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Save Decision
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTicket && (
        <div className="modal-backdrop" onClick={() => setActiveTicket(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <h3 style={{ marginTop: 0 }}>Triage Ticket: {activeTicket.subject}</h3>
            <div className="field">
              <label htmlFor="t-status">Status</label>
              <select id="t-status" value={tStatus} onChange={(e) => setTStatus(e.target.value as SupportTicketDto['status'])}>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="t-note">Resolution Note</label>
              <textarea id="t-note" rows={3} value={tNote} onChange={(e) => setTNote(e.target.value)} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setActiveTicket(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleUpdateTicket()}>
                Update Ticket
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
