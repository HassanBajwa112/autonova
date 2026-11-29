import { connectDb, disconnectDb } from './db/client.ts';
import { loadConfig } from './config.ts';
import { logger } from './logger.ts';
import { createApp } from './app.ts';
import { createChainService } from './chain/service.ts';
import { createIndexer } from './chain/indexer.ts';
import { createSessionTools } from './auth/session.ts';
import { createCertificateService } from './modules/certificates/service.ts';
import { createChatService } from './modules/chat/service.ts';
import { createFraudService } from './fraud/service.ts';
import { runTaxReminders } from './modules/notifications/deadlines.ts';

const main = async () => {
  const config = loadConfig();
  connectDb(config.databaseUrl);
  logger.info('Connected to PostgreSQL');

  const chain = createChainService(config);
  if (!chain.isConfigured()) {
    logger.warn(`No contract deployment found (${process.env.DEPLOYMENT_FILE ?? '../shared/deployments/local.json'}). Run \`npm run deploy:local\`.`);
  }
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
    enabled: config.indexer.enabled,
    pollMs: config.indexer.pollMs,
    fraud: deps.fraud,
    onRegistered: (tokenId) => {
      certificates.issue(tokenId).catch((error) => logger.error({ err: error, tokenId }, 'Certificate issue failed'));
    },
  });

  const app = createApp(deps, indexer.status);
  const server = app.listen(config.port, () => {
    logger.info(
      { port: config.port, certificates: certificates.storage, assistant: deps.chat.enabled },
      `AutoNova API listening on http://localhost:${config.port}`,
    );
  });
  indexer.start();

  // SRS: notifications for tax deadlines. Runs at startup and every 6 hours.
  const remind = () => runTaxReminders().then((n) => n && logger.info({ created: n }, 'Tax reminders sent')).catch((error) => logger.error({ err: error }, 'Tax reminder run failed'));
  void remind();
  const reminderTimer = setInterval(remind, 6 * 3600 * 1000);
  reminderTimer.unref();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    indexer.stop();
    clearInterval(reminderTimer);
    server.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
};

// SRS reliability: a stray error in one request or background task must not take the service down.
process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'Unhandled promise rejection'));
process.on('uncaughtException', (error) => logger.error({ err: error }, 'Uncaught exception'));

main().catch((error) => {
  logger.fatal(error instanceof Error ? error.message : error);
  process.exit(1);
});
