import { taxTronRegistryAbi } from '@taxtron/shared';
import { logger } from '../logger.ts';
import { acquireIndexerLease, getIndexerBlock, releaseIndexerLease, setIndexerBlock } from '../repos/chain.ts';
import { handleEvent, type ChainEvent } from './handlers.ts';
import { reconcileChain } from './reconcile.ts';
import type { ChainService } from './service.ts';
import type { FraudService } from '../fraud/service.ts';

export interface IndexerStatus {
  enabled: boolean;
  running: boolean;
  lastBlock: number | null;
  headBlock: number | null;
  lagBlocks: number | null;
  lastError: string | null;
  lastSyncAt: string | null;
}

export interface Indexer {
  start(): void;
  stop(): void;
  /** Process every new block once. Exposed for tests and scripts. */
  syncOnce(): Promise<void>;
  status(): IndexerStatus;
}

const CHUNK = 2_000n;

export const createIndexer = (opts: {
  chain: ChainService;
  enabled: boolean;
  pollMs: number;
  fraud?: FraudService;
  onRegistered?: (tokenId: number) => void;
}): Indexer => {
  const { chain } = opts;
  const status: IndexerStatus = {
    enabled: opts.enabled && chain.isConfigured(),
    running: false,
    lastBlock: null,
    headBlock: null,
    lagBlocks: null,
    lastError: null,
    lastSyncAt: null,
  };
  const stateId = `${chain.chainId}:${chain.registryAddress?.toLowerCase()}`;
  let timer: NodeJS.Timeout | undefined;
  let syncing: Promise<void> | undefined;
  let reconciled = false;
  const blockTimes = new Map<bigint, Date>();

  const blockTime = async (blockNumber: bigint) => {
    const cached = blockTimes.get(blockNumber);
    if (cached) return cached;
    const block = await chain.publicClient!.getBlock({ blockNumber });
    const at = new Date(Number(block.timestamp) * 1000);
    if (blockTimes.size > 1_000) blockTimes.clear();
    blockTimes.set(blockNumber, at);
    return at;
  };

  const doSync = async () => {
    if (!chain.isConfigured() || !chain.publicClient || !chain.registryAddress) return;
    // Only one instance indexes at a time (matters when several serverless instances run together).
    if (!(await acquireIndexerLease(stateId, 30))) return;
    try {
      await syncChain();
    } finally {
      await releaseIndexerLease(stateId).catch(() => undefined);
    }
  };

  const syncChain = async () => {
    const client = chain.publicClient!;
    if (!reconciled) {
      const genesis = await client.getBlock({ blockNumber: 0n });
      await reconcileChain(`${chain.chainId}:${genesis.hash}:${chain.registryAddress!.toLowerCase()}`);
      reconciled = true;
    }
    const saved = await getIndexerBlock(stateId);
    let from = saved !== undefined ? BigInt(saved) + 1n : chain.deployBlock;
    const head = await client.getBlockNumber();
    status.headBlock = Number(head);

    while (from <= head) {
      const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
      const events = (await client.getContractEvents({
        address: chain.registryAddress!,
        abi: taxTronRegistryAbi,
        fromBlock: from,
        toBlock: to,
      })) as unknown as ChainEvent[];

      for (const event of events) {
        await handleEvent(event, {
          chain,
          at: await blockTime(event.blockNumber),
          fraud: opts.fraud,
          onRegistered: opts.onRegistered,
        });
      }
      await setIndexerBlock(stateId, Number(to));
      status.lastBlock = Number(to);
      from = to + 1n;
    }
    if (status.lastBlock === null) status.lastBlock = saved ?? Number(chain.deployBlock) - 1;
    status.lagBlocks = Number(head) - (status.lastBlock ?? 0);
    status.lastSyncAt = new Date().toISOString();
    status.lastError = null;
  };

  const syncOnce = () => {
    // Never run two syncs at once; a second caller waits for the one in flight.
    syncing ??= doSync().finally(() => {
      syncing = undefined;
    });
    return syncing;
  };

  const loop = async () => {
    try {
      await syncOnce();
    } catch (error) {
      status.lastError = (error as Error).message;
      logger.warn({ err: error }, 'Chain indexer sync failed; retrying');
    }
    if (status.running) timer = setTimeout(loop, opts.pollMs);
  };

  return {
    start() {
      if (!status.enabled || status.running) return;
      status.running = true;
      logger.info({ registry: chain.registryAddress, chainId: chain.chainId }, 'Chain indexer started');
      void loop();
    },
    stop() {
      status.running = false;
      if (timer) clearTimeout(timer);
    },
    syncOnce,
    status: () => ({ ...status }),
  };
};
