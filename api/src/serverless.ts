/**
 * Vercel entry point: the whole API as one serverless function (`web/api/index.js` is this file,
 * bundled by scripts/bundle-api.mjs at build time).
 *
 * A serverless function has no background loop, so the chain indexer runs on demand instead: a
 * request that arrives when the last sync is older than a few seconds syncs first (bounded), then
 * is answered. The database lease in the indexer keeps simultaneous instances from indexing at once.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { connectDb, resetDb } from './db/client.ts';
import { loadConfig } from './config.ts';
import { logger } from './logger.ts';
import { createApp } from './app.ts';
import { createChainService } from './chain/service.ts';
import { createIndexer, type Indexer } from './chain/indexer.ts';
import { createSessionTools } from './auth/session.ts';
import { createCertificateService } from './modules/certificates/service.ts';
import { createChatService } from './modules/chat/service.ts';
import { createFraudService } from './fraud/service.ts';
import { runTaxReminders } from './modules/notifications/deadlines.ts';

const SYNC_EVERY_MS = 8_000;
const SYNC_BUDGET_MS = 8_000;
/** After this long without a request the function may have been frozen: its database connection is not trusted. */
const IDLE_RESET_MS = 3_000;
const REMIND_EVERY_MS = 6 * 3600 * 1000;

interface Booted {
  app: Express;
  indexer: Indexer;
}

let booted: Promise<Booted> | undefined;
let lastSyncStarted = 0;
let lastReminders = 0;
let lastActivity = 0;
/** Requests being handled right now in this instance (a function instance can serve several at once). */
let inflight = 0;

const boot = async (): Promise<Booted> => {
  const config = loadConfig();
  // One connection per instance with one query at a time (Supabase's pooler multiplexes the instances, and
  // hangs when a second connection opens or queries are pipelined while another is busy).
  connectDb(config.databaseUrl, { max: 1, maxPipeline: 1 });
  const chain = createChainService(config);
  const certificates = createCertificateService(config, chain);
  const deps = {
    config,
    chain,
    sessions: createSessionTools(config),
    certificates,
    chat: createChatService(config, chain),
    fraud: createFraudService(config.fraudServiceUrl),
  };
  const indexer = createIndexer({
    chain,
    enabled: true,
    pollMs: 0,
    confirmations: 1,
    fraud: deps.fraud,
    onRegistered: (tokenId) => {
      certificates.issue(tokenId).catch((error) => logger.error({ err: error, tokenId }, 'Certificate issue failed'));
    },
  });
  return { app: createApp(deps, indexer.status), indexer };
};

/**
 * Bring the database up to the chain, at most every few seconds. All the work finishes before the
 * response is sent (the indexer stops itself at the budget): a serverless function is frozen once it
 * answers, so nothing may be left running in the background.
 */
const syncIfStale = async ({ indexer }: Booted) => {
  const now = Date.now();
  if (now - lastSyncStarted < SYNC_EVERY_MS) return;
  lastSyncStarted = now;
  await indexer.syncOnce({ budgetMs: SYNC_BUDGET_MS }).catch((error) => logger.warn({ err: error }, 'On-demand chain sync failed'));
  if (now - lastReminders > REMIND_EVERY_MS) {
    lastReminders = now;
    await runTaxReminders().catch((error) => logger.warn({ err: error }, 'Tax reminders failed'));
  }
};

const unavailable = (res: ServerResponse, message: string) => {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ error: { code: 'backend_not_connected', message } }));
};

/** vercel.json rewrites /api/* to this function with the original path in `__path`; restore it. */
const restoreUrl = (req: IncomingMessage) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.searchParams.get('__path');
  if (path === null) return;
  url.searchParams.delete('__path');
  req.url = `/api/${path}${url.search}`;
};

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    booted ??= boot();
    const ready = await booted;
    // The function may have been frozen since the last request: do not trust the old connection. Only
    // replace the pool when this is the only request in flight, or it would cut off the others.
    inflight += 1;
    if (inflight === 1 && lastActivity && Date.now() - lastActivity > IDLE_RESET_MS) await resetDb();
    res.once('close', () => {
      inflight -= 1;
      lastActivity = Date.now();
    });
    restoreUrl(req);

    // Vercel may already have parsed the body; tell body-parser so it does not wait for a stream that is gone.
    try {
      const parsed = (req as IncomingMessage & { body?: unknown }).body;
      if (parsed !== undefined) (req as IncomingMessage & { _body?: boolean })._body = true;
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: { code: 'bad_json', message: 'The request body is not valid JSON.' } }));
      return;
    }

    if (!(req.url ?? '').startsWith('/api/health')) await syncIfStale(ready);
    ready.app(req, res);
  } catch (error) {
    booted = undefined; // try again on the next request (a fixed env var or a restored database)
    logger.error({ err: error }, 'API failed to start');
    unavailable(res, 'The AutoNova backend is not available right now. Please try again shortly.');
  }
}
