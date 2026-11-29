import {
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { clsx } from 'clsx';

const control =
  'block w-full rounded-xl border bg-surface px-3.5 text-ink placeholder:text-ink-3 transition-colors focus:border-brand focus:outline-none focus-visible:outline-2 focus-visible:outline-focus disabled:bg-surface-2 disabled:text-ink-3';
const controlState = (invalid?: boolean) => (invalid ? 'border-danger' : 'border-line-strong hover:border-ink-3');

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  className?: string;
  children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>;
}

/** Label, hint and error wired to the control with ids, so screen readers announce all three. */
export const Field = ({ label, hint, error, optional, className, children }: FieldProps) => {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={clsx('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
        {optional && <span className="ml-1 font-normal text-ink-3">(optional)</span>}
      </label>
      {hint && (
        <p id={hintId} className="text-sm text-ink-3">
          {hint}
        </p>
      )}
      {isValidElement(children)
        ? cloneElement(children, { id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })
        : children}
      {error && (
        <p id={errorId} className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...rest }, ref) => (
  <input ref={ref} className={clsx(control, 'h-11', controlState(rest['aria-invalid'] === true), className)} {...rest} />
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...rest }, ref) => (
    <select ref={ref} className={clsx(control, 'h-11 pr-9', controlState(rest['aria-invalid'] === true), className)} {...rest}>
      {children}
    </select>
  ),
);
Select.displayName = 'Select';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...rest }, ref) => (
    <textarea ref={ref} className={clsx(control, 'min-h-24 py-2.5', controlState(rest['aria-invalid'] === true), className)} {...rest} />
  ),
);
Textarea.displayName = 'Textarea';

/** Map the API's `{ field, message }[]` validation details to a field -> message lookup. */
export const fieldErrors = (details: unknown): Record<string, string> => {
  if (!Array.isArray(details)) return {};
  return Object.fromEntries(
    details
      .filter((d): d is { field: string; message: string } => typeof d?.field === 'string')
      .map((d) => [d.field, d.message]),
  );
};
