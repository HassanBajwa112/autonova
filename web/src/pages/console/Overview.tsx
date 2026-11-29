import { Link } from 'react-router';
import { formatPkr } from '@taxtron/shared';
import { useAdminStats } from '../../api/queries.ts';
import { Alert, Card, CardHeader, LoadingCard, PageHeader, Plate, formatDate } from '../../components/ui/index.ts';
import { CountUp } from '../../motion/Motion.tsx';
import { KIND_LABEL } from '../citizen/History.tsx';

const Figure = ({ label, value, to, format }: { label: string; value: number; to?: string; format?: (n: number) => string }) => {
  const body = (
    <>
      <p className="text-2xl font-semibold tracking-tight whitespace-nowrap"><CountUp value={value} format={format} /></p>
      <p className="mt-0.5 text-sm text-ink-3">{label}</p>
    </>
  );
  return to ? (
    <Link to={to} className="lift block rounded-xl p-3 hover:bg-surface-2">
      {body}
    </Link>
  ) : (
    <div className="p-3">{body}</div>
  );
};

const Overview = () => {
  const { data, isLoading, error } = useAdminStats();
  if (isLoading) return <LoadingCard lines={4} />;
  if (error || !data) return <Alert tone="danger" title="Statistics unavailable">{error?.message}</Alert>;
  const awaiting = data.applications.submitted ?? 0;
  const synced = data.indexer.running && !data.indexer.lastError;

  return (
    <>
      <PageHeader banner title="Overview" description={`${data.year} so far.`} />

      {data.openFraudAlerts > 0 && (
        <Alert
          tone="danger"
          className="mb-4"
          title={`${data.openFraudAlerts} suspicious transaction${data.openFraudAlerts > 1 ? 's' : ''} to review`}
          action={<Link to="/console/fraud" className="text-sm font-medium text-ink underline-offset-4 hover:underline">Review</Link>}
        />
      )}
      {(awaiting > 0 || data.activeTransfers > 0) && (
        <Alert
          tone="info"
          className="mb-6"
          title={[awaiting && `${awaiting} inspection${awaiting > 1 ? 's' : ''} waiting`, data.activeTransfers && `${data.activeTransfers} transfer${data.activeTransfers > 1 ? 's' : ''} in progress`].filter(Boolean).join(', ')}
          action={<Link to={awaiting ? '/console/inspections' : '/console/transfers'} className="text-sm font-medium text-ink underline-offset-4 hover:underline">Review</Link>}
        />
      )}

      <Card className="p-3 sm:p-4">
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
          <Figure label="Awaiting inspection" value={awaiting} to="/console/inspections" />
          <Figure label="Registered vehicles" value={data.vehicles} to="/console/vehicles" />
          <Figure label={`Tax collected in ${data.year}`} value={data.taxCollectedPkr} format={(n) => formatPkr(Math.round(n))} />
          <Figure label={`${data.year} tax compliance`} value={data.compliancePercent} format={(n) => `${Math.round(n)}%`} to="/console/tax" />
        </div>
      </Card>

      {data.recentTransactions.length > 0 && (
        <Card className="mt-6">
          <CardHeader title="Recent activity" action={<Link to="/console/transactions" className="text-sm text-ink-3 hover:text-ink">All transactions</Link>} />
          <ul className="mt-2 divide-y divide-line">
            {data.recentTransactions.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm sm:px-6">
                <span><span className="font-medium">{KIND_LABEL[t.kind] ?? t.kind}</span>{t.detail ? <span className="text-ink-3">, {t.detail}</span> : null}</span>
                <span className="flex items-center gap-3 text-ink-3">{t.plate && <Plate plate={t.plate} />}{formatDate(t.at, true)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="mt-6 flex items-center gap-2 text-sm text-ink-3">
        <span className={`size-2 rounded-full ${synced ? 'bg-success' : 'bg-danger'}`} aria-hidden />
        {synced
          ? `In sync with the blockchain at block ${data.indexer.lastBlock ?? '-'}.`
          : `Blockchain sync problem${data.indexer.lastError ? `: ${data.indexer.lastError}` : '. The indexer is stopped.'}`}
      </p>
    </>
  );
};

export default Overview;
