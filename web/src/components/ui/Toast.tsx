import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { clsx } from 'clsx';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  tone: Tone;
  title: string;
  description?: string;
}

const ToastContext = createContext<{ notify: (toast: Omit<Toast, 'id'>) => void } | null>(null);

/** Replaces the old `alert()` calls: non-blocking, announced to screen readers, auto-dismissed. */
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const notify = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all.slice(-3), { ...toast, id }]);
      setTimeout(() => dismiss(id), toast.tone === 'error' ? 9000 : 5000);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ notify }), [notify]);
  const icons = { success: CheckCircle2, error: XCircle, info: Info };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end">
        <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon = icons[toast.tone];
          return (
            <m.div
              layout
              key={toast.id}
              initial={{ opacity: 0, y: 24, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className="glass-strong pointer-events-auto flex w-full max-w-sm gap-3 rounded-xl p-4 shadow-lg"
            >
              <Icon className={clsx('mt-0.5 size-5 shrink-0', toast.tone === 'success' && 'text-success', toast.tone === 'error' && 'text-danger', toast.tone === 'info' && 'text-info')} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{toast.title}</p>
                {toast.description && <p className="mt-0.5 text-sm break-words text-ink-2">{toast.description}</p>}
              </div>
              <button type="button" onClick={() => dismiss(toast.id)} className="-m-1 rounded p-1 text-ink-3 hover:text-ink" aria-label="Dismiss notification">
                <X className="size-4" aria-hidden />
              </button>
            </m.div>
          );
        })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context.notify;
};
