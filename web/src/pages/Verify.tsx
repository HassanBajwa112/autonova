import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Search } from 'lucide-react';
import { normalizePlate } from '@taxtron/shared';
import { useVerification } from '../api/queries.ts';
import { ApiError } from '../api/client.ts';
import { Alert, Badge, Button, Card, Details, EmptyState, Input, LoadingCard, PageHeader, Plate, StatusBadge } from '../components/ui/index.ts';

export const Verify = () => {
  const params = useParams();
  const navigate = useNavigate();
  const plate = params.plate ? normalizePlate(params.plate) : undefined;
  const [query, setQuery] = useState(plate ?? '');
  const { data, isLoading, error } = useVerification(plate);

  useEffect(() => setQuery(plate ?? ''), [plate]);

  return (
    <div className="mx-auto max-w-3xl">
      <img src="/img/verify-plate.webp" alt="" width={1600} height={1062} loading="lazy" className="mb-8 h-40 w-full rounded-[var(--radius-card)] border border-line object-cover object-[50%_45%] sm:h-52" />
      <PageHeader title="Verify a vehicle" description="Check that a number plate belongs to a real AutoNova registration, and whether this year's tax is paid." />
      <form
        role="search"
        className="mb-8 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim()) navigate(`/verify/${encodeURIComponent(normalizePlate(query))}`);
        }}
      >
        <label htmlFor="verify-plate" className="sr-only">
          Number plate
        </label>
        <Input id="verify-plate" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. AAA-0001" className="uppercase" autoComplete="off" />
        <Button type="submit">
          Verify
        </Button>
      </form>

      {!plate && <EmptyState icon={Search} title="Enter a number plate">Results show the vehicle, its status and tax, but never the owner's personal details.</EmptyState>}
      {plate && isLoading && <LoadingCard />}
      {plate && error && (
        error instanceof ApiError && error.status === 404 ? (
          <Card className="p-8 text-center">
            <h2 className="text-xl font-semibold tracking-tight">No registration found for {plate}</h2>
            <p className="mt-1 text-ink-2">Check the plate for typos. If it is correct, this vehicle is not registered on AutoNova. Do not buy it without proper documents.</p>
          </Card>
        ) : (
          <Alert tone="danger" title="Verification is unavailable right now">{error.message}</Alert>
        )
      )}
      {data && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4 p-6 pb-2">
            <div>
              <p className="font-medium text-success">Verified AutoNova registration</p>
              <p className="text-sm text-ink-3">Confirmed against the registry contract</p>
            </div>
            <Plate plate={data.vehicle.plate} size="lg" />
          </div>
          <div className="space-y-6 p-6">
            {data.vehicle.status !== 'Active' && (
              <Alert tone="danger" title="This vehicle is suspended">It may be reported stolen or under a legal hold. It cannot be transferred.</Alert>
            )}
            {!data.vehicle.taxPaidThisYear && data.vehicle.status === 'Active' && (
              <Alert tone="warning" title={`Tax for ${data.vehicle.year} is not paid`}>The vehicle cannot be transferred until all tax is paid.</Alert>
            )}
            <Details
              columns={3}
              items={[
                ['Vehicle', `${data.vehicle.make} ${data.vehicle.model}`],
                ['Model year', data.vehicle.modelYear],
                ['Class', data.vehicle.vehicleClass],
                ['Status', <StatusBadge key="s" status={data.vehicle.status} />],
                [
                  `${data.vehicle.year} tax`,
                  data.vehicle.taxPaidThisYear ? <Badge key="t" tone="success">Paid</Badge> : <Badge key="t" tone="warning">Unpaid</Badge>,
                ],
                ['Registered', data.vehicle.registeredYear],
                ['Owner wallet', <span key="o" className="font-mono text-sm">{data.vehicle.owner}</span>],
                ['Certificate', `#${data.vehicle.tokenId}`],
              ]}
            />
            <p className="text-sm text-ink-3">Owner names and CNICs are never shown. To confirm the owner, ask them to show this vehicle in their AutoNova account.</p>
          </div>
        </Card>
      )}
    </div>
  );
};
