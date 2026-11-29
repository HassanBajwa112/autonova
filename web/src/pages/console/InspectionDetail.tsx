import { useState } from 'react';
import { useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorMessage } from '../../api/client.ts';
import { refreshAfterChainChange, useApplication, useMe } from '../../api/queries.ts';
import type { Application, PreparedApproval } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, Details, Dialog, Field, Hash, Input, LoadingCard, PageHeader, Plate, StatusBadge, Textarea, fieldErrors, formatDate, useToast } from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const InspectionDetail = () => {
  const { applicationId = '' } = useParams();
  const { data: app, isLoading, error, refetch } = useApplication(applicationId);
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const approveTx = useContractTx();
  const revokeTx = useContractTx();
  const [plate, setPlate] = useState('');
  const [notes, setNotes] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string>();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState<string>();
  const [rejecting, setRejecting] = useState(false);

  if (isLoading) return <LoadingCard lines={6} />;
  if (error || !app) return <Alert tone="danger" title="Application not found">{error?.message}</Alert>;

  const isStatus = (status: Application['status']) => async () =>
    (await api.get<{ application: Application }>(`/applications/${app.applicationId}`)).application.status === status;

  const approve = async () => {
    setPreparing(true);
    setPrepareError(undefined);
    let prepared: PreparedApproval;
    try {
      prepared = await api.post<PreparedApproval>(`/applications/${app.applicationId}/prepare-approval`, {
        plate: plate.trim() || undefined,
        notes: notes.trim() || undefined,
      });
    } catch (err) {
      setPrepareError(err instanceof ApiError ? `${err.message} ${Object.values(fieldErrors(err.details)).join(' ')}`.trim() : errorMessage(err));
      setPreparing(false);
      return;
    }
    setPreparing(false);
    const { inspectionId, applicant, spec } = prepared.transaction.args;
    const receipt = await approveTx.run({ functionName: 'approveInspection', args: [inspectionId, applicant, spec], waitFor: isStatus('approved') });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      await refetch();
      notify({ tone: 'success', title: 'Approved on the blockchain', description: `Plate ${spec.plate} reserved. The applicant can now pay the registration fee.` });
    }
  };

  const revoke = async () => {
    const receipt = await revokeTx.run({ functionName: 'revokeApproval', args: [app.inspectionId], waitFor: isStatus('rejected') });
    if (receipt) {
      await refreshAfterChainChange(queryClient);
      await refetch();
      notify({ tone: 'info', title: 'Approval revoked', description: 'The plate has been released.' });
    }
  };

  const reject = async () => {
    setRejecting(true);
    setRejectError(undefined);
    try {
      await api.post(`/applications/${app.applicationId}/reject`, { reason });
      await refreshAfterChainChange(queryClient);
      await refetch();
      setRejectOpen(false);
      notify({ tone: 'info', title: 'Application rejected', description: 'The applicant can see your reason.' });
    } catch (err) {
      setRejectError(err instanceof ApiError ? Object.values(fieldErrors(err.details))[0] ?? err.message : errorMessage(err));
    } finally {
      setRejecting(false);
    }
  };

  return (
    <>
      <PageHeader
        back={{ to: '/console/inspections', label: 'Inspections' }}
        title={`${app.vehicle.make} ${app.vehicle.model} (${app.vehicle.modelYear})`}
        description={`${app.applicationId}, submitted ${formatDate(app.createdAt, true)}`}
        action={<StatusBadge status={app.status} />}
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Vehicle" description={app.source === 'catalog' ? 'Details from the manufacturer catalog' : 'Details entered by the applicant: check them against the papers'} />
            <CardBody>
              <Details
                columns={3}
                items={[
                  ['Make & model', `${app.vehicle.make} ${app.vehicle.model}${app.vehicle.variant ? ` ${app.vehicle.variant}` : ''}`],
                  ['Model year', app.vehicle.modelYear],
                  ['Engine', `${app.vehicle.engineCC.toLocaleString()} cc, ${app.vehicle.fuelType}`],
                  ['Class', app.vehicle.vehicleClass],
                  ['Colour', app.vehicle.color],
                  ['Inspection slot', `${formatDate(app.appointment.date)} at ${app.appointment.time}`],
                  ['Chassis number', <span key="c" className="font-mono">{app.vehicle.chassisNumber}</span>],
                  ['Engine number', <span key="e" className="font-mono">{app.vehicle.engineNumber}</span>],
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Applicant" description="Check the CNIC in person against the original card." />
            <CardBody>
              <Details
                columns={3}
                items={[
                  ['Name', app.applicant?.fullName],
                  ["Father's name", app.applicant?.fatherName],
                  ['CNIC', <span key="n" className="font-mono">{app.applicant?.cnic}</span>],
                  ['Phone', app.applicant?.phone],
                  ['Email', app.applicant?.email],
                  ['Wallet', <Hash key="w" value={app.applicantWallet} label="wallet" />],
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <aside className="space-y-6">
          {app.status === 'submitted' && (
            <Card>
              <CardHeader title="Decision" description="Approval is signed with your staff wallet and recorded on the blockchain." />
              <CardBody className="space-y-4">
                <Field label="Number plate" optional hint="Leave empty to assign the next plate in the series.">
                  <Input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder={app.plate ?? 'e.g. LEA-1234'} className="font-mono uppercase" />
                </Field>
                <Field label="Inspection notes" optional>
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Condition, documents checked…" />
                </Field>
                {prepareError && <Alert tone="danger">{prepareError}</Alert>}
                <TxProgress stage={approveTx.stage} hash={approveTx.hash} error={approveTx.error} doneMessage="Approved" />
                <WalletGate expectedAddress={me?.walletAddress}>
                  <Button className="w-full" loading={preparing || approveTx.busy} onClick={() => void approve()}>
                    Approve and sign
                  </Button>
                </WalletGate>
                <Button variant="secondary" className="w-full" disabled={approveTx.busy} onClick={() => setRejectOpen(true)}>
                  Reject
                </Button>
              </CardBody>
            </Card>
          )}

          {app.status === 'approved' && (
            <Card>
              <CardHeader title="Approved" description={`Approved ${formatDate(app.approvedAt, true)}. Waiting for the applicant to pay.`} />
              <CardBody className="space-y-4">
                <Plate plate={app.plate!} size="lg" />
                {app.approvalTxHash && <p className="text-sm text-ink-2">Transaction <Hash value={app.approvalTxHash} label="transaction hash" /></p>}
                <TxProgress stage={revokeTx.stage} hash={revokeTx.hash} error={revokeTx.error} doneMessage="Approval revoked" />
                <WalletGate expectedAddress={me?.walletAddress}>
                  <Button variant="secondary" className="w-full" loading={revokeTx.busy} onClick={() => void revoke()}>
                    Revoke approval
                  </Button>
                </WalletGate>
              </CardBody>
            </Card>
          )}

          {app.status === 'registered' && (
            <Alert tone="success" title="Registered">
              Certificate #{app.tokenId} issued {formatDate(app.registeredAt, true)} with plate <strong>{app.plate}</strong>.
            </Alert>
          )}
          {app.status === 'rejected' && <Alert tone="danger" title="Rejected">{app.rejectionReason}</Alert>}
          {app.inspectorNotes && <p className="rounded-xl bg-surface-2 p-4 text-sm"><strong>Notes:</strong> {app.inspectorNotes}</p>}
        </aside>
      </div>

      <Dialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="Reject this application?"
        description="The applicant will see your reason and can apply again."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={rejecting} onClick={() => void reject()}>Reject application</Button>
          </>
        }
      >
        <Field label="Reason" hint="Be specific, e.g. 'Chassis number on the frame does not match the papers.'" error={rejectError}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Dialog>
    </>
  );
};

export default InspectionDetail;
