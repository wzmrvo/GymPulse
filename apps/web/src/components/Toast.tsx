import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), 4000);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite" aria-relevant="additions">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.tone}`} role="status">
              {t.tone === 'success' && (
                <CheckCircle2
                  size={17}
                  style={{ color: 'var(--status-success-ink)', flexShrink: 0, marginTop: 1 }}
                  aria-hidden="true"
                />
              )}
              {t.tone === 'error' && (
                <XCircle
                  size={17}
                  style={{ color: 'var(--status-danger-ink)', flexShrink: 0, marginTop: 1 }}
                  aria-hidden="true"
                />
              )}
              {t.tone === 'info' && (
                <Info
                  size={17}
                  style={{ color: 'var(--status-info-ink)', flexShrink: 0, marginTop: 1 }}
                  aria-hidden="true"
                />
              )}
              <span>{t.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismiss(t.id)}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return { showToast: () => undefined };
  }
  return ctx;
}
