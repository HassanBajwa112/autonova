import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { getAddress, isAddress, isHex, type Address, type Hex } from 'viem';

const boolean = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value.trim() : undefined));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** PostgreSQL connection string: local Postgres in development, Supabase in production. */
  DATABASE_URL: z.string().min(1).default('postgres://127.0.0.1:5432/autonova_dev'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32'),
  SESSION_HOURS: z.coerce.number().positive().default(8),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  RPC_URL: z.string().url().default('http://127.0.0.1:8545'),
  DEPLOYMENT_FILE: z.string().default('../shared/deployments/local.json'),
  /** Hosted deployments (Vercel) give the contract through env vars instead of a file. */
  REGISTRY_ADDRESS: z.string().refine((v) => v === '' || isAddress(v), 'must be a 0x address').optional(),
  CHAIN_ID: z.coerce.number().int().positive().optional(),
  DEPLOY_BLOCK: z.coerce.number().int().min(0).default(0),
  /** How many reverse proxies sit in front of the API ("1" on Vercel). "loopback" for local development. */
  TRUST_PROXY: z.string().default('loopback'),
  REGISTRAR_PRIVATE_KEY: optionalSecret.refine((v) => v === undefined || isHex(v), 'must be a 0x-prefixed hex key'),
  INDEXER_ENABLED: boolean.default(true),
  INDEXER_POLL_MS: z.coerce.number().int().min(250).default(2000),
  PINATA_JWT: optionalSecret,
  PINATA_GATEWAY: z.string().url().default('https://gateway.pinata.cloud'),
  ANTHROPIC_API_KEY: optionalSecret,
  CLAUDE_MODEL: z.string().default('claude-opus-5-5'),
  FRAUD_SERVICE_URL: z.string().url().optional().or(z.literal('')).transform((v) => (v ? v.replace(/\/$/, '') : undefined)),
  PLATE_SERIES_PREFIX: z.string().regex(/^[A-Z]{0,1}$/).default(''),
});

export interface Deployment {
  chainId: number;
  registryAddress: Address;
  deployBlock: bigint;
}

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  jwtSecret: Uint8Array;
  sessionHours: number;
  webOrigin: string;
  publicApiUrl: string;
  rpcUrl: string;
  deployment: Deployment | undefined;
  trustProxy: string | number;
  registrarPrivateKey: Hex | undefined;
  indexer: { enabled: boolean; pollMs: number };
  pinata: { jwt: string | undefined; gateway: string };
  anthropic: { apiKey: string | undefined; model: string };
  platePrefix: string;
  fraudServiceUrl: string | undefined;
}

const readDeployment = (file: string): Deployment | undefined => {
  try {
    const raw = JSON.parse(readFileSync(resolve(process.cwd(), file), 'utf8'));
    const registry = raw.contracts.TaxTronRegistry;
    return {
      chainId: Number(raw.chainId),
      registryAddress: getAddress(registry.address),
      deployBlock: BigInt(registry.deployBlock ?? 0),
    };
  } catch {
    return undefined;
  }
};

/** Parse and validate the environment. Throws with every problem listed, so startup fails fast. */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid API configuration (see api/.env.example):\n${problems.join('\n')}`);
  }
  const e = parsed.data;
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    jwtSecret: new TextEncoder().encode(e.JWT_SECRET),
    sessionHours: e.SESSION_HOURS,
    webOrigin: e.WEB_ORIGIN,
    publicApiUrl: e.PUBLIC_API_URL.replace(/\/$/, ''),
    rpcUrl: e.RPC_URL,
    deployment:
      e.REGISTRY_ADDRESS && e.CHAIN_ID
        ? { chainId: e.CHAIN_ID, registryAddress: getAddress(e.REGISTRY_ADDRESS), deployBlock: BigInt(e.DEPLOY_BLOCK) }
        : readDeployment(e.DEPLOYMENT_FILE),
    trustProxy: /^\d+$/.test(e.TRUST_PROXY) ? Number(e.TRUST_PROXY) : e.TRUST_PROXY,
    registrarPrivateKey: e.REGISTRAR_PRIVATE_KEY as Hex | undefined,
    indexer: { enabled: e.INDEXER_ENABLED, pollMs: e.INDEXER_POLL_MS },
    pinata: { jwt: e.PINATA_JWT, gateway: e.PINATA_GATEWAY.replace(/\/$/, '') },
    anthropic: { apiKey: e.ANTHROPIC_API_KEY, model: e.CLAUDE_MODEL },
    platePrefix: e.PLATE_SERIES_PREFIX,
    fraudServiceUrl: e.FRAUD_SERVICE_URL,
  };
};
