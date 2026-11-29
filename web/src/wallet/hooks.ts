import { useCallback, useState } from 'react';
import { useConnect, useConnection, useConnectors, usePublicClient, useSwitchChain, useWriteContract } from 'wagmi';
import type { Hex, TransactionReceipt } from 'viem';
import { taxTronRegistryAbi } from '@taxtron/shared';
import { taxtronChain } from './config.ts';
import { describeTxError } from './errors.ts';
import { usePricing, waitForIndexer } from '../api/queries.ts';

/** The best wallet connector: MetaMask if it announced itself, otherwise any injected wallet. */
export const useWalletConnector = () => {
  const connectors = useConnectors();
  const preferred =
    connectors.find((c) => c.id === 'io.metamask') ??
    connectors.find((c) => c.type === 'injected' && c.id !== 'injected') ??
    connectors.find((c) => c.id === 'injected');
  const discovered = connectors.some((c) => c.id !== 'injected');
  const available = discovered || (typeof window !== 'undefined' && 'ethereum' in window);
  return { connector: preferred, available };
};

export type WalletProblem = 'unavailable' | 'disconnected' | 'wrong-chain' | 'wrong-account' | null;

/**
 * Everything a page needs to know about the wallet before sending a transaction: is there one,
 * is it connected, on the right chain, and is it the wallet this AutoNova account belongs to?
 */
export const useWallet = (expectedAddress?: string) => {
  const connection = useConnection();
  const { connector, available } = useWalletConnector();
  const { mutateAsync: connectAsync, isPending: connecting } = useConnect();
  const { mutateAsync: switchChainAsync, isPending: switching } = useSwitchChain();

  const address = connection.address;
  let problem: WalletProblem = null;
  if (!available) problem = 'unavailable';
  else if (!connection.isConnected || !address) problem = 'disconnected';
  else if (connection.chainId !== taxtronChain.id) problem = 'wrong-chain';
  else if (expectedAddress && address.toLowerCase() !== expectedAddress.toLowerCase()) problem = 'wrong-account';

  const connect = useCallback(async () => {
    if (!connector) throw new Error('No browser wallet found. Install MetaMask to continue.');
    const result = await connectAsync({ connector, chainId: taxtronChain.id });
    return result.accounts[0]!;
  }, [connectAsync, connector]);

  const switchChain = useCallback(() => switchChainAsync({ chainId: taxtronChain.id }), [switchChainAsync]);

  return { address, problem, connect, connecting, switchChain, switching, isConnected: connection.isConnected };
};

export type TxStage = 'idle' | 'wallet' | 'pending' | 'indexing' | 'done' | 'error';

interface RunOptions {
  functionName: string;
  args: readonly unknown[];
  value?: bigint;
  /** Resolves true once the API reflects the change (e.g. the indexer recorded the payment). */
  waitFor?: () => Promise<boolean>;
}

/**
 * Send a AutoNova contract transaction with clear stages:
 * confirm in wallet -> waiting for the blockchain -> updating records -> done.
 * The call is simulated first, so a doomed transaction fails with a readable reason
 * before the user is asked to sign anything.
 */
export const useContractTx = () => {
  const [stage, setStage] = useState<TxStage>('idle');
  const [hash, setHash] = useState<Hex>();
  const [error, setError] = useState<string>();
  const { data: pricing } = usePricing();
  const publicClient = usePublicClient({ chainId: taxtronChain.id });
  const { mutateAsync: writeContractAsync } = useWriteContract();
  const connection = useConnection();

  const reset = useCallback(() => {
    setStage('idle');
    setHash(undefined);
    setError(undefined);
  }, []);

  const run = useCallback(
    async ({ functionName, args, value, waitFor }: RunOptions): Promise<TransactionReceipt | undefined> => {
      setError(undefined);
      setHash(undefined);
      try {
        if (!pricing?.registryAddress) throw new Error('The AutoNova contract is not available. Is the local chain running?');
        if (!connection.address) throw new Error('Connect your wallet first.');
        if (!publicClient) throw new Error('Could not reach the blockchain.');
        setStage('wallet');
        const { request } = await publicClient.simulateContract({
          address: pricing.registryAddress,
          abi: taxTronRegistryAbi,
          functionName,
          args,
          value,
          account: connection.address,
        } as never);
        const txHash = await writeContractAsync(request as never);
        setHash(txHash);
        setStage('pending');
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') throw new Error('The transaction failed on the blockchain.');
        if (waitFor) {
          setStage('indexing');
          await waitForIndexer(waitFor);
        }
        setStage('done');
        return receipt;
      } catch (err) {
        setError(describeTxError(err));
        setStage('error');
        return undefined;
      }
    },
    [pricing?.registryAddress, connection.address, publicClient, writeContractAsync],
  );

  return { run, stage, hash, error, reset, busy: stage === 'wallet' || stage === 'pending' || stage === 'indexing' };
};
