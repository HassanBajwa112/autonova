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
  /** Process every new block once. With `budgetMs`, stop cleanly (between events) once that much time has passed. */
  syncOnce(opts?: { budgetMs?: number }): Promise<void>;
  status(): IndexerStatus;
}

const CHUNK = 2_000n;

export const createIndexer = (opts: {
  chain: ChainService;
  enabled: boolean;
  pollMs: number;
  fraud?: FraudService;
  onRegistered?: (tokenId: number) => void;
  /** Stay this many blocks behind the newest, for public RPCs whose nodes disagree by a block. 0 for a local chain. */
  confirmations?: number;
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

  const doSync = async (deadline?: number) => {
    if (!chain.isConfigured() || !chain.publicClient || !chain.registryAddress) return;
    // Only one instance indexes at a time (matters when several serverless instances run together).
    if (!(await acquireIndexerLease(stateId, 30))) return;
    try {
      await syncChain(deadline);
    } finally {
      await releaseIndexerLease(stateId).catch(() => undefined);
    }
  };

  const syncChain = async (deadline?: number) => {
    const outOfTime = () => deadline !== undefined && Date.now() > deadline;
    const client = chain.publicClient!;
    if (!reconciled) {
      const genesis = await client.getBlock({ blockNumber: 0n });
      await reconcileChain(`${chain.chainId}:${genesis.hash}:${chain.registryAddress!.toLowerCase()}`);
      reconciled = true;
    }
    const saved = await getIndexerBlock(stateId);
    let from = saved !== undefined ? BigInt(saved) + 1n : chain.deployBlock;
    // Hosted RPCs sit behind load balancers whose nodes can be a block behind each other; with a margin,
    // a log query never names a block the answering node lacks.
    const newest = await client.getBlockNumber();
    const margin = BigInt(opts.confirmations ?? 0);
    const head = newest > margin ? newest - margin : 0n;
    status.headBlock = Number(newest);

    while (from <= head && !outOfTime()) {
      const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
      const events = (await client.getContractEvents({
        address: chain.registryAddress!,
        abi: taxTronRegistryAbi,
        fromBlock: from,
        toBlock: to,
      })) as unknown as ChainEvent[];

      let finished = true;
      for (const event of events) {
        if (outOfTime()) {
          finished = false; // pick this chunk up again next time; every handler is idempotent
          break;
        }
        await handleEvent(event, {
          chain,
          at: await blockTime(event.blockNumber),
          fraud: opts.fraud,
          onRegistered: opts.onRegistered,
        });
      }
      if (!finished) break;
      await setIndexerBlock(stateId, Number(to));
      status.lastBlock = Number(to);
      from = to + 1n;
    }
    if (status.lastBlock === null) status.lastBlock = saved ?? Number(chain.deployBlock) - 1;
    status.lagBlocks = Number(newest) - (status.lastBlock ?? 0);
    status.lastSyncAt = new Date().toISOString();
    status.lastError = null;
  };

  const syncOnce = (syncOpts: { budgetMs?: number } = {}) => {
    // Never run two syncs at once; a second caller waits for the one in flight.
    syncing ??= doSync(syncOpts.budgetMs !== undefined ? Date.now() + syncOpts.budgetMs : undefined).finally(() => {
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
