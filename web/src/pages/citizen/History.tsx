import { useState } from 'react';
import { Link } from 'react-router';
import { clsx } from 'clsx';
import { formatPkr } from '@taxtron/shared';
import { useHistory } from '../../api/queries.ts';
import type { TxRecord } from '../../api/types.ts';
import { Alert, Card, EmptyState, Hash, LoadingCard, PageHeader, Plate, formatDate } from '../../components/ui/index.ts';

export const KIND_LABEL: Record<string, string> = {
  tax_paid: 'Tax paid',
  vehicle_registered: 'Vehicle registered',
  inspection_approved: 'Inspection passed',
  inspection_revoked: 'Approval withdrawn',
  transfer_requested: 'Transfer requested',
  transfer_approved: 'Transfer approved',
  transfer_cancelled: 'Transfer cancelled',
  transfer_completed: 'Ownership transferred',
  vehicle_status: 'Status changed',
};

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'tax', label: 'Tax' },
  { value: 'ownership', label: 'Ownership' },
] as const;

const describe = (t: TxRecord) => (t.kind === 'tax_paid' ? `${t.year} tax${t.amountPkr ? `, ${formatPkr(t.amountPkr)}` : ''}` : (t.detail ?? ''));

/** SRS: "User can view transaction history (tax and ownership)". */
export const History = () => {
  const [type, setType] = useState<'all' | 'tax' | 'ownership'>('all');
  const { data, isLoading, error } = useHistory(type);

  return (
    <>
      <PageHeader title="History" description="Every tax payment and ownership change, as recorded on the blockchain." />
      <div role="tablist" aria-label="Filter history" className="mb-4 flex w-fit gap-1 rounded-xl bg-surface-2 p-1">
        {TABS.map((tab) => (
          <button key={tab.value} role="tab" aria-selected={type === tab.value} onClick={() => setType(tab.value)} className={clsx('rounded-lg px-3 py-1.5 text-sm', type === tab.value ? 'bg-surface font-medium text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>
            {tab.label}
          </button>
        ))}
      </div>
      {isLoading && <LoadingCard lines={4} />}
      {error && <Alert tone="danger" title="Couldn't load your history">{error.message}</Alert>}
      {data && (
        <Card>
          {data.transactions.length === 0 ? (
            <EmptyState title="Nothing here yet">Payments and ownership changes appear once they are confirmed.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead className="text-left text-ink-3">
                  <tr>
                    <th className="px-5 py-3 font-medium sm:px-6">Date</th>
                    <th className="px-3 py-3 font-medium">Event</th>
                    <th className="px-3 py-3 font-medium">Vehicle</th>
                    <th className="px-5 py-3 text-right font-medium sm:px-6">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {data.transactions.map((t) => (
                    <tr key={t.id} className="border-t border-line">
                      <td className="px-5 py-3 whitespace-nowrap sm:px-6">{formatDate(t.at, true)}</td>
                      <td className="px-3 py-3">
                        <p className="font-medium">{KIND_LABEL[t.kind] ?? t.kind}</p>
                        <p className="text-ink-3">{describe(t)}</p>
                      </td>
                      <td className="px-3 py-3">
                        {t.plate && t.tokenId ? (
                          <Link to={`/vehicles/${t.tokenId}`}>
                            <Plate plate={t.plate} />
                          </Link>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-5 py-3 text-right sm:px-6">
                        <Hash value={t.txHash} label="transaction hash" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
};
