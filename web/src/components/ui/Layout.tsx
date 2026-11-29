import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { clsx } from 'clsx';
import { Check } from 'lucide-react';

/** A frosted-glass panel. The main surface of the interface. */
export const Card = ({ className, children, as: Tag = 'section' }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'article' }) => (
  <Tag className={clsx('glass rounded-[var(--radius-card)]', className)}>{children}</Tag>
);

export const CardHeader = ({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) => (
  <div className={clsx('flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6', className)}>
    <div className="min-w-0">
      <h2 className="text-[0.95rem] font-semibold text-ink">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink-3">{description}</p>}
    </div>
    {action}
  </div>
);

export const CardBody = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={clsx('px-5 py-5 sm:px-6', className)}>{children}</div>
);

/** Page title. `back` renders a small breadcrumb link above it. */
export const PageHeader = ({
  title,
  description,
  action,
  back,
  banner,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  back?: { to: string; label: string };
  /** Sits the header on a soft photographic backdrop; for top-level pages. */
  banner?: boolean;
}) => (
  <div className={clsx('mb-8 flex flex-wrap items-end justify-between gap-4', banner && 'themed-banner rounded-[var(--radius-card)] border border-line p-6 sm:p-8')}>
    <div className="min-w-0">
      {back && (
        <Link to={back.to} className="mb-3 inline-block text-sm text-ink-3 hover:text-ink">
          {back.label}
        </Link>
      )}
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight text-ink">{title}</h1>
      {description && <p className="mt-2 max-w-xl text-ink-2">{description}</p>}
    </div>
    {action && <div className="flex flex-wrap gap-2">{action}</div>}
  </div>
);

/** Label/value pairs in a responsive grid. */
export const Details = ({ items, columns = 2 }: { items: [string, ReactNode][]; columns?: 2 | 3 }) => (
  <dl className={clsx('grid gap-x-8 gap-y-5', columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
    {items.map(([label, value]) => (
      <div key={label} className="min-w-0">
        <dt className="text-sm text-ink-3">{label}</dt>
        <dd className="mt-0.5 break-words text-ink">{value ?? '-'}</dd>
      </div>
    ))}
  </dl>
);

export interface Step {
  label: string;
  description?: string;
}

/** Progress through a multi-step form. Announces the current step to screen readers. */
export const Stepper = ({ steps, current }: { steps: Step[]; current: number }) => (
  <nav aria-label="Progress" className="mb-8">
    <p className="sr-only">
      Step {current + 1} of {steps.length}: {steps[current]?.label}
    </p>
    <ol className="flex items-center gap-3">
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={step.label} className="flex flex-1 items-center gap-3" aria-current={active ? 'step' : undefined}>
            <span
              className={clsx(
                'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                done && 'bg-brand text-brand-ink',
                active && 'bg-ink text-bg',
                !done && !active && 'bg-surface-2 text-ink-3',
              )}
            >
              {done ? <Check className="size-3.5" aria-hidden /> : index + 1}
            </span>
            <span className={clsx('hidden text-sm sm:block', active ? 'font-medium text-ink' : 'text-ink-3')}>{step.label}</span>
            {index < steps.length - 1 && <span className="h-px flex-1 bg-line-strong" aria-hidden />}
          </li>
        );
      })}
    </ol>
  </nav>
);
