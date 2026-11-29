import type { ReactNode } from 'react';
import { clsx } from 'clsx';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';
const tones: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-ink-2',
  brand: 'bg-brand-soft text-brand-soft-ink',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
};

/** Status always has a text label, so meaning never depends on colour alone. */
export const Badge = ({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={clsx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>
);

const STATUS: Record<string, { tone: Tone; label: string }> = {
  submitted: { tone: 'info', label: 'Awaiting inspection' },
  approved: { tone: 'warning', label: 'Fee due' },
  rejected: { tone: 'danger', label: 'Not approved' },
  registered: { tone: 'success', label: 'Registered' },
  Active: { tone: 'success', label: 'Active' },
  Suspended: { tone: 'danger', label: 'Suspended' },
  requested: { tone: 'info', label: 'Awaiting approval' },
  completed: { tone: 'success', label: 'Completed' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
  pending: { tone: 'info', label: 'Pending' },
  accepted: { tone: 'success', label: 'Accepted' },
};

export const StatusBadge = ({ status, label }: { status: string; label?: string }) => {
  const entry = STATUS[status] ?? { tone: 'neutral' as Tone, label: status };
  return <Badge tone={entry.tone}>{label ?? entry.label}</Badge>;
};
