import { Link } from 'react-router';
import { useMe, useMyApplications, useMyTransfers, useMyVehicles } from '../../api/queries.ts';
import { ButtonLink, Card, EmptyState, LoadingCard, PageHeader, Plate, StatusBadge, formatDate } from '../../components/ui/index.ts';
import { StaggerItem, StaggerList } from '../../motion/Motion.tsx';

interface Task {
  key: string;
  title: string;
  detail: string;
  to: string;
  action: string;
}

export const Dashboard = () => {
  const { data: user } = useMe();
  const apps = useMyApplications();
  const vehicles = useMyVehicles();
  const transfers = useMyTransfers();

  if (apps.isLoading || vehicles.isLoading) return <LoadingCard lines={4} />;

  const applications = apps.data ?? [];
  const myVehicles = vehicles.data?.vehicles ?? [];
  const year = vehicles.data?.currentYear;

  // Only what needs the citizen's action, most urgent first.
  const tasks: Task[] = [
    ...applications
      .filter((a) => a.status === 'approved')
      .map((a) => ({ key: a.applicationId, title: `Pay the registration fee for ${a.vehicle.make} ${a.vehicle.model}`, detail: `Plate ${a.plate} is reserved for you.`, to: `/applications/${a.applicationId}`, action: 'Pay fee' })),
    ...(transfers.data?.incoming ?? [])
      .filter((t) => t.state === 'approved')
      .map((t) => ({ key: t.id, title: `Complete the transfer of ${t.plate}`, detail: `From ${t.fromName ?? 'the seller'}.`, to: '/transfers', action: 'Complete' })),
    ...myVehicles
      .filter((v) => !v.taxPaidThisYear && v.status === 'Active')
      .map((v) => ({ key: `tax-${v.tokenId}`, title: `Pay ${year} tax for ${v.plate}`, detail: `${v.make} ${v.model}`, to: `/vehicles/${v.tokenId}`, action: 'Pay tax' })),
  ];
  const active = applications.filter((a) => a.status === 'submitted' || a.status === 'approved' || a.status === 'rejected');

  return (
    <>
      <PageHeader
        banner
        title={`Hello, ${user?.fullName.split(' ')[0] ?? ''}`}
        description={tasks.length ? `${tasks.length} thing${tasks.length > 1 ? 's' : ''} need${tasks.length > 1 ? '' : 's'} your attention.` : 'Nothing needs your attention right now.'}
        action={active.length > 0 ? <ButtonLink to="/vehicles/new" variant="secondary">Register a vehicle</ButtonLink> : undefined}
      />

      <div className="space-y-6">
        {tasks.length > 0 && (
          <Card>
            <StaggerList as="ul" gap={0.05} className="divide-y divide-line">
              {tasks.map((task) => (
                <StaggerItem as="li" key={task.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                  <div className="min-w-0">
                    <p className="font-medium">{task.title}</p>
                    <p className="text-sm text-ink-3">{task.detail}</p>
                  </div>
                  <ButtonLink to={task.to} size="sm">
                    {task.action}
                  </ButtonLink>
                </StaggerItem>
              ))}
            </StaggerList>
          </Card>
        )}

        <Card>
          <div className="flex items-baseline justify-between px-5 pt-5 sm:px-6">
            <h2 className="text-[0.95rem] font-semibold">Applications</h2>
            {myVehicles.length > 0 && (
              <Link to="/vehicles" className="text-sm text-ink-3 hover:text-ink">
                {myVehicles.length} registered vehicle{myVehicles.length > 1 ? 's' : ''}
              </Link>
            )}
          </div>
          {active.length === 0 ? (
            <EmptyState title="No applications in progress" action={<ButtonLink to="/vehicles/new" variant="secondary">Register a vehicle</ButtonLink>}>
              Start with your vehicle's chassis number.
            </EmptyState>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {active.map((app) => (
                <li key={app.applicationId}>
                  <Link to={`/applications/${app.applicationId}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 hover:bg-surface-2 sm:px-6">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {app.vehicle.make} {app.vehicle.model}
                      </p>
                      <p className="text-sm text-ink-3">Inspection {formatDate(app.appointment.date)}, {app.appointment.time}</p>
                    </div>
                    {app.plate && <Plate plate={app.plate} />}
                    <StatusBadge status={app.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
};
