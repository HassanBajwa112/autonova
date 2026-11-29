import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Car } from 'lucide-react';
import { api, errorMessage } from '../../api/client.ts';
import { refreshAfterChainChange, useMe, useStaffVehicles } from '../../api/queries.ts';
import type { Vehicle } from '../../api/types.ts';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Hash, Input, LoadingCard, PageHeader, Plate, StatusBadge, Textarea, formatDate, useToast } from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const STATUS_INDEX = { Active: 1, Suspended: 2 } as const;

const StatusDialog = ({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) => {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const suspending = vehicle.status === 'Active';
  const [reason, setReason] = useState('');

  const submit = async () => {
    const target = suspending ? 'Suspended' : 'Active';
    const receipt = await tx.run({
      functionName: 'setVehicleStatus',
      args: [BigInt(vehicle.tokenId), STATUS_INDEX[target], reason.trim()],
      waitFor: async () => (await api.get<{ vehicle: Vehicle }>(`/vehicles/${vehicle.tokenId}`)).vehicle.status === target,
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: `${vehicle.plate} ${suspending ? 'suspended' : 'reactivated'}` });
    }
  };

  return (
    <Dialog
      open
      onClose={() => !tx.busy && onClose()}
      title={suspending ? `Suspend ${vehicle.plate}?` : `Reactivate ${vehicle.plate}?`}
      description={suspending ? 'A suspended vehicle cannot be transferred, and shows as suspended on public verification.' : 'The vehicle becomes transferable again.'}
      footer={
        tx.stage === 'done' ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={tx.busy} onClick={onClose}>Cancel</Button>
            <WalletGate expectedAddress={me?.walletAddress}>
              <Button variant={suspending ? 'danger' : 'primary'} loading={tx.busy} disabled={suspending && reason.trim().length < 5} onClick={() => void submit()}>
                {suspending ? 'Suspend vehicle' : 'Reactivate vehicle'}
              </Button>
            </WalletGate>
          </>
        )
      }
    >
      <div className="space-y-4">
        <Field label="Reason" hint="Recorded publicly on the blockchain. Don't include personal data." optional={!suspending}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={suspending ? 'e.g. Reported stolen, FIR 123/2026' : 'e.g. Recovered by police'} />
        </Field>
        <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Status updated" />
      </div>
    </Dialog>
  );
};

const ConsoleVehicles = () => {
  const { data: me } = useMe();
  const [query, setQuery] = useState('');
  const [plate, setPlate] = useState('');
  const [editing, setEditing] = useState<Vehicle>();
  const { data, isLoading, error } = useStaffVehicles(plate);
  const queryClient = useQueryClient();
  const notify = useToast();

  /** CRUD "delete": retire the off-chain record of a suspended vehicle. The chain keeps its record. */
  const retire = async (vehicle: Vehicle) => {
    if (!window.confirm(`Retire the record for ${vehicle.plate}? It will be hidden from lists. The blockchain record is not affected.`)) return;
    try {
      await api.delete(`/vehicles/${vehicle.tokenId}`);
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'info', title: `${vehicle.plate} record retired` });
    } catch (err) {
      notify({ tone: 'error', title: 'Could not retire the record', description: errorMessage(err) });
    }
  };

  return (
    <>
      <PageHeader title="Registered vehicles" description="Search by plate. Administrators can suspend a vehicle (stolen, legal hold) or reactivate it." />
      <form role="search" className="mb-4 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); setPlate(query.trim()); }}>
        <label htmlFor="vehicle-search" className="sr-only">Plate</label>
        <Input id="vehicle-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Plate starts with…" className="h-10 font-mono uppercase" />
        <Button type="submit" variant="secondary" size="sm" className="h-10">Search</Button>
      </form>
      {isLoading && <LoadingCard lines={4} />}
      {error && <Alert tone="danger" title="Couldn't load vehicles">{error.message}</Alert>}
      {data && data.length === 0 && <EmptyState icon={Car} title="No vehicles found" />}
      {data && data.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="bg-surface-2 text-left text-ink-2">
                <tr>
                  <th className="px-4 py-3 font-semibold">Plate</th>
                  <th className="px-4 py-3 font-semibold">Vehicle</th>
                  <th className="px-4 py-3 font-semibold">Owner wallet</th>
                  <th className="px-4 py-3 font-semibold">Tax</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  {me?.role === 'admin' && <th className="px-4 py-3"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {data.map((v) => (
                  <tr key={v.tokenId} className="border-t border-line">
                    <td className="px-4 py-3"><Plate plate={v.plate} /></td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{v.make} {v.model} ({v.modelYear})</p>
                      <p className="text-ink-3">#{v.tokenId}, registered {formatDate(v.registeredAt)}</p>
                    </td>
                    <td className="px-4 py-3"><Hash value={v.ownerWallet} label="owner wallet" /></td>
                    <td className="px-4 py-3">
                      {v.taxPayments.length ? <Badge tone="success">Last paid {Math.max(...v.taxPayments.map((p) => p.year))}</Badge> : <Badge tone="warning">Never paid</Badge>}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={v.status} /></td>
                    {me?.role === 'admin' && (
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant={v.status === 'Active' ? 'secondary' : 'primary'} onClick={() => setEditing(v)}>
                            {v.status === 'Active' ? 'Suspend' : 'Reactivate'}
                          </Button>
                          {v.status === 'Suspended' && (
                            <Button size="sm" variant="ghost" onClick={() => void retire(v)}>Retire record</Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {editing && <StatusDialog vehicle={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
};

export default ConsoleVehicles;
