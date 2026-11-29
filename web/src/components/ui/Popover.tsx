import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { clsx } from 'clsx';
import { pop } from '../../motion/variants.ts';

/**
 * A small panel that opens when its trigger is clicked, with a springy entrance. Closes on
 * outside click or Escape and returns focus to the trigger. The trigger is rendered by the caller
 * so it can look like a button, an icon or a link.
 */
export const Popover = ({
  trigger,
  children,
  align = 'right',
  width = 'w-80',
  className,
}: {
  trigger: (props: { open: boolean; toggle: () => void; 'aria-expanded': boolean; 'aria-controls': string; 'aria-haspopup': 'dialog' }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  width?: string;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        ref.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={clsx('relative inline-block', className)} ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-controls': id, 'aria-haspopup': 'dialog' })}
      <AnimatePresence>
        {open && (
          <m.div
            id={id}
            role="dialog"
            variants={pop}
            initial="hidden"
            animate="show"
            exit="exit"
            style={{ transformOrigin: align === 'right' ? 'top right' : 'top left' }}
            className={clsx('popup absolute z-40 mt-2 rounded-2xl p-4', width, align === 'right' ? 'right-0' : 'left-0')}
          >
            {children(() => setOpen(false))}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/** A small "?" button that explains something in a popup when clicked. */
export const HelpPopover = ({ label, children }: { label: string; children: ReactNode }) => (
  <Popover
    align="left"
    width="w-72"
    trigger={(props) => (
      <button
        type="button"
        onClick={props.toggle}
        aria-expanded={props['aria-expanded']}
        aria-controls={props['aria-controls']}
        aria-haspopup={props['aria-haspopup']}
        aria-label={label}
        className="flex size-6 items-center justify-center rounded-full border border-line-strong text-xs font-semibold text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
      >
        ?
      </button>
    )}
  >
    {() => <div className="text-sm text-ink-2">{children}</div>}
  </Popover>
);
