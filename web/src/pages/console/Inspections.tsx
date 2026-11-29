import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { clsx } from 'clsx';
import { ClipboardCheck, Search } from 'lucide-react';
import { useApplicationQueue } from '../../api/queries.ts';
import { Alert, Card, EmptyState, Input, LoadingCard, PageHeader, Plate, StatusBadge, formatDate } from '../../components/ui/index.ts';

const TABS = [
  { value: 'submitted', label: 'Awaiting inspection' },
  { value: 'approved', label: 'Approved, fee due' },
  { value: 'registered', label: 'Registered' },
  { value: 'rejected', label: 'Rejected' },
  { value: '', label: 'All' },
];

const Inspections = () => {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'submitted';
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const { data, isLoading, error } = useApplicationQueue(status || undefined, search || undefined);

  return (
    <>
      <PageHeader title="Inspections" description="Applications sorted newest first. Open one to approve or reject it." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="tablist" aria-label="Filter by status" className="flex gap-1 overflow-x-auto rounded-xl bg-surface-2 p-1">
          {TABS.map((tab) => (
            <button
              key={tab.label}
              role="tab"
              aria-selected={status === tab.value}
              onClick={() => setParams(tab.value ? { status: tab.value } : { status: '' })}
              className={clsx('shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold', status === tab.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); }}>
          <label htmlFor="queue-search" className="sr-only">Search applications</label>
          <Input id="queue-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, CNIC, chassis or ID" className="h-10 sm:w-64" />
          <button type="submit" className="rounded-xl border border-line-strong px-3 hover:bg-surface-2" aria-label="Search"><Search className="size-4" aria-hidden /></button>
        </form>
      </div>

      {isLoading && <LoadingCard lines={5} />}
      {error && <Alert tone="danger" title="Couldn't load applications">{error.message}</Alert>}
      {data && data.length === 0 && <EmptyState icon={ClipboardCheck} title="Nothing here">No applications match this filter.</EmptyState>}
      {data && data.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-surface-2 text-left text-ink-2">
                <tr>
                  <th className="px-4 py-3 font-semibold">Applicant</th>
                  <th className="px-4 py-3 font-semibold">Vehicle</th>
                  <th className="px-4 py-3 font-semibold">Inspection</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.map((app) => (
                  <tr key={app.applicationId} className="border-t border-line hover:bg-surface-2/60">
                    <td className="px-4 py-3">
                      <Link to={`/console/inspections/${app.applicationId}`} className="font-semibold text-brand hover:underline">
                        {app.applicant?.fullName ?? 'Unknown'}
                      </Link>
                      <p className="text-ink-3">{app.applicationId}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{app.vehicle.make} {app.vehicle.model} ({app.vehicle.modelYear})</p>
                      <p className="font-mono text-xs text-ink-3">{app.vehicle.chassisNumber}</p>
                    </td>
                    <td className="px-4 py-3">{formatDate(app.appointment.date)}, {app.appointment.time}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={app.status} />
                        {app.plate && <Plate plate={app.plate} />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
};

export default Inspections;
