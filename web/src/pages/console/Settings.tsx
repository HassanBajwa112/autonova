import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useReadContract } from 'wagmi';
import { formatEther } from 'viem';
import { PauseCircle, PlayCircle } from 'lucide-react';
import { taxTronRegistryAbi, formatPkr } from '@taxtron/shared';
import { api } from '../../api/client.ts';
import { keys, useMe, usePricing } from '../../api/queries.ts';
import type { Pricing } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, Details, Field, Hash, Input, LoadingCard, PageHeader, trimEth, useToast } from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx, useWallet } from '../../wallet/hooks.ts';
import { taxtronChain } from '../../wallet/config.ts';

const pricingChanged = (check: (p: Pricing) => boolean) => async () => check(await api.get<Pricing>('/public/pricing'));

const Settings = () => {
  const { data: pricing, isLoading } = usePricing();
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const wallet = useWallet(me?.walletAddress);
  const walletReady = wallet.problem === null;
  const feesTx = useContractTx();
  const rateTx = useContractTx();
  const pauseTx = useContractTx();
  const [registration, setRegistration] = useState('');
  const [transfer, setTransfer] = useState('');
  const [pkrPerEth, setPkrPerEth] = useState('');

  const paused = useReadContract({ address: pricing?.registryAddress, abi: taxTronRegistryAbi, functionName: 'paused', chainId: taxtronChain.id, query: { enabled: Boolean(pricing) } });
  const treasury = useReadContract({ address: pricing?.registryAddress, abi: taxTronRegistryAbi, functionName: 'treasury', chainId: taxtronChain.id, query: { enabled: Boolean(pricing) } });

  useEffect(() => {
    if (!pricing) return;
    setRegistration(String(pricing.fees.registrationFeePkr));
    setTransfer(String(pricing.fees.transferFeePkr));
    setPkrPerEth(String(Math.round(1e18 / Number(pricing.fees.weiPerPkr))));
  }, [pricing]);

  if (isLoading || !pricing) return <LoadingCard lines={5} />;

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.pricing });

  const saveFees = async () => {
    const reg = Number(registration);
    const tr = Number(transfer);
    const receipt = await feesTx.run({
      functionName: 'setFees',
      args: [BigInt(reg), BigInt(tr)],
      waitFor: pricingChanged((p) => p.fees.registrationFeePkr === reg && p.fees.transferFeePkr === tr),
    });
    if (receipt) {
      await refresh();
      notify({ tone: 'success', title: 'Fees updated', description: 'New amounts apply to the next payment.' });
    }
  };

  const saveRate = async () => {
    const weiPerPkr = BigInt(Math.round(1e18 / Number(pkrPerEth)));
    const receipt = await rateTx.run({ functionName: 'setExchangeRate', args: [weiPerPkr], waitFor: pricingChanged((p) => p.fees.weiPerPkr === weiPerPkr.toString()) });
    if (receipt) {
      await refresh();
      notify({ tone: 'success', title: 'Exchange rate updated' });
    }
  };

  const togglePause = async () => {
    const receipt = await pauseTx.run({ functionName: paused.data ? 'unpause' : 'pause', args: [] });
    if (receipt) {
      await paused.refetch();
      notify({ tone: paused.data ? 'success' : 'info', title: paused.data ? 'AutoNova resumed' : 'AutoNova paused' });
    }
  };

  const validFee = (v: string) => /^\d+$/.test(v);
  const validRate = /^\d+$/.test(pkrPerEth) && Number(pkrPerEth) > 0;

  return (
    <>
      <PageHeader title="Fees and settings" description="These values live in the smart contract. Changing them needs the admin wallet's signature." />
      <WalletGate expectedAddress={me?.walletAddress}>
        <span />
      </WalletGate>

      <div className="mt-4 space-y-6">
        <Card>
          <CardHeader title="Fees" description="In Pakistani rupees, converted to ETH at the exchange rate below." />
          <CardBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Registration fee (PKR)" error={validFee(registration) ? undefined : 'Whole rupees only.'}>
                <Input inputMode="numeric" value={registration} onChange={(e) => setRegistration(e.target.value)} />
              </Field>
              <Field label="Transfer fee (PKR)" error={validFee(transfer) ? undefined : 'Whole rupees only.'}>
                <Input inputMode="numeric" value={transfer} onChange={(e) => setTransfer(e.target.value)} />
              </Field>
            </div>
            <TxProgress stage={feesTx.stage} hash={feesTx.hash} error={feesTx.error} doneMessage="Fees updated" />
            <Button loading={feesTx.busy} disabled={!walletReady || !validFee(registration) || !validFee(transfer)} onClick={() => void saveFees()}>Save fees</Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Exchange rate" description={`Currently PKR ${Math.round(1e18 / Number(pricing.fees.weiPerPkr)).toLocaleString('en-PK')} = 1 ETH, so the registration fee is ${trimEth(formatEther(BigInt(pricing.fees.registrationFeeWei)))} ETH.`} />
          <CardBody className="space-y-4">
            <Field label="Rupees per 1 ETH" hint="Demo rate for the test network." error={validRate ? undefined : 'Enter a positive whole number.'} className="max-w-xs">
              <Input inputMode="numeric" value={pkrPerEth} onChange={(e) => setPkrPerEth(e.target.value)} />
            </Field>
            <TxProgress stage={rateTx.stage} hash={rateTx.hash} error={rateTx.error} doneMessage="Exchange rate updated" />
            <Button loading={rateTx.busy} disabled={!walletReady || !validRate} onClick={() => void saveRate()}>Save exchange rate</Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Emergency pause" description="Stops all registrations, payments and transfers until resumed. Use it if something goes wrong." />
          <CardBody className="space-y-4">
            {paused.data && <Alert tone="danger" title="AutoNova is paused">Citizens cannot register, pay tax or transfer vehicles.</Alert>}
            <TxProgress stage={pauseTx.stage} hash={pauseTx.hash} error={pauseTx.error} doneMessage={paused.data ? 'Paused' : 'Resumed'} />
            <Button
              variant={paused.data ? 'primary' : 'danger'}
              loading={pauseTx.busy}
              disabled={!walletReady}
              onClick={() => void togglePause()}
              icon={paused.data ? <PlayCircle className="size-4" aria-hidden /> : <PauseCircle className="size-4" aria-hidden />}
            >
              {paused.data ? 'Resume AutoNova' : 'Pause AutoNova'}
            </Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Contract" />
          <CardBody>
            <Details
              items={[
                ['Registry address', <Hash key="r" value={pricing.registryAddress} label="registry address" />],
                ['Treasury', treasury.data ? <Hash key="t" value={treasury.data} label="treasury address" /> : '-'],
                ['Network', `${taxtronChain.name} (chain ID ${pricing.chainId})`],
                ['Tax schedule', `${Object.keys(pricing.schedule.classes).length} vehicle classes; car tax from ${formatPkr(pricing.schedule.classes.Car[0]?.amountPkr ?? 0)}`],
              ]}
            />
          </CardBody>
        </Card>
      </div>
    </>
  );
};

export default Settings;
