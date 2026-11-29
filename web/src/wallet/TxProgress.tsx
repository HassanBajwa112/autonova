import { useEffect } from 'react';
import { clsx } from 'clsx';
import { m, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import { Alert, Hash, Spinner } from '../components/ui/index.ts';
import type { TxStage } from './hooks.ts';
import { SuccessMark } from '../motion/Background.tsx';
import { celebrate } from '../motion/Effects.tsx';

const STEPS: { stage: TxStage; label: string; help: string }[] = [
  { stage: 'wallet', label: 'Confirm in MetaMask', help: 'Check the amount in the MetaMask window and approve it.' },
  { stage: 'pending', label: 'Recording on the blockchain', help: 'This usually takes a few seconds.' },
  { stage: 'indexing', label: 'Updating your records', help: 'AutoNova is reading the confirmed transaction.' },
];
const ORDER: TxStage[] = ['wallet', 'pending', 'indexing', 'done'];

/** The finished state: a shield that draws itself, and a quick burst of confetti. */
const Done = ({ message, hash }: { message: string; hash?: string }) => {
  const reduced = useReducedMotion();
  useEffect(() => {
    celebrate();
  }, []);
  return (
    <m.div initial={reduced ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="flex items-center gap-4 rounded-xl bg-success-soft p-4" role="status">
      <SuccessMark className="size-12 shrink-0 text-success" />
      <div className="text-sm">
        <p className="font-medium text-ink">{message}</p>
        {hash && (
          <span className="mt-0.5 inline-flex items-center gap-1 text-ink-2">
            Transaction <Hash value={hash} label="transaction hash" />
          </span>
        )}
      </div>
    </m.div>
  );
};

/** Live progress of a transaction, announced to screen readers as it moves. */
export const TxProgress = ({ stage, hash, error, doneMessage }: { stage: TxStage; hash?: string; error?: string; doneMessage?: string }) => {
  if (stage === 'idle') return null;
  if (stage === 'error') {
    return (
      <Alert tone="danger" title="That didn't go through">
        {error}
      </Alert>
    );
  }
  if (stage === 'done') return <Done message={doneMessage ?? 'Done'} hash={hash} />;
  const current = ORDER.indexOf(stage);
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-4" role="status" aria-live="polite">
      <ol className="space-y-3">
        {STEPS.map((step, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={step.stage} className="flex gap-3">
              <span
                className={clsx(
                  'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2',
                  done && 'border-brand bg-brand text-brand-ink',
                  active && 'border-brand text-brand',
                  !done && !active && 'border-line-strong',
                )}
              >
                {done ? <m.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }}><Check className="size-3.5" aria-hidden /></m.span> : active ? <Spinner className="size-3.5" /> : null}
              </span>
              <div>
                <p className={clsx('text-sm font-semibold', active || done ? 'text-ink' : 'text-ink-3')}>{step.label}</p>
                {active && <p className="text-sm text-ink-2">{step.help}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {hash && (
        <p className="mt-3 border-t border-line pt-3 text-sm text-ink-2">
          Transaction <Hash value={hash} label="transaction hash" />
        </p>
      )}
    </div>
  );
};
