import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Check, CircleX } from 'lucide-react';
import { api, errorMessage } from '../../api/client.ts';
import { keys, refreshAfterChainChange, useApplication, useMe, usePricing } from '../../api/queries.ts';
import type { Application } from '../../api/types.ts';
import { Alert, Button, ButtonLink, Card, CardBody, CardHeader, Details, Dialog, LoadingCard, PageHeader, Plate, StatusBadge, formatDate, useToast } from '../../components/ui/index.ts';
import { PaymentSummary } from '../../features/payments/PaymentSummary.tsx';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const Timeline = ({ app }: { app: Application }) => {
  const rejected = app.status === 'rejected';
  const order = ['submitted', 'approved', 'registered'];
  const reached = rejected ? 0 : order.indexOf(app.status);
  const steps = [
    { label: 'Application submitted', detail: formatDate(app.createdAt, true) },
    rejected
      ? { label: 'Not approved', detail: app.rejectionReason ?? '', failed: true }
      : { label: 'Passed inspection', detail: app.approvedAt ? formatDate(app.approvedAt, true) : `Inspection ${formatDate(app.appointment.date)} at ${app.appointment.time}` },
    { label: 'Registered, certificate issued', detail: app.registeredAt ? formatDate(app.registeredAt, true) : 'After the registration fee is paid' },
  ];
  return (
    <ol className="space-y-5">
      {steps.map((step, index) => {
        const done = index <= reached && !('failed' in step);
        const failed = 'failed' in step && step.failed;
        return (
          <li key={step.label} className="flex gap-3">
            <span className={clsx('flex size-7 shrink-0 items-center justify-center rounded-full border-2', done && 'border-brand bg-brand text-brand-ink', failed && 'border-danger bg-danger text-white', !done && !failed && 'border-line-strong')}>
              {done && <Check className="size-4" aria-hidden />}
              {failed && <CircleX className="size-4" aria-hidden />}
            </span>
            <div>
              <p className={clsx('font-semibold', !done && !failed && 'text-ink-3')}>{step.label}</p>
              <p className="text-sm text-ink-2">{step.detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
};

export const ApplicationDetail = () => {
  const { applicationId = '' } = useParams();
  const { data: app, isLoading, error } = useApplication(applicationId);
  const { data: user } = useMe();
  const { data: pricing } = usePricing();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const notify = useToast();
  const tx = useContractTx();
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  if (isLoading) return <LoadingCard lines={6} />;
  if (error || !app) return <Alert tone="danger" title="Application not found">{error?.message}</Alert>;

  const pay = async () => {
    const receipt = await tx.run({
      functionName: 'payRegistrationFee',
      args: [app.inspectionId],
      value: BigInt(pricing!.fees.registrationFeeWei),
      waitFor: async () => (await api.get<{ application: Application }>(`/applications/${app.applicationId}`)).application.status === 'registered',
    });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      notify({ tone: 'success', title: 'Vehicle registered', description: `Your certificate for ${app.plate} is in your wallet.` });
    }
  };

  const withdraw = async () => {
    setWithdrawing(true);
    try {
      await api.delete(`/applications/${app.applicationId}`);
      await queryClient.invalidateQueries({ queryKey: keys.myApplications });
      notify({ tone: 'info', title: 'Application withdrawn', description: 'Your inspection slot has been released.' });
      navigate('/dashboard');
    } catch (err) {
      notify({ tone: 'error', title: 'Could not withdraw', description: errorMessage(err) });
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <>
      <PageHeader
        back={{ to: '/dashboard', label: 'Overview' }}
        title={`${app.vehicle.make} ${app.vehicle.model}`}
        description={`Application ${app.applicationId}`}
        action={<StatusBadge status={app.status} />}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          {app.status === 'approved' && pricing && (
            <Card>
              <CardHeader title="Pay the registration fee" description="Your vehicle passed inspection. Paying issues your certificate and makes the registration official." />
              <CardBody className="space-y-5">
                <div className="flex items-center gap-3">
                  <span className="text-sm text-ink-2">Your plate</span>
                  <Plate plate={app.plate!} size="lg" />
                </div>
                <PaymentSummary lines={[{ label: 'Registration fee', pkr: pricing.fees.registrationFeePkr, wei: pricing.fees.registrationFeeWei }]} />
                <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Registration complete" />
                {tx.stage === 'done' && app.tokenId ? (
                  <ButtonLink to={`/vehicles/${app.tokenId}`}>View your vehicle and certificate</ButtonLink>
                ) : (
                  <WalletGate expectedAddress={user?.walletAddress}>
                    <Button size="lg" loading={tx.busy} onClick={() => void pay()}>
                      Pay registration fee
                    </Button>
                  </WalletGate>
                )}
              </CardBody>
            </Card>
          )}

          {app.status === 'registered' && app.tokenId && (
            <Alert tone="success" title="Registration complete" action={<ButtonLink to={`/vehicles/${app.tokenId}`} size="sm">View vehicle</ButtonLink>}>
              Certificate #{app.tokenId} was issued to your wallet on {formatDate(app.registeredAt)}.
            </Alert>
          )}

          {app.status === 'rejected' && (
            <Alert tone="danger" title="Your vehicle was not approved" action={<ButtonLink to="/vehicles/new" size="sm" variant="secondary">Apply again</ButtonLink>}>
              {app.rejectionReason}
            </Alert>
          )}

          {app.status === 'submitted' && (
            <Alert tone="info" title={`Inspection on ${formatDate(app.appointment.date)} at ${app.appointment.time} PKT`}>
              Bring the vehicle, your original CNIC and its purchase or import documents. You'll pay the registration fee only after it passes.
            </Alert>
          )}

          <Card>
            <CardHeader title="Vehicle details" />
            <CardBody>
              <Details
                items={[
                  ['Make & model', `${app.vehicle.make} ${app.vehicle.model}${app.vehicle.variant ? ` ${app.vehicle.variant}` : ''}`],
                  ['Model year', app.vehicle.modelYear],
                  ['Engine', `${app.vehicle.engineCC.toLocaleString()} cc, ${app.vehicle.fuelType}`],
                  ['Class', app.vehicle.vehicleClass],
                  ['Colour', app.vehicle.color],
                  ['Details from', app.source === 'catalog' ? 'Manufacturer catalog' : 'Entered by you'],
                  ['Chassis number', <span key="c" className="font-mono">{app.vehicle.chassisNumber}</span>],
                  ['Engine number', <span key="e" className="font-mono">{app.vehicle.engineNumber}</span>],
                ]}
              />
              {app.inspectorNotes && <p className="mt-5 rounded-lg bg-surface-2 p-3 text-sm"><strong>Inspector's notes:</strong> {app.inspectorNotes}</p>}
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-6">
          <Card>
            <CardHeader title="Progress" />
            <CardBody>
              <Timeline app={app} />
            </CardBody>
          </Card>
          {app.status === 'submitted' && !app.plate && (
            <Button variant="secondary" className="w-full" onClick={() => setWithdrawOpen(true)}>
              Withdraw application
            </Button>
          )}
        </aside>
      </div>

      <Dialog
        open={withdrawOpen}
        onClose={() => setWithdrawOpen(false)}
        title="Withdraw this application?"
        description="Your inspection slot will be released. You can apply again at any time."
        footer={
          <>
            <Button variant="secondary" onClick={() => setWithdrawOpen(false)}>Keep it</Button>
            <Button variant="danger" loading={withdrawing} onClick={() => void withdraw()}>Withdraw</Button>
          </>
        }
      />
    </>
  );
};
