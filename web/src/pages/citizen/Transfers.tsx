import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Repeat, Search } from 'lucide-react';
import { api, errorMessage } from '../../api/client.ts';
import { refreshAfterChainChange, useMe, useMyTransferRequests, useMyTransfers, usePricing } from '../../api/queries.ts';
import type { IncomingTransferRequest, OutgoingTransferRequest, Transfer, Vehicle } from '../../api/types.ts';
import { Alert, Button, ButtonLink, Card, CardBody, CardHeader, EmptyState, LoadingCard, PageHeader, Plate, StatusBadge, formatDate, shortAddress, useToast } from '../../components/ui/index.ts';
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

const REQUEST_LABEL = { pending: 'Waiting for owner', accepted: 'Accepted', rejected: 'Declined', cancelled: 'Cancelled' } as const;

/** Owner side: a buyer asks for my vehicle. Accepting means signing the `requestTransfer` transaction. */
const IncomingRequestRow = ({ request }: { request: IncomingTransferRequest }) => {
  const { data: user } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const [busy, setBusy] = useState<'reject' | 'prepare'>();
  const [error, setError] = useState<string>();
  const pending = request.status === 'pending';

  const accept = async () => {
    setError(undefined);
    setBusy('prepare');
    try {
      // The API checks the vehicle can be transferred right now and returns the exact transaction.
      const { transaction } = await api.post<{ transaction: { args: { tokenId: number; to: `0x${string}` } } }>(`/transfer-requests/${request.id}/accept`);
      const receipt = await tx.run({
        functionName: 'requestTransfer',
        args: [BigInt(transaction.args.tokenId), transaction.args.to],
        waitFor: async () => (await api.get<{ incoming: IncomingTransferRequest[] }>('/transfer-requests/mine')).incoming.some((r) => r.id === request.id && r.status === 'accepted'),
      });
      if (receipt) {
        await refreshAfterChainChange(queryClient);
        notify({ tone: 'success', title: `Transfer of ${request.plate} started`, description: 'An officer reviews it next. The buyer then pays the transfer fee to complete it.' });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(undefined);
    }
  };

  const reject = async () => {
    setError(undefined);
    setBusy('reject');
    try {
      await api.post(`/transfer-requests/${request.id}/reject`, {});
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'info', title: 'Request declined', description: `${request.buyer.name} has been told.` });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <li className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Plate plate={request.plate} />
        <div className="order-last min-w-0 basis-full text-sm sm:order-none sm:basis-0 sm:flex-1">
          <p className="font-semibold">{request.buyer.name} wants this vehicle</p>
          <p className="text-ink-3">
            CNIC {request.buyer.cnic}, wallet <span className="font-mono">{shortAddress(request.buyer.wallet)}</span>, asked {formatDate(request.createdAt)}
          </p>
          {request.message && <p className="mt-1 text-ink-2">“{request.message}”</p>}
        </div>
        {!pending && <StatusBadge status={request.status} label={REQUEST_LABEL[request.status]} />}
      </div>
      {pending && (
        <div className="mt-4 space-y-3">
          <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Transfer started" />
          {error && <Alert tone="danger" title="Could not continue">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <WalletGate expectedAddress={user?.walletAddress}>
              <Button size="sm" loading={busy === 'prepare' || tx.busy} disabled={busy === 'reject'} onClick={() => void accept()}>
                Accept and start transfer
              </Button>
            </WalletGate>
            <Button size="sm" variant="secondary" loading={busy === 'reject'} disabled={busy === 'prepare' || tx.busy} onClick={() => void reject()}>
              Decline
            </Button>
          </div>
        </div>
      )}
    </li>
  );
};

/** Buyer side: a request I sent. */
const OutgoingRequestRow = ({ request }: { request: OutgoingTransferRequest }) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const cancel = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/transfer-requests/${request.id}/cancel`, {});
      await queryClient.invalidateQueries({ queryKey: ['transfers'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const label = request.status === 'accepted' ? 'Accepted, awaiting officer' : REQUEST_LABEL[request.status];
  return (
    <li className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Plate plate={request.plate} />
        <div className="order-last min-w-0 basis-full text-sm sm:order-none sm:basis-0 sm:flex-1">
          <p className="font-semibold">{request.make} {request.model}, from {request.owner.name ?? 'the owner'}</p>
          <p className="text-ink-3">Asked {formatDate(request.createdAt)}{request.decisionNote ? `. Owner's note: “${request.decisionNote}”` : ''}</p>
          {error && <p className="text-danger" role="alert">{error}</p>}
        </div>
        <StatusBadge status={request.status} label={label} />
        {request.status === 'pending' && <Button size="sm" variant="ghost" loading={busy} onClick={() => void cancel()}>Withdraw</Button>}
      </div>
    </li>
  );
};

