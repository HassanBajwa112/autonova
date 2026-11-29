import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Repeat } from 'lucide-react';
import { api } from '../../api/client.ts';
import { refreshAfterChainChange, useMe, useMyTransfers, usePricing } from '../../api/queries.ts';
import type { Transfer, Vehicle } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, EmptyState, LoadingCard, PageHeader, Plate, StatusBadge, formatDate, useToast } from '../../components/ui/index.ts';
import { PaymentSummary } from '../../features/payments/PaymentSummary.tsx';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const CompleteTransfer = ({ transfer }: { transfer: Transfer }) => {
  const { data: pricing } = usePricing();
  const { data: user } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();

  const complete = async () => {
    const receipt = await tx.run({
      functionName: 'completeTransfer',
      args: [BigInt(transfer.tokenId)],
      value: BigInt(pricing!.fees.transferFeeWei),
      waitFor: async () => (await api.get<{ vehicles: Vehicle[] }>('/vehicles/mine')).vehicles.some((v) => v.tokenId === transfer.tokenId),
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: `${transfer.plate} is now yours`, description: 'The certificate has moved to your wallet.' });
    }
  };

  if (!pricing) return null;
  return (
    <div className="space-y-4">
      <PaymentSummary lines={[{ label: `Transfer fee for ${transfer.plate}`, pkr: pricing.fees.transferFeePkr, wei: pricing.fees.transferFeeWei }]} />
      <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Transfer complete" />
      {tx.stage === 'done' ? (
        <Link to={`/vehicles/${transfer.tokenId}`} className="font-semibold text-brand underline">View your vehicle</Link>
      ) : (
        <WalletGate expectedAddress={user?.walletAddress}>
          <Button loading={tx.busy} onClick={() => void complete()}>Pay fee and complete transfer</Button>
        </WalletGate>
      )}
    </div>
  );
};

const TransferRow = ({ transfer, direction }: { transfer: Transfer; direction: 'in' | 'out' }) => {
  const [expanded, setExpanded] = useState(false);
  const actionable = direction === 'in' && transfer.state === 'approved';
  return (
    <li className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Plate plate={transfer.plate} />
        <div className="order-last min-w-0 basis-full text-sm sm:order-none sm:basis-0 sm:flex-1">
          <p className="font-semibold">{direction === 'in' ? `From ${transfer.fromName ?? 'seller'}` : `To ${transfer.toName ?? 'buyer'}`}</p>
          <p className="text-ink-3">Requested {formatDate(transfer.requestedAt)}{transfer.settledAt ? `, settled ${formatDate(transfer.settledAt)}` : ''}</p>
        </div>
        <StatusBadge status={transfer.state} label={transfer.state === 'approved' ? (direction === 'in' ? 'Ready for you to complete' : 'Waiting for buyer') : undefined} />
        {actionable && !expanded && <Button size="sm" onClick={() => setExpanded(true)}>Complete transfer</Button>}
      </div>
      {actionable && expanded && (
        <div className="mt-4">
          <CompleteTransfer transfer={transfer} />
        </div>
      )}
    </li>
  );
};

export const Transfers = () => {
  const { data, isLoading, error } = useMyTransfers();
  if (isLoading) return <LoadingCard lines={4} />;
  if (error) return <Alert tone="danger" title="Couldn't load transfers">{error.message}</Alert>;
  const incoming = data?.incoming ?? [];
  const outgoing = data?.outgoing ?? [];

  return (
    <>
      <PageHeader title="Transfers" description="Vehicles you are buying or selling. To sell, open the vehicle and choose “Transfer ownership”." />
      {incoming.length + outgoing.length === 0 ? (
        <EmptyState icon={Repeat} title="No transfers yet">
          When a seller transfers a vehicle to you, it appears here for you to complete.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader title="Buying" description="Transfers to you. Complete approved ones by paying the transfer fee." />
            {incoming.length ? <ul className="divide-y divide-line">{incoming.map((t) => <TransferRow key={t.id} transfer={t} direction="in" />)}</ul> : <CardBody><p className="text-ink-3">Nothing here.</p></CardBody>}
          </Card>
          <Card>
            <CardHeader title="Selling" description="Transfers you requested." />
            {outgoing.length ? <ul className="divide-y divide-line">{outgoing.map((t) => <TransferRow key={t.id} transfer={t} direction="out" />)}</ul> : <CardBody><p className="text-ink-3">Nothing here.</p></CardBody>}
          </Card>
        </div>
      )}
    </>
  );
};
