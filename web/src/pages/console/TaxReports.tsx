import { useState } from 'react';
import { formatPkr } from '@taxtron/shared';
import { useComplianceReport, useTaxPayments } from '../../api/queries.ts';
import { Alert, Button, ButtonLink, Card, CardHeader, EmptyState, Hash, Input, LoadingCard, PageHeader, Plate, Select, formatDate } from '../../components/ui/index.ts';

const Figure = ({ label, value }: { label: string; value: string | number }) => (
  <div className="p-3">
    <p className="text-2xl font-semibold tracking-tight whitespace-nowrap">{value}</p>
    <p className="mt-0.5 text-sm text-ink-3">{label}</p>
  </div>
);

/**
 * SRS: "Admin can access tax payment records" and "generate reports related to tax compliance".
 */
const TaxReports = () => {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const report = useComplianceReport(year);
  const payments = useTaxPayments(year, q);
  const years = Array.from({ length: 6 }, (_, i) => thisYear - i);

  return (
    <>
      <PageHeader
        title="Tax and compliance"
        description="Who has paid, who hasn't, and what has been collected."
        action={
          <>
            <label htmlFor="report-year" className="sr-only">Year</label>
            <Select id="report-year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-11 w-28">
              {years.map((y) => <option key={y}>{y}</option>)}
            </Select>
            <a href={`/api/admin/reports/tax-compliance?year=${year}&format=csv`} download className="inline-flex h-11 items-center justify-center rounded-xl border border-line-strong bg-glass px-5 font-medium text-ink hover:bg-glass-strong">
              Download report (CSV)
            </a>
          </>
        }
      />

      {report.isLoading && <LoadingCard lines={3} />}
      {report.error && <Alert tone="danger" title="Couldn't build the report">{report.error.message}</Alert>}
      {report.data && (
        <>
          <Card className="p-3 sm:p-4">
            <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
              <Figure label="Compliance" value={`${report.data.totals.compliancePercent}%`} />
              <Figure label={`Paid of ${report.data.totals.vehicles} vehicles`} value={report.data.totals.paid} />
              <Figure label="Unpaid" value={report.data.totals.unpaid} />
              <Figure label="Collected" value={formatPkr(report.data.totals.collectedPkr)} />
            </div>
          </Card>
          <p className="mt-3 text-sm text-ink-3">
            {year} tax is due by {formatDate(report.data.deadline)}
            {report.data.daysToDeadline >= 0 ? `, in ${report.data.daysToDeadline} days.` : `, ${-report.data.daysToDeadline} days ago.`}
          </p>

          {report.data.byClass.length > 0 && (
            <Card className="mt-6">
              <CardHeader title="By vehicle class" />
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-ink-3">
                  <tr><th className="px-5 py-2 font-medium sm:px-6">Class</th><th className="py-2 font-medium">Vehicles</th><th className="py-2 font-medium">Paid</th><th className="px-5 py-2 text-right font-medium sm:px-6">Collected</th></tr>
                </thead>
                <tbody>
                  {report.data.byClass.map((c) => (
                    <tr key={c.vehicleClass} className="border-t border-line">
                      <td className="px-5 py-2.5 sm:px-6">{c.vehicleClass}</td><td className="py-2.5">{c.vehicles}</td><td className="py-2.5">{c.paid}</td><td className="px-5 py-2.5 text-right sm:px-6">{formatPkr(c.collectedPkr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <Card className="mt-6">
            <CardHeader title={`Not yet paid for ${year}`} description="These vehicles have no payment recorded." />
            {report.data.unpaid.length === 0 ? (
              <EmptyState title="Everyone has paid">All active vehicles are up to date for {String(year)}.</EmptyState>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                  <tbody>
                    {report.data.unpaid.map((v) => (
                      <tr key={v.tokenId} className="border-t border-line">
                        <td className="px-5 py-3 sm:px-6"><Plate plate={v.plate} /></td>
                        <td className="py-3">{v.make} {v.model}<p className="text-ink-3">{v.vehicleClass}</p></td>
                        <td className="py-3">{v.ownerName || '-'}</td>
                        <td className="px-5 py-3 text-right sm:px-6"><Hash value={v.ownerWallet} label="owner wallet" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Card className="mt-6">
        <CardHeader
          title="Payment records"
          description={payments.data ? `${payments.data.total} payment${payments.data.total === 1 ? '' : 's'}, ${formatPkr(payments.data.totalPkr)} in ${year}` : undefined}
          action={
            <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQ(query.trim()); }}>
              <label htmlFor="pay-search" className="sr-only">Plate</label>
              <Input id="pay-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Plate" className="h-9 w-32 font-mono uppercase" />
              <Button type="submit" variant="secondary" size="sm">Search</Button>
            </form>
          }
        />
        {payments.isLoading ? <div className="p-6"><LoadingCard lines={2} /></div> : payments.data && payments.data.payments.length === 0 ? (
          <EmptyState title="No payments recorded">Tax payments appear here as soon as they are confirmed.</EmptyState>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-ink-3">
                <tr><th className="px-5 py-2 font-medium sm:px-6">Paid on</th><th className="py-2 font-medium">Vehicle</th><th className="py-2 font-medium">Owner</th><th className="py-2 font-medium">Amount</th><th className="px-5 py-2 text-right font-medium sm:px-6">Receipt</th></tr>
              </thead>
              <tbody>
                {payments.data?.payments.map((p) => (
                  <tr key={p.txHash} className="border-t border-line">
                    <td className="px-5 py-2.5 whitespace-nowrap sm:px-6">{formatDate(p.paidAt, true)}</td>
                    <td className="py-2.5"><Plate plate={p.plate} /></td>
                    <td className="py-2.5">{p.ownerName ?? '-'}</td>
                    <td className="py-2.5">{formatPkr(p.amountPkr)}<span className="text-ink-3"> for {p.year}</span></td>
                    <td className="px-5 py-2.5 text-right sm:px-6"><Hash value={p.txHash} label="transaction hash" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ButtonLink to="/console/transactions" variant="ghost" className="mt-4">See all blockchain transactions</ButtonLink>
    </>
  );
};

export default TaxReports;
