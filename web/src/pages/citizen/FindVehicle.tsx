import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { api, errorMessage } from '../../api/client.ts';
import type { ChassisLookup } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, Details, Field, Input, PageHeader, Plate, StatusBadge, useToast } from '../../components/ui/index.ts';

const MESSAGES: Record<Exclude<ChassisLookup['state'], 'available'>, string> = {
  yours: 'This vehicle is already registered to you.',
  unavailable: 'This vehicle cannot be transferred right now.',
  in_transfer: 'This vehicle already has a transfer in progress.',
  requested: 'You have already asked the owner to transfer this vehicle. You will be notified when they answer.',
};

/** A buyer finds a vehicle by the chassis number the seller gave them and asks the owner to transfer it. */
export const FindVehicle = () => {
  const queryClient = useQueryClient();
  const notify = useToast();
  const [chassis, setChassis] = useState('');
  const [result, setResult] = useState<ChassisLookup>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const value = chassis.trim();
    if (value.replace(/[\s-]/g, '').length < 5) return setError('Enter the full chassis number.');
    setSearching(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(await api.get<ChassisLookup>(`/transfer-requests/lookup?chassis=${encodeURIComponent(value)}`));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSearching(false);
    }
  };

  const send = async () => {
    if (!result) return;
    setSending(true);
    try {
      await api.post('/transfer-requests', { tokenId: result.vehicle.tokenId, message: message.trim() || undefined });
      await queryClient.invalidateQueries({ queryKey: ['transfers'] });
      setResult({ ...result, state: 'requested' });
      notify({ tone: 'success', title: 'Request sent', description: 'The owner has been notified. If they accept, an officer reviews it and you pay the transfer fee to complete it.' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const vehicle = result?.vehicle;
  return (
    <>
      <PageHeader
        back={{ to: '/transfers', label: 'Back to transfers' }}
        title="Buy a vehicle"
        description="Agreed a deal with a seller? Enter the chassis number they gave you to ask them to transfer the vehicle to you."
      />
      <div className="mx-auto max-w-2xl space-y-6">
        <Card>
          <CardBody>
            <form onSubmit={search} className="space-y-4">
              <Field label="Chassis number" hint="Also called VIN. It is printed on the registration papers and on the vehicle." error={error}>
                <Input value={chassis} onChange={(e) => setChassis(e.target.value)} placeholder="e.g. JHMFA1F80AS123456" autoCapitalize="characters" autoComplete="off" spellCheck={false} />
              </Field>
              <Button type="submit" loading={searching} icon={<Search size={18} aria-hidden />}>
                Find vehicle
              </Button>
            </form>
          </CardBody>
        </Card>

        {vehicle && result && (
          <Card>
            <CardHeader title={`${vehicle.make} ${vehicle.model}`} action={<StatusBadge status={vehicle.status} />} />
            <CardBody className="space-y-5">
              <Details
                items={[
                  ['Plate', <Plate key="p" plate={vehicle.plate} />],
                  ['Chassis number', <span key="c" className="font-mono">{vehicle.chassisNumber}</span>],
                  ['Model year', String(vehicle.modelYear)],
                  ['Colour', vehicle.color ?? '-'],
                  ['Registered', String(vehicle.registeredYear)],
                  ['Current owner', vehicle.ownerName ?? '-'],
                ]}
              />
              {result.state === 'available' ? (
                <div className="space-y-4">
                  <Field label="Message to the owner" optional hint="For example, when you spoke and what you agreed.">
                    <Input value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} />
                  </Field>
                  <Alert tone="info" title="What happens next">
                    The owner sees your name and masked CNIC and accepts or declines. If they accept, they start the transfer from their wallet, an officer approves it, and then you pay the transfer fee to complete it.
                  </Alert>
                  <Button loading={sending} onClick={() => void send()}>
                    Request transfer to me
                  </Button>
                </div>
              ) : (
                <Alert tone={result.state === 'requested' ? 'success' : 'warning'} title={result.state === 'requested' ? 'Request sent' : 'Cannot request this vehicle'}>
                  {result.reason ?? MESSAGES[result.state]}{' '}
                  {result.state === 'requested' && <Link to="/transfers" className="font-semibold underline">See your requests</Link>}
                </Alert>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
};
