import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      style={{ zIndex: 90 }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div className="modal-card" style={{ maxWidth: 440 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <span
            className={`stat-icon ${danger ? 'stat-icon-danger' : ''}`}
            style={{ width: 38, height: 38, borderRadius: 10 }}
            aria-hidden="true"
          >
            {danger ? <AlertTriangle size={19} /> : <CheckCircle2 size={19} />}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2 id="confirm-title" style={{ margin: '0 0 6px', fontSize: '1.08rem', lineHeight: 1.25 }}>
              {title}
            </h2>
            <p style={{ margin: 0, color: 'var(--slate-600)', fontSize: '0.9rem', lineHeight: 1.48 }}>
              {description}
            </p>
          </div>
        </div>
        <div className="actions-row" style={{ justifyContent: 'flex-end', marginTop: 22 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
