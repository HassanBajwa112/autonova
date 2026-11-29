import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import { Alert, Button, shortAddress } from '../components/ui/index.ts';
import { useWallet } from './hooks.ts';
import { taxtronChain } from './config.ts';

/**
 * Renders `children` (usually a payment button) only when the wallet is ready: installed,
 * connected, on the AutoNova chain and, if given, the wallet this account belongs to.
 * Otherwise it explains the one thing to fix, with a button to fix it where possible.
 */
export const WalletGate = ({ expectedAddress, children }: { expectedAddress?: string; children: ReactNode }) => {
  const wallet = useWallet(expectedAddress);

  switch (wallet.problem) {
    case 'unavailable':
      return (
        <Alert tone="warning" title="MetaMask is needed for payments">
          Install the{' '}
          <a className="font-semibold text-brand underline" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
            MetaMask browser extension
          </a>
          , then reload this page. If it is installed, make sure it is enabled for this site.
        </Alert>
      );
    case 'disconnected':
      return (
        <Button icon={<Wallet className="size-4" aria-hidden />} loading={wallet.connecting} onClick={() => void wallet.connect()}>
          Connect wallet
        </Button>
      );
    case 'wrong-chain':
      return (
        <Alert
          tone="warning"
          title="Your wallet is on a different network"
          action={
            <Button size="sm" loading={wallet.switching} onClick={() => void wallet.switchChain()}>
              Switch to {taxtronChain.name}
            </Button>
          }
        >
          AutoNova runs on {taxtronChain.name} (chain ID {taxtronChain.id}). MetaMask will ask you to add or switch to it.
        </Alert>
      );
    case 'wrong-account':
      return (
        <Alert tone="warning" title="MetaMask is using a different account">
          Your AutoNova account uses wallet <span className="font-mono font-semibold">{shortAddress(expectedAddress!)}</span>, but MetaMask is
          on <span className="font-mono font-semibold">{shortAddress(wallet.address!)}</span>. Switch accounts in MetaMask to continue.
        </Alert>
      );
    default:
      return <>{children}</>;
  }
};
