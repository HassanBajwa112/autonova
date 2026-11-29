import express, { type ErrorRequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { isBadIdentifier, isUniqueViolation } from './db/client.ts';
import type { AppDeps } from './deps.ts';
import { logger } from './logger.ts';
import { HttpError, notFound } from './lib/errors.ts';
import { apiLimiter } from './lib/rateLimit.ts';
import type { IndexerStatus } from './chain/indexer.ts';
import { authRouter } from './modules/auth/routes.ts';
import { catalogRouter } from './modules/catalog/routes.ts';
import { appointmentsRouter } from './modules/appointments/routes.ts';
import { applicationsRouter } from './modules/applications/routes.ts';
import { vehiclesRouter } from './modules/vehicles/routes.ts';
import { transfersRouter } from './modules/transfers/routes.ts';
import { transferRequestsRouter } from './modules/transferRequests/routes.ts';
import { adminRouter } from './modules/admin/routes.ts';
import { healthRouter, publicRouter } from './modules/public/routes.ts';
import { certificatesRouter } from './modules/certificates/routes.ts';
import { chatRouter } from './modules/chat/routes.ts';
import { notificationsRouter } from './modules/notifications/routes.ts';
import { historyRouter } from './modules/history/routes.ts';

export const createApp = (deps: AppDeps, indexerStatus: () => IndexerStatus) => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deps.config.trustProxy);

  app.use(helmet());

  // SRS performance: a request should complete within 5-10 seconds. Every response carries its
  // duration (Server-Timing), and anything over 5 seconds is logged as a warning.
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    const original = res.writeHead.bind(res);
    res.writeHead = ((...args: Parameters<typeof res.writeHead>) => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (!res.headersSent) res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
      if (ms > 5000) logger.warn({ method: req.method, url: req.url, ms: Math.round(ms) }, 'Slow request (over the 5 second target)');
      return original(...args);
    }) as typeof res.writeHead;
    next();
  });
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      // Log method, path and status only: never bodies, which carry personal data.
      serializers: {
        req: (req) => ({ method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // Browsers call through the web app's dev proxy (same origin). Anything cross-origin is only
  // allowed from the configured web origin, with credentials.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origin === deps.config.webOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        return res.status(204).end();
      }
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', apiLimiter);
  app.use(deps.sessions.loadUser);

  app.use('/api', healthRouter(deps, indexerStatus));
  app.use('/api/public', publicRouter(deps));
  app.use('/api/auth', authRouter(deps));
  app.use('/api/catalog', catalogRouter(deps));
  app.use('/api/appointments', appointmentsRouter(deps));
  app.use('/api/applications', applicationsRouter(deps));
  app.use('/api/vehicles', vehiclesRouter(deps));
  app.use('/api/transfers', transfersRouter(deps));
  app.use('/api/transfer-requests', transferRequestsRouter(deps));
  app.use('/api/admin', adminRouter(deps, indexerStatus));
  app.use('/api/certificates', certificatesRouter(deps));
  app.use('/api/chat', chatRouter(deps));
  app.use('/api/notifications', notificationsRouter(deps));
  app.use('/api/history', historyRouter(deps));

  app.use((_req, _res, next) => next(notFound('Endpoint')));

  const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
      return;
    }
    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({ error: { code: 'bad_json', message: 'The request body is not valid JSON.' } });
      return;
    }
    if (isBadIdentifier(error)) {
      res.status(400).json({ error: { code: 'bad_request', message: 'Invalid identifier.' } });
      return;
    }
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: { code: 'conflict', message: 'That record already exists.' } });
      return;
    }
    req.log?.error({ err: error }, 'Unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  };
  app.use(errorHandler);

  return app;
};
