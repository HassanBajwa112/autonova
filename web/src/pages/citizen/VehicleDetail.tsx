import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { CNIC_PATTERN, FUEL_TYPES, normalizeCnic, taxDeadline } from '@taxtron/shared';
import { api, errorMessage } from '../../api/client.ts';
import { refreshAfterChainChange, useMe, useOwnershipHistory, usePricing, useVehicle, useVehicleTax } from '../../api/queries.ts';
import type { HistoryEntry, TaxLine, Transfer, Vehicle, VerifyResult } from '../../api/types.ts';
import {
  Alert, Badge, Button, Card, Select, CardBody, CardHeader, Details, Dialog, Field, Hash, Input, LoadingCard, Money, PageHeader, Plate,
  StatusBadge, formatDate, shortAddress, useToast,
} from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const HISTORY_LABEL: Record<HistoryEntry['kind'], string> = {
  registered: 'Registered',
  tax_paid: 'Tax paid',
  transferred: 'Ownership transferred',
  status_changed: 'Status changed',
  metadata_set: 'Certificate issued',
};

const TaxSection = ({ vehicle, wallet }: { vehicle: Vehicle; wallet: string }) => {
  const { data, isLoading } = useVehicleTax(vehicle.tokenId);
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const [paying, setPaying] = useState<TaxLine>();

  const pay = async (line: TaxLine) => {
    setPaying(line);
    const receipt = await tx.run({
      functionName: 'payTax',
      args: [BigInt(vehicle.tokenId), line.year],
      value: BigInt(line.amountWei),
      waitFor: async () => {
        const fresh = await api.get<{ vehicle: Vehicle }>(`/vehicles/${vehicle.tokenId}`);
        return fresh.vehicle.taxPayments.some((p) => p.year === line.year);
      },
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: `${line.year} tax paid`, description: `Thank you. ${vehicle.plate} is up to date for ${line.year}.` });
    }
  };

  return (
    <Card>
      <CardHeader title="Annual tax" description={`Set by the contract from engine size and age. Each year is due by 31 December${data ? ` (${taxDeadline(data.currentYear)} for ${data.currentYear})` : ''}.`} />
      <CardBody className="space-y-5">
        {isLoading ? (
          <LoadingCard lines={2} />
        ) : data && data.outstanding.length === 0 ? (
          <Alert tone="success" title="All tax is paid">Nothing is due until {data.currentYear + 1}.</Alert>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {data?.outstanding.map((line) => (
              <li key={line.year} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold">{line.year} tax</p>
                  <Money pkr={line.amountPkr} wei={line.amountWei} />
                </div>
                <WalletGate expectedAddress={wallet}>
                  <Button size="sm" loading={tx.busy && paying?.year === line.year} disabled={tx.busy} onClick={() => void pay(line)}>
                    Pay {line.year}
                  </Button>
                </WalletGate>
              </li>
            ))}
          </ul>
        )}
        {paying && <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage={`${paying.year} tax paid`} />}
        {vehicle.taxPayments.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink-2">Payment history</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-ink-3">
                  <th className="py-2 font-medium">Year</th>
                  <th className="py-2 font-medium">Amount</th>
                  <th className="hidden py-2 font-medium sm:table-cell">Paid on</th>
                  <th className="py-2 text-right font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {[...vehicle.taxPayments].sort((a, b) => b.year - a.year).map((p) => (
                  <tr key={p.year} className="border-t border-line">
                    <td className="py-2 font-semibold">{p.year}</td>
                    <td className="py-2">PKR {p.amountPkr.toLocaleString()}</td>
                    <td className="hidden py-2 sm:table-cell">{formatDate(p.paidAt)}</td>
                    <td className="py-2 text-right"><Hash value={p.txHash} label="transaction hash" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
};

/** SRS: "User can verify their vehicle data". Compares AutoNova's record with the blockchain. */
const VerifySection = ({ tokenId }: { tokenId: number }) => {
  const [result, setResult] = useState<VerifyResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setResult(await api.get<VerifyResult>(`/vehicles/${tokenId}/verify`));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Verify your data" description="Check that what AutoNova shows matches the blockchain." action={<Button size="sm" variant="secondary" loading={busy} onClick={() => void run()}>Verify now</Button>} />
      <CardBody className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        {!result && !error && <p className="text-sm text-ink-3">Press “Verify now” to compare every detail with the contract.</p>}
        {result && (
          <>
            <Alert tone={result.verified ? 'success' : 'danger'} title={result.verified ? 'Everything matches the blockchain' : 'Some details do not match the blockchain'}>
              Checked {formatDate(result.checkedAt, true)}.
            </Alert>
            <table className="w-full text-sm">
              <caption className="sr-only">Comparison with the blockchain</caption>
              <thead className="text-left text-ink-3">
                <tr>
                  <th className="py-1.5 font-medium">Detail</th>
                  <th className="py-1.5 font-medium">AutoNova</th>
                  <th className="py-1.5 font-medium">Blockchain</th>
                  <th className="py-1.5 text-right font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {result.checks.map((c) => (
                  <tr key={c.field} className="border-t border-line">
                    <td className="py-2">{c.field}</td>
                    <td className="py-2 break-all">{c.field === 'Owner wallet' ? shortAddress(c.recorded) : c.recorded}</td>
                    <td className="py-2 break-all">{c.field === 'Owner wallet' ? shortAddress(c.onChain) : c.onChain}</td>
                    <td className="py-2 text-right">{c.match ? <Badge tone="success">Match</Badge> : <Badge tone="danger">Differs</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </CardBody>
    </Card>
  );
};

/** ER diagram: OwnershipHistory. Every owner with start and end dates. */
const OwnershipSection = ({ tokenId }: { tokenId: number }) => {
  const { data } = useOwnershipHistory(tokenId);
  if (!data?.length) return null;
  return (
    <Card>
      <CardHeader title="Ownership history" description="Who has owned this vehicle, and when." />
      <CardBody>
        <ol className="space-y-4">
          {data.map((p) => (
            <li key={`${p.ownerWallet}-${p.startDate}`} className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="font-medium">{p.ownerName ?? 'Previous owner'}{p.current && <span className="ml-2 text-sm font-normal text-ink-3">current owner</span>}</p>
                <p className="text-sm text-ink-3"><Hash value={p.ownerWallet} label="owner wallet" /></p>
              </div>
              <p className="text-sm text-ink-2">{formatDate(p.startDate)} to {p.endDate ? formatDate(p.endDate) : 'today'}</p>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
};

/** CRUD "update": correct off-chain details such as a repaint. */
const EditDetailsDialog = ({ vehicle, open, onClose }: { vehicle: Vehicle; open: boolean; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const notify = useToast();
  const [color, setColor] = useState(vehicle.color ?? '');
  const [fuelType, setFuelType] = useState(vehicle.fuelType ?? 'Petrol');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await api.patch(`/vehicles/${vehicle.tokenId}`, { color: color.trim() || undefined, fuelType });
      await queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      notify({ tone: 'success', title: 'Details updated' });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Edit details" description="Registration number, make, model and owner are fixed on the blockchain and can't be edited." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Colour"><Input value={color} onChange={(e) => setColor(e.target.value)} /></Field>
        <Field label="Fuel type">
          <Select value={fuelType} onChange={(e) => setFuelType(e.target.value)}>{FUEL_TYPES.map((f) => <option key={f}>{f}</option>)}</Select>
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
};

const TransferDialog = ({ vehicle, open, onClose }: { vehicle: Vehicle; open: boolean; onClose: () => void }) => {
  const { data: pricing } = usePricing();
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const [cnic, setCnic] = useState('');
  const [error, setError] = useState<string>();
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<{ name: string; cnic: string; walletAddress: string }>();

  const find = async (event: FormEvent) => {
    event.preventDefault();
    const value = normalizeCnic(cnic);
    if (!CNIC_PATTERN.test(value)) return setError("Enter the buyer's 13-digit CNIC.");
    setSearching(true);
    setError(undefined);
    try {
      const { recipient: found } = await api.get<{ recipient: typeof recipient }>(`/transfers/recipient?cnic=${encodeURIComponent(value)}`);
      setRecipient(found);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const request = async () => {
    const receipt = await tx.run({
      functionName: 'requestTransfer',
      args: [BigInt(vehicle.tokenId), recipient!.walletAddress],
      waitFor: async () => {
        const mine = await api.get<{ outgoing: Transfer[] }>('/transfers/mine');
        return mine.outgoing.some((t) => t.tokenId === vehicle.tokenId && t.state === 'requested');
      },
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: 'Transfer requested', description: 'An officer will review it. The buyer then completes it by paying the transfer fee.' });
    }
  };

  const close = () => {
    if (tx.busy) return;
    setCnic('');
    setRecipient(undefined);
    setError(undefined);
    tx.reset();
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} title={`Transfer ${vehicle.plate}`} description="Three steps: you request it, an officer approves it, the buyer pays and completes it.">
      {!recipient ? (
        <form onSubmit={find} className="space-y-4">
          <Field label="Buyer's CNIC" hint="The buyer needs their own AutoNova account." error={error}>
            <Input inputMode="numeric" placeholder="35202-1234567-8" value={cnic} onChange={(e) => setCnic(e.target.value)} />
          </Field>
          <Button type="submit" loading={searching}>
            Find buyer
          </Button>
        </form>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl border border-line p-4">
            <p className="text-sm text-ink-3">Transfer to</p>
            <p className="text-lg font-semibold">{recipient.name}</p>
            <p className="text-sm text-ink-2">
              CNIC {recipient.cnic}, wallet <span className="font-mono">{shortAddress(recipient.walletAddress)}</span>
            </p>
          </div>
          <Alert tone="warning" title="Check this is the right person">
            Once completed, the vehicle and its certificate belong to them. The buyer pays the transfer fee
            {pricing ? ` (PKR ${pricing.fees.transferFeePkr.toLocaleString()})` : ''}; requesting is free apart from the network fee.
          </Alert>
          <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Transfer requested" />
          <div className="flex flex-wrap justify-end gap-2">
            {tx.stage === 'done' ? (
              <Button onClick={close}>Close</Button>
            ) : (
              <>
                <Button variant="ghost" disabled={tx.busy} onClick={() => setRecipient(undefined)}>Change buyer</Button>
                <WalletGate expectedAddress={vehicle.ownerWallet}>
                  <Button loading={tx.busy} onClick={() => void request()}>
                    Request transfer
                  </Button>
                </WalletGate>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
};

export const VehicleDetail = () => {
  const tokenId = Number(useParams().tokenId);
  const { data, isLoading, error } = useVehicle(tokenId);
  const { data: user } = useMe();
  const tax = useVehicleTax(tokenId);
  const queryClient = useQueryClient();
  const notify = useToast();
  const cancelTx = useContractTx();
  const [transferOpen, setTransferOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  if (isLoading) return <LoadingCard lines={6} />;
  if (error || !data) return <Alert tone="danger" title="Vehicle not found">{error?.message}</Alert>;
  const { vehicle, pendingTransfer } = data;
  const taxClear = tax.data ? tax.data.outstanding.length === 0 : false;

  const cancel = async () => {
    const receipt = await cancelTx.run({
      functionName: 'cancelTransfer',
      args: [BigInt(vehicle.tokenId)],
      waitFor: async () => !(await api.get<{ pendingTransfer: unknown }>(`/vehicles/${vehicle.tokenId}`)).pendingTransfer,
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'info', title: 'Transfer cancelled' });
    }
  };

  return (
    <>
      <PageHeader
        back={{ to: '/vehicles', label: 'Vehicles' }}
        title={`${vehicle.make} ${vehicle.model}`}
        description={`${vehicle.modelYear}, ${vehicle.engineCC.toLocaleString()} cc, ${vehicle.vehicleClass}${vehicle.chassisNumber ? `. Chassis ${vehicle.chassisNumber}` : ''}`}
        action={<StatusBadge status={vehicle.status} />}
      />

      {vehicle.status === 'Suspended' && (
        <Alert tone="danger" className="mb-6" title="This vehicle is suspended">{vehicle.statusReason ?? 'Contact the Excise & Taxation office.'}</Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <TaxSection vehicle={vehicle} wallet={user?.walletAddress ?? vehicle.ownerWallet} />
          <VerifySection tokenId={vehicle.tokenId} />

          <Card>
            <CardHeader title="Ownership transfer" description="Selling? Transfer it to the buyer's account." />
            <CardBody className="space-y-4">
              {pendingTransfer ? (
                <>
                  <Alert tone="info" title={pendingTransfer.state === 'approved' ? 'Approved: waiting for the buyer to pay' : 'Waiting for an officer to approve'}>
                    To wallet <span className="font-mono">{shortAddress(pendingTransfer.toWallet)}</span>, requested {formatDate(pendingTransfer.requestedAt)}.
                  </Alert>
                  <TxProgress stage={cancelTx.stage} hash={cancelTx.hash} error={cancelTx.error} doneMessage="Transfer cancelled" />
                  <WalletGate expectedAddress={vehicle.ownerWallet}>
                    <Button variant="secondary" loading={cancelTx.busy} onClick={() => void cancel()}>Cancel transfer</Button>
                  </WalletGate>
                </>
              ) : vehicle.status !== 'Active' ? (
                <p className="text-ink-2">Suspended vehicles cannot be transferred.</p>
              ) : !taxClear ? (
                <Alert tone="warning" title="Pay all tax first">The contract only allows transfers when every year's tax is paid.</Alert>
              ) : (
                <Button variant="secondary" onClick={() => setTransferOpen(true)}>
                  Transfer ownership
                </Button>
              )}
            </CardBody>
          </Card>

          <OwnershipSection tokenId={vehicle.tokenId} />

          <Card>
            <CardHeader title="History" description="Recorded on the blockchain." />
            <CardBody>
              <ol className="relative space-y-5 border-l-2 border-line pl-5">
                {[...(vehicle.history ?? [])].reverse().map((entry) => (
                  <li key={`${entry.txHash}-${entry.kind}`} className="relative">
                    <span className="absolute top-1.5 -left-[1.6rem] size-3 rounded-full border-2 border-surface bg-brand" aria-hidden />
                    <p className="font-semibold">{HISTORY_LABEL[entry.kind]}</p>
                    <p className="text-sm text-ink-2">
                      {formatDate(entry.at, true)}
                      {entry.detail && entry.kind !== 'metadata_set' ? `, ${entry.detail}` : ''}
                      {entry.kind === 'transferred' && entry.to ? `, to ${shortAddress(entry.to)}` : ''}
                    </p>
                    <p className="text-sm text-ink-3"><Hash value={entry.txHash} label="transaction hash" /></p>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="overflow-hidden">
            <img
              src={`/api/certificates/${vehicle.tokenId}/image.svg`}
              alt={`Registration certificate for ${vehicle.plate}: ${vehicle.make} ${vehicle.model}, ${vehicle.modelYear}`}
              className="w-full bg-surface-2"
              loading="lazy"
            />
            <CardBody className="space-y-3">
              <p className="font-medium">Certificate #{vehicle.tokenId}</p>
              <Details
                items={[
                  ['Plate', <Plate key="p" plate={vehicle.plate} />],
                  ['Chassis no.', vehicle.chassisNumber ? <span key="ch" className="font-mono break-all">{vehicle.chassisNumber}</span> : '-'],
                  ['Registered', formatDate(vehicle.registeredAt)],
                  ['Colour', vehicle.color ?? '-'],
                  ['Fuel', vehicle.fuelType ?? '-'],
                  ['Verified', vehicle.isVerified === false ? 'Not yet' : 'By inspector'],
                  ['Owner wallet', <Hash key="w" value={vehicle.ownerWallet} label="owner wallet" />],
                  ['Metadata', vehicle.metadataUri ? <Badge key="m" tone="success">{vehicle.metadataUri.startsWith('ipfs://') ? 'On IPFS' : 'Issued'}</Badge> : <Badge key="m">Pending</Badge>],
                ]}
              />
              {vehicle.ownerWallet === user?.walletAddress && (
                <button type="button" onClick={() => setEditOpen(true)} className="block text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">
                  Edit colour and fuel type
                </button>
              )}
              <Link to={`/verify/${vehicle.plate}`} className="text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">
                Public verification page
              </Link>
            </CardBody>
          </Card>
          {vehicle.status === 'Active' && !taxClear && (
            <p className="text-sm text-ink-3">Unpaid tax shows on the public verification page.</p>
          )}
        </aside>
      </div>

      <TransferDialog vehicle={vehicle} open={transferOpen} onClose={() => setTransferOpen(false)} />
      {editOpen && <EditDetailsDialog vehicle={vehicle} open onClose={() => setEditOpen(false)} />}
    </>
  );
};

