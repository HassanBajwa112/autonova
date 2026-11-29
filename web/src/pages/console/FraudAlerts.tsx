import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { api, errorMessage } from '../../api/client.ts';
import { useFraudAlerts } from '../../api/queries.ts';
import type { FraudAlertRow } from '../../api/types.ts';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Hash, LoadingCard, PageHeader, Plate, Textarea, formatDate, useToast } from '../../components/ui/index.ts';
import { KIND_LABEL } from '../citizen/History.tsx';

const TABS = [
  { value: 'open', label: 'To review' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'dismissed', label: 'Dismissed' },
  { value: '', label: 'All' },
];

const levelTone = { high: 'danger', medium: 'warning', low: 'neutral' } as const;

/**
 * SRS 4.1.1 Fraud Detection: the AI module flags suspicious transactions, the admin is notified
 * and reviews each flagged case.
 */
const FraudAlerts = () => {
  const [status, setStatus] = useState('open');
  const { data, isLoading, error } = useFraudAlerts(status);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [reviewing, setReviewing] = useState<{ alert: FraudAlertRow; decision: 'confirmed' | 'dismissed' }>();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [reviewError, setReviewError] = useState<string>();

  const submit = async () => {
    if (!reviewing) return;
    setSaving(true);
    setReviewError(undefined);
    try {
      await api.patch(`/admin/fraud-alerts/${reviewing.alert.id}`, { status: reviewing.decision, note });
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['staff'] }), queryClient.invalidateQueries({ queryKey: ['notifications'] })]);
      notify({ tone: 'success', title: reviewing.decision === 'confirmed' ? 'Marked as fraud' : 'Dismissed as a false alarm' });
      setReviewing(undefined);
      setNote('');
    } catch (err) {
      setReviewError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Fraud alerts" description="Transactions the model found unusual. Review each one and record your decision." />
      {data && !data.modelAvailable && (
        <Alert tone="info" className="mb-4" title="Using rule-based checks">
          The machine-learning service isn't reachable, so transactions are being checked with rules only. Start it with <code className="font-mono">npm run fraud</code>.
        </Alert>
      )}
      <div role="tablist" aria-label="Filter alerts" className="mb-4 flex w-fit gap-1 rounded-xl bg-surface-2 p-1">
        {TABS.map((tab) => (
          <button key={tab.label} role="tab" aria-selected={status === tab.value} onClick={() => setStatus(tab.value)} className={clsx('rounded-lg px-3 py-1.5 text-sm', status === tab.value ? 'bg-surface font-medium text-ink shadow-sm' : 'text-ink-3 hover:text-ink')}>
            {tab.label}
            {tab.value && data?.counts[tab.value as 'open'] ? ` (${data.counts[tab.value as 'open']})` : ''}
          </button>
        ))}
      </div>
      {isLoading && <LoadingCard lines={4} />}
      {error && <Alert tone="danger" title="Couldn't load alerts">{error.message}</Alert>}
      {data && data.alerts.length === 0 && (
        <Card><EmptyState title={status === 'open' ? 'Nothing to review' : 'No alerts here'}>{status === 'open' ? 'No suspicious activity has been flagged.' : 'Try another filter.'}</EmptyState></Card>
      )}
      <div className="space-y-4">
        {data?.alerts.map((a) => (
          <Card key={a.id} className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {a.plate && a.tokenId ? <Link to={`/console/vehicles?plate=${a.plate}`}><Plate plate={a.plate} /></Link> : null}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{KIND_LABEL[a.kind] ?? a.kind}</p>
                <p className="text-sm text-ink-3">{formatDate(a.at, true)}{a.subjectWallet && <>, wallet <Hash value={a.subjectWallet} label="wallet" /></>}</p>
              </div>
              <Badge tone={levelTone[a.level]}>{a.level === 'high' ? 'High risk' : a.level === 'medium' ? 'Medium risk' : 'Low risk'}, score {Math.round(a.score * 100)}</Badge>
              {a.status !== 'open' && <Badge tone={a.status === 'confirmed' ? 'danger' : 'neutral'}>{a.status === 'confirmed' ? 'Confirmed fraud' : 'Dismissed'}</Badge>}
            </div>
            <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-ink-2">
              {a.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
            <p className="mt-3 text-sm text-ink-3">Scored by {a.engine === 'isolation-forest' ? 'the machine-learning model' : 'rule-based checks'}. Transaction <Hash value={a.txHash} label="transaction hash" /></p>
            {a.status === 'open' ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="danger" onClick={() => { setReviewing({ alert: a, decision: 'confirmed' }); setNote(''); }}>Mark as fraud</Button>
                <Button size="sm" variant="secondary" onClick={() => { setReviewing({ alert: a, decision: 'dismissed' }); setNote(''); }}>Dismiss</Button>
                {a.tokenId && <Link to="/console/vehicles" className="self-center text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">Suspend the vehicle</Link>}
              </div>
            ) : (
              <p className="mt-4 rounded-xl bg-surface-2 p-3 text-sm">Reviewed by {a.reviewedBy ?? 'an admin'} on {formatDate(a.reviewedAt, true)}: {a.reviewNote}</p>
            )}
          </Card>
        ))}
      </div>

      <Dialog
        open={Boolean(reviewing)}
        onClose={() => setReviewing(undefined)}
        title={reviewing?.decision === 'confirmed' ? 'Mark as fraud?' : 'Dismiss this alert?'}
        description="Your decision and note are kept on the record."
        footer={<><Button variant="secondary" onClick={() => setReviewing(undefined)}>Cancel</Button><Button variant={reviewing?.decision === 'confirmed' ? 'danger' : 'primary'} loading={saving} onClick={() => void submit()}>{reviewing?.decision === 'confirmed' ? 'Mark as fraud' : 'Dismiss'}</Button></>}
      >
        <Field label="Note" hint="What did you check, and why this decision?" error={reviewError}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </Dialog>
    </>
  );
};

export default FraudAlerts;
