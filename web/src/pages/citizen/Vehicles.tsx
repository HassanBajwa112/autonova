import { Link } from 'react-router';
import { Car } from 'lucide-react';
import { useMyVehicles } from '../../api/queries.ts';
import { Alert, Badge, ButtonLink, Card, EmptyState, LoadingCard, PageHeader, Plate, StatusBadge } from '../../components/ui/index.ts';
import { StaggerItem, StaggerList } from '../../motion/Motion.tsx';

export const Vehicles = () => {
  const { data, isLoading, error } = useMyVehicles();

  if (isLoading) return <LoadingCard lines={4} />;
  if (error) return <Alert tone="danger" title="Couldn't load your vehicles">{error.message}</Alert>;
  const vehicles = data?.vehicles ?? [];

  return (
    <>
      <PageHeader
        title="My vehicles"
        description="Vehicles whose certificate is in your wallet."
        action={<ButtonLink to="/vehicles/new" variant="secondary">Register another</ButtonLink>}
      />
      {vehicles.length === 0 ? (
        <EmptyState icon={Car} title="No registered vehicles yet" action={<ButtonLink to="/vehicles/new">Register a vehicle</ButtonLink>}>
          Once a vehicle passes inspection and you pay the registration fee, it appears here.
        </EmptyState>
      ) : (
        <StaggerList as="ul" className="grid gap-4 sm:grid-cols-2">
          {vehicles.map((v) => (
            <StaggerItem as="li" key={v.tokenId} className="lift">
              <Link to={`/vehicles/${v.tokenId}`} className="block h-full">
                <Card className="h-full p-5 transition-colors hover:border-brand">
                  <div className="flex items-start justify-between gap-3">
                    <Plate plate={v.plate} size="lg" />
                    <StatusBadge status={v.status} />
                  </div>
                  <p className="mt-4 text-lg font-semibold">
                    {v.make} {v.model}
                  </p>
                  <p className="text-sm text-ink-3">
                    {v.modelYear}, {v.engineCC.toLocaleString()} cc, {v.vehicleClass}
                  </p>
                  {v.chassisNumber && (
                    <p className="mt-1 text-sm text-ink-3">
                      Chassis <span className="font-mono text-ink-2">{v.chassisNumber}</span>
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {v.taxPaidThisYear ? <Badge tone="success">{data?.currentYear} tax paid</Badge> : <Badge tone="warning">{data?.currentYear} tax due</Badge>}
                    {v.pendingTransfer && <Badge tone="info">Transfer {v.pendingTransfer.state === 'approved' ? 'approved' : 'pending'}</Badge>}
                  </div>
                </Card>
              </Link>
            </StaggerItem>
          ))}
        </StaggerList>
      )}
    </>
  );
};
