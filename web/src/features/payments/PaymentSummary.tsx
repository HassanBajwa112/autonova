import { formatEther } from 'viem';
import { formatPkr } from '@taxtron/shared';
import { trimEth } from '../../components/ui/index.ts';

export interface PaymentLine {
  label: string;
  pkr: number;
  wei: string | bigint;
}

/** What you are about to pay, in rupees and ETH, shown before any wallet prompt. */
export const PaymentSummary = ({ lines, to = 'AutoNova treasury' }: { lines: PaymentLine[]; to?: string }) => {
  const totalPkr = lines.reduce((sum, l) => sum + l.pkr, 0);
  const totalWei = lines.reduce((sum, l) => sum + BigInt(l.wei), 0n);
  return (
    <div className="rounded-xl border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">Payment summary</caption>
        <tbody>
          {lines.map((line) => (
            <tr key={line.label} className="border-b border-line">
              <th scope="row" className="px-4 py-3 text-left font-normal text-ink-2">
                {line.label}
              </th>
              <td className="px-4 py-3 text-right font-semibold">{formatPkr(line.pkr)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="px-4 py-3 text-left font-semibold">
              You pay
            </th>
            <td className="px-4 py-3 text-right">
              <span className="block text-lg font-bold">{formatPkr(totalPkr)}</span>
              <span className="text-ink-3">{trimEth(formatEther(totalWei))} test ETH</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="border-t border-line bg-surface-2/60 px-4 py-2.5 text-xs text-ink-3">
        Paid to the {to}. MetaMask also shows a small network fee. Any overpayment is refunded automatically by the contract.
      </p>
    </div>
  );
};
