import postgres, { type Helper, type Sql } from 'postgres';

/**
 * One shared connection pool, created at startup (or by the test setup) and used everywhere as
 * `sql`. Column names are camelCase in code and snake_case in the database; `undefined` is stored
 * as NULL so "clear this field" is simply `{ field: undefined }`.
 */
let current: Sql | undefined;
let lastUrl = '';
let lastOptions: ConnectOptions = {};

export interface ConnectOptions {
  /** Connections in the pool. */
  max?: number;
  /**
   * Extra queries sent on a connection before the previous answer arrives. 0 for poolers that cannot pipeline
   * (Supabase): with 1, postgres.js still sends a second query right behind the first, and the pooler hangs.
   */
  maxPipeline?: number;
}

export const connectDb = (url: string, options: ConnectOptions = {}): Sql => {
  lastUrl = url;
  lastOptions = options;
  current = postgres(url, {
    max: options.max ?? 10,
    connect_timeout: 10,
    // DB_DEBUG=1 logs every statement as it is sent (diagnosing pooler problems; never leave on).
    ...(process.env.DB_DEBUG === '1'
      ? { debug: (connection: number, query: string) => console.log(JSON.stringify({ sql: query.replace(/\s+/g, ' ').slice(0, 110), connection, at: Date.now() })) }
      : {}),
    ...(options.maxPipeline !== undefined ? { max_pipeline: options.maxPipeline } : {}),
    transform: { ...postgres.camel, undefined: null },
    // Supabase's connection pooler runs in transaction mode, which does not support named prepared statements.
    prepare: false,
    // Quiet the "relation already exists, skipping" notices that migrations can produce.
    onnotice: () => {},
  });
  return current;
};

export const disconnectDb = async () => {
  const pool = current;
  current = undefined;
  await pool?.end({ timeout: 5 });
};

export const isDbConnected = () => current !== undefined;

/**
 * Drop the pool and open a fresh one. Serverless hosts freeze a function between requests, which
 * leaves its connection dead on the database side; the next query would hang until the platform
 * timeout. The serverless entry calls this when the function has been idle for a few seconds.
 */
export const resetDb = async () => {
  if (!current) return;
  const old = current;
  connectDb(lastUrl, lastOptions);
  // Let anything still running on the old pool finish (callers only reset when nothing should be).
  void old.end({ timeout: 5 }).catch(() => undefined);
};

const pool = (): Sql => {
  if (!current) throw new Error('The database is not connected. Call connectDb() first.');
  return current;
};

/** The shared pool. A proxy, so modules can import it before the connection exists. */
export const sql: Sql = new Proxy(function () {} as unknown as Sql, {
  apply: (_target, _this, args) => (pool() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_target, prop) => {
    const value = Reflect.get(pool(), prop);
    return typeof value === 'function' ? value.bind(pool()) : value;
  },
});

/** Postgres error codes the API turns into friendly responses. */
export const PG = { uniqueViolation: '23505', invalidText: '22P02', invalidInput: '22003' } as const;

export const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === PG.uniqueViolation;
export const isBadIdentifier = (error: unknown) => (error as { code?: string } | null)?.code === PG.invalidText;

/** `%` and `_` typed by a user must match literally inside LIKE patterns. */
export const likePattern = (text: string, mode: 'contains' | 'prefix' = 'contains') => {
  const escaped = text.replace(/[\\%_]/g, '\\$&');
  return mode === 'prefix' ? `${escaped}%` : `%${escaped}%`;
};

/**
 * Column/value list for INSERT and UPDATE from an object, when the keys are only known at runtime.
 * Pass keys to pick some of them; keys whose value is `undefined` are stored as NULL.
 */
export const fields = (values: object, ...keys: string[]): Helper<any, any[]> =>
  (sql as unknown as (o: object, ...k: string[]) => Helper<any, any[]>)(values, ...(keys.length ? keys : Object.keys(values)));
