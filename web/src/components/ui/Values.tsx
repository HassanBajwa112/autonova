import { useState } from 'react';
import { formatEther } from 'viem';
import { Check, Copy } from 'lucide-react';
import { formatPkr } from '@taxtron/shared';

/** A price shown the way citizens think about it (PKR), with what the wallet will actually pay. */
export const Money = ({ pkr, wei, className }: { pkr: number; wei?: string | bigint; className?: string }) => (
  <span className={className}>
    <span className="font-medium text-ink">{formatPkr(pkr)}</span>
    {wei !== undefined && <span className="ml-1.5 text-sm text-ink-3">≈ {trimEth(formatEther(BigInt(wei)))} ETH</span>}
  </span>
);

export const trimEth = (eth: string) => {
  const [whole, frac = ''] = eth.split('.');
  const trimmed = frac.slice(0, 6).replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole!;
};

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export const CopyButton = ({ value, label }: { value: string; label: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex rounded-md p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
      aria-label={copied ? 'Copied' : `Copy ${label}`}
    >
      {copied ? <Check className="size-3.5 text-success" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
};

/** A wallet address or transaction hash: shortened, full value on hover, copyable. */
export const Hash = ({ value, label = 'value' }: { value: string; label?: string }) => (
  <span className="inline-flex items-center gap-1 font-mono text-sm">
    <span title={value}>{shortAddress(value)}</span>
    <CopyButton value={value} label={label} />
  </span>
);

export const Plate = ({ plate, size = 'md' }: { plate: string; size?: 'md' | 'lg' }) => (
  <span
    className={
      size === 'lg'
        ? 'inline-block rounded-lg border-[3px] border-ink bg-[#fdfcf4] px-4 py-1.5 font-mono text-2xl font-extrabold tracking-[0.12em] text-[#12211a]'
        : 'inline-block rounded-md border-2 border-ink bg-[#fdfcf4] px-2 py-0.5 font-mono text-sm font-bold tracking-wider text-[#12211a]'
    }
  >
    {plate}
  </span>
);

export const formatDate = (value: string | Date | null | undefined, withTime = false) =>
  value
    ? new Intl.DateTimeFormat('en-PK', {
        dateStyle: 'medium',
        ...(withTime ? { timeStyle: 'short' } : {}),
        timeZone: 'Asia/Karachi',
      }).format(new Date(value))
    : '-';
