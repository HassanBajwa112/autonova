import { useState } from 'react';
import { TRANSACTION_KINDS } from '@taxtron/shared';
import { useAdminTransactions } from '../../api/queries.ts';
import { Alert, Badge, Button, Card, EmptyState, Hash, Input, LoadingCard, PageHeader, Plate, Select, formatDate } from '../../components/ui/index.ts';
import { KIND_LABEL } from '../citizen/History.tsx';

/** SRS: "Admin can monitor all transactions on the blockchain." */
const Transactions = () => {
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [flagged, setFlagged] = useState(false);
  const { data, isLoading, error } = useAdminTransactions(kind, q, flagged);

  return (
    <>
      <PageHeader title="Transactions" description="Every event recorded by the contract, newest first. Refreshes automatically." />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <label htmlFor="tx-kind" className="sr-only">Type</label>
        <Select id="tx-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="h-10 sm:w-52">
          <option value="">All types</option>
          {TRANSACTION_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
        </Select>
        <form role="search" className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); setQ(query.trim()); }}>
          <label htmlFor="tx-search" className="sr-only">Search</label>
          <Input id="tx-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Plate, wallet or transaction hash" className="h-10" />
          <Button type="submit" variant="secondary" size="sm" className="h-10">Search</Button>
        </form>
        <Button variant={flagged ? 'primary' : 'secondary'} size="sm" className="h-10" aria-pressed={flagged} onClick={() => setFlagged((f) => !f)}>
          Flagged only
        </Button>
      </div>
      {isLoading && <LoadingCard lines={5} />}
      {error && <Alert tone="danger" title="Couldn't load transactions">{error.message}</Alert>}
      {data && (
        <>
          <p className="mb-3 text-sm text-ink-3">{data.total} transaction{data.total === 1 ? '' : 's'}</p>
          <Card className="overflow-hidden">
            {data.transactions.length === 0 ? (
              <EmptyState title="No transactions match">Try a different filter.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] text-sm">
                  <thead className="text-left text-ink-3">
                    <tr>
                      <th className="px-4 py-3 font-medium">Time</th>
                      <th className="px-3 py-3 font-medium">Event</th>
                      <th className="px-3 py-3 font-medium">Vehicle</th>
                      <th className="px-3 py-3 font-medium">From to</th>
                      <th className="px-3 py-3 font-medium">Block</th>
                      <th className="px-4 py-3 text-right font-medium">Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.transactions.map((t) => (
                      <tr key={t.id} className="border-t border-line">
                        <td className="px-4 py-3 whitespace-nowrap">{formatDate(t.at, true)}</td>
                        <td className="px-3 py-3">
                          <span className="font-medium">{KIND_LABEL[t.kind] ?? t.kind}</span>
                          {(t.fraudScore ?? 0) >= 0.6 && <Badge tone="danger" className="ml-2">Flagged</Badge>}
                          {t.detail && <p className="text-ink-3">{t.detail}</p>}
                        </td>
                        <td className="px-3 py-3">{t.plate ? <Plate plate={t.plate} /> : '-'}</td>
                        <td className="px-3 py-3 text-ink-2">
                          {t.fromWallet ? <Hash value={t.fromWallet} label="from wallet" /> : '-'}
                          {t.toWallet && <> to <Hash value={t.toWallet} label="to wallet" /></>}
                        </td>
                        <td className="px-3 py-3">{t.blockNumber}</td>
                        <td className="px-4 py-3 text-right"><Hash value={t.txHash} label="transaction hash" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
};

export default Transactions;