export const Transfers = () => {
  const { data, isLoading, error } = useMyTransfers();
  const requests = useMyTransferRequests();
  if (isLoading) return <LoadingCard lines={4} />;
  if (error) return <Alert tone="danger" title="Couldn't load transfers">{error.message}</Alert>;
  const incoming = data?.incoming ?? [];
  const outgoing = data?.outgoing ?? [];
  const incomingRequests = requests.data?.incoming ?? [];
  const outgoingRequests = requests.data?.outgoing ?? [];
  const pendingForMe = incomingRequests.filter((r) => r.status === 'pending');

  return (
    <>
      <PageHeader
        title="Transfers"
        description="Vehicles you are buying or selling. To sell, open the vehicle and choose “Transfer ownership”. To buy, find the vehicle by its chassis number."
        action={<ButtonLink to="/transfers/find" icon={<Search size={18} aria-hidden />}>Buy a vehicle</ButtonLink>}
      />
      {pendingForMe.length > 0 && (
        <Card className="mb-6">
          <CardHeader title="Requests to buy your vehicles" description="Someone you agreed a deal with wants a vehicle transferred to them. Accept to start the transfer, or decline." />
          <ul className="divide-y divide-line">{pendingForMe.map((r) => <IncomingRequestRow key={r.id} request={r} />)}</ul>
        </Card>
      )}
      {outgoingRequests.length > 0 && (
        <Card className="mb-6">
          <CardHeader title="Your requests" description="Vehicles you asked an owner to transfer to you." />
          <ul className="divide-y divide-line">{outgoingRequests.map((r) => <OutgoingRequestRow key={r.id} request={r} />)}</ul>
        </Card>
      )}
      {incoming.length + outgoing.length + incomingRequests.length === 0 ? (
        <EmptyState icon={Repeat} title="No transfers yet">
          When a seller transfers a vehicle to you, it appears here for you to complete. Agreed a deal? Use “Buy a vehicle” to ask the owner to transfer it to you.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader title="Buying" description="Transfers to you. Complete approved ones by paying the transfer fee." />
            {incoming.length ? <ul className="divide-y divide-line">{incoming.map((t) => <TransferRow key={t.id} transfer={t} direction="in" />)}</ul> : <CardBody><p className="text-ink-3">Nothing here.</p></CardBody>}
          </Card>
          {incomingRequests.some((r) => r.status !== 'pending') && (
            <Card>
              <CardHeader title="Answered requests" description="Requests from buyers that you accepted or declined." />
              <ul className="divide-y divide-line">{incomingRequests.filter((r) => r.status !== 'pending').map((r) => <IncomingRequestRow key={r.id} request={r} />)}</ul>
            </Card>
          )}
          <Card>
            <CardHeader title="Selling" description="Transfers you requested." />
            {outgoing.length ? <ul className="divide-y divide-line">{outgoing.map((t) => <TransferRow key={t.id} transfer={t} direction="out" />)}</ul> : <CardBody><p className="text-ink-3">Nothing here.</p></CardBody>}
          </Card>
        </div>
      )}
    </>
  );
};
