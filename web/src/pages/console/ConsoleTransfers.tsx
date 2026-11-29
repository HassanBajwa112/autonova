import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Repeat } from 'lucide-react';
import { api } from '../../api/client.ts';
import { refreshAfterChainChange, useMe, useTransferQueue } from '../../api/queries.ts';
import type { Transfer } from '../../api/types.ts';
import { Alert, Button, Card, EmptyState, Hash, LoadingCard, PageHeader, Plate, StatusBadge, formatDate, useToast } from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const TABS = [
  { value: 'requested', label: 'Needs approval' },
  { value: 'approved', label: 'Waiting for buyer' },
  { value: 'completed', label: 'Completed' },
  { value: '', label: 'All' },
];

const Row = ({ transfer, isAdmin, wallet }: { transfer: Transfer; isAdmin: boolean; wallet?: string }) => {
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const [action, setAction] = useState<'approve' | 'cancel'>();

  const stateIs = (state: string) => async () =>
    (await api.get<{ transfers: Transfer[] }>(`/transfers`)).transfers.some((t) => t.id === transfer.id && t.state === state);

  const run = async (kind: 'approve' | 'cancel') => {
    setAction(kind);
    const receipt = await tx.run(
      kind === 'approve'
        ? { functionName: 'approveTransfer', args: [BigInt(transfer.tokenId)], waitFor: stateIs('approved') }
        : { functionName: 'cancelTransfer', args: [BigInt(transfer.tokenId)], waitFor: stateIs('cancelled') },
    );
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: kind === 'approve' ? `Transfer of ${transfer.plate} approved` : `Transfer of ${transfer.plate} cancelled` });
    }
  };

  const open = transfer.state === 'requested' || transfer.state === 'approved';
  return (
    <li className="space-y-3 px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Plate plate={transfer.plate} />
        <div className="order-last min-w-0 basis-full text-sm sm:order-none sm:basis-0 sm:flex-1">
          <p className="font-semibold">{transfer.fromName ?? 'Unknown'} → {transfer.toName ?? 'Unknown'}</p>
          <p className="text-ink-3">
            Requested {formatDate(transfer.requestedAt, true)}, <Hash value={transfer.requestTxHash} label="request transaction" />
          </p>
        </div>
        <StatusBadge status={transfer.state} />
        {isAdmin && open && (
          <WalletGate expectedAddress={wallet}>
            <div className="flex gap-2">
              {transfer.state === 'requested' && (
                <Button size="sm" loading={tx.busy && action === 'approve'} disabled={tx.busy} onClick={() => void run('approve')}>Approve</Button>
              )}
              <Button size="sm" variant="secondary" loading={tx.busy && action === 'cancel'} disabled={tx.busy} onClick={() => void run('cancel')}>Cancel</Button>
            </div>
          </WalletGate>
        )}
      </div>
      {action && <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage={action === 'approve' ? 'Approved' : 'Cancelled'} />}
    </li>
  );
};

const ConsoleTransfers = () => {
  const { data: me } = useMe();
  const [state, setState] = useState('requested');
  const { data, isLoading, error } = useTransferQueue(state || undefined);
  const isAdmin = me?.role === 'admin';

  return (
    <>
      <PageHeader title="Ownership transfers" description="The contract only accepts requests with all tax paid. Approving lets the buyer complete the transfer." />
      {!isAdmin && <Alert tone="info" className="mb-4">Only administrators can approve or cancel transfers.</Alert>}
      <div role="tablist" aria-label="Filter transfers" className="mb-4 flex w-fit gap-1 overflow-x-auto rounded-xl bg-surface-2 p-1">
        {TABS.map((tab) => (
          <button key={tab.label} role="tab" aria-selected={state === tab.value} onClick={() => setState(tab.value)} className={clsx('shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold', state === tab.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}>
            {tab.label}
          </button>
        ))}
      </div>
      {isLoading && <LoadingCard lines={4} />}
      {error && <Alert tone="danger" title="Couldn't load transfers">{error.message}</Alert>}
      {data && data.length === 0 && <EmptyState icon={Repeat} title="No transfers here" />}
      {data && data.length > 0 && (
        <Card>
          <ul className="divide-y divide-line">{data.map((t) => <Row key={t.id} transfer={t} isAdmin={isAdmin} wallet={me?.walletAddress} />)}</ul>
        </Card>
      )}
    </>
  );
};

export default ConsoleTransfers;
