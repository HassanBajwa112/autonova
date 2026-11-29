import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { badRequest } from './errors.ts';

interface Schemas<B extends z.ZodType, Q extends z.ZodType, P extends z.ZodType> {
  body?: B;
  query?: Q;
  params?: P;
}

export interface Validated<B = unknown, Q = unknown, P = unknown> {
  body: B;
  query: Q;
  params: P;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Parsed, validated input. Read this instead of req.body / req.query / req.params. */
    valid: Validated<any, any, any>;
  }
}

/**
 * Validate body, query and params with Zod. Unknown body keys are stripped, so a client can never
 * smuggle extra fields (like `status` or `role`) into a database update.
 */
export const validate =
  <B extends z.ZodType = z.ZodUnknown, Q extends z.ZodType = z.ZodUnknown, P extends z.ZodType = z.ZodUnknown>(
    schemas: Schemas<B, Q, P>,
  ): RequestHandler =>
  (req, _res, next) => {
    const valid: Validated = { body: undefined, query: undefined, params: undefined };
    for (const key of ['body', 'query', 'params'] as const) {
      const schema = schemas[key];
      if (!schema) continue;
      const result = schema.safeParse(req[key]);
      if (!result.success) {
        const fields = result.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }));
        return next(badRequest('Some fields are missing or invalid.', fields));
      }
      valid[key] = result.data;
    }
    req.valid = valid;
    next();
  };
