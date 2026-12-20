import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Info,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-label={label}>
      <SkeletonCards count={3} />
    </div>
  );
}

export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div className={count === 4 ? 'grid-4' : count === 2 ? 'grid-2' : 'grid-3'}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton" style={{ width: '48%', height: 12 }} />
          <div className="skeleton" style={{ width: '62%', height: 28 }} />
          <div className="skeleton" style={{ width: '74%', height: 12 }} />
        </div>
      ))}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="alert alert-error" role="alert">
      <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const STATUS_ICON: Record<StatusTone, LucideIcon> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
  info: Info,
  neutral: Info,
};

export function StatusChip({
  tone = 'neutral',
  label,
  icon,
}: {
  tone?: StatusTone;
  label: string;
  icon?: LucideIcon;
}) {
  const Icon = icon ?? STATUS_ICON[tone];
  return (
    <span className={`status-chip status-chip-${tone}`}>
      <Icon size={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function InitialsAvatar({ name, size = 34 }: { name: string; size?: number }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';
  return (
    <span
      className="initials-avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
}: {
  title: string;
  description: string;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon" aria-hidden="true">
        <Icon size={20} />
      </div>
      <p style={{ fontWeight: 600, color: 'var(--ink-900)', margin: 0 }}>{title}</p>
      <p style={{ margin: 0, fontSize: '0.88rem', maxWidth: 380 }}>{description}</p>
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}
