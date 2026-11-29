import type { ReactNode } from 'react';
import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';

export const Spinner = ({ className, label }: { className?: string; label?: string }) => (
  <svg className={clsx('animate-spin', className ?? 'size-5')} viewBox="0 0 24 24" fill="none" role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

type Tone = 'info' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, { box: string; bar: string }> = {
  info: { box: 'bg-info-soft', bar: 'bg-info' },
  success: { box: 'bg-success-soft', bar: 'bg-success' },
  warning: { box: 'bg-warning-soft', bar: 'bg-warning' },
  danger: { box: 'bg-danger-soft', bar: 'bg-danger' },
};

/** A quiet notice: a thin coloured rule and a soft tint, no icon tiles. */
export const Alert = ({
  tone = 'info',
  title,
  children,
  action,
  className,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) => (
  <div className={clsx('relative overflow-hidden rounded-xl py-3.5 pr-4 pl-5', tones[tone].box, className)} role={tone === 'danger' ? 'alert' : 'status'}>
    <span className={clsx('absolute inset-y-3 left-0 w-[3px] rounded-r', tones[tone].bar)} aria-hidden />
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 text-sm">
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-medium text-ink">{title}</p>}
        {children && <div className="text-ink-2">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  </div>
);

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={clsx('shimmer rounded-lg', className ?? 'h-4 w-full')} aria-hidden />
);

export const LoadingCard = ({ lines = 3 }: { lines?: number }) => (
  <div className="glass space-y-3 rounded-[var(--radius-card)] p-6" aria-busy="true" aria-label="Loading">
    <Skeleton className="h-5 w-1/3" />
    {Array.from({ length: lines }, (_, i) => (
      <Skeleton key={i} className={clsx('h-4', i === lines - 1 ? 'w-2/3' : 'w-full')} />
    ))}
  </div>
);

/** An empty screen that invites the next action. `icon` is accepted for API compatibility but kept quiet. */
export const EmptyState = ({
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <div className="px-6 py-12 text-center">
    <img src="/img/empty-garage.webp" alt="" width={800} height={600} loading="lazy" className="mx-auto mb-5 h-28 w-auto rounded-2xl border border-line object-cover" />
    <h3 className="font-medium text-ink">{title}</h3>
    {children && <div className="mx-auto mt-1 max-w-sm text-sm text-ink-3">{children}</div>}
    {action && <div className="mt-6">{action}</div>}
  </div>
);
