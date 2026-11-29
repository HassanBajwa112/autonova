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
import { connectDb } from './db/client.ts';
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
const SYNC_BUDGET_MS = 7_000;
const REMIND_EVERY_MS = 6 * 3600 * 1000;

interface Booted {
  app: Express;
  indexer: Indexer;
}

let booted: Promise<Booted> | undefined;
let lastSyncStarted = 0;
let lastReminders = 0;

const boot = async (): Promise<Booted> => {
  const config = loadConfig();
  // One connection per instance: Supabase's pooler multiplexes them, and many instances may run at once.
  connectDb(config.databaseUrl, { max: 1 });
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
    fraud: deps.fraud,
    onRegistered: (tokenId) => {
      certificates.issue(tokenId).catch((error) => logger.error({ err: error, tokenId }, 'Certificate issue failed'));
    },
  });
  return { app: createApp(deps, indexer.status), indexer };
};

/** Bring the database up to the chain's head, at most every few seconds, never longer than the budget. */
const syncIfStale = async ({ indexer }: Booted) => {
  const now = Date.now();
  if (now - lastSyncStarted < SYNC_EVERY_MS) return;
  lastSyncStarted = now;
  const sync = indexer.syncOnce().catch((error) => logger.warn({ err: error }, 'On-demand chain sync failed'));
  await Promise.race([sync, new Promise((resolve) => setTimeout(resolve, SYNC_BUDGET_MS))]);
  if (now - lastReminders > REMIND_EVERY_MS) {
    lastReminders = now;
    void runTaxReminders().catch((error) => logger.warn({ err: error }, 'Tax reminders failed'));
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
