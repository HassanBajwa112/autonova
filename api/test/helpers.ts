import request from 'supertest';
import type { Express } from 'express';
import { privateKeyToAccount, generatePrivateKey, type PrivateKeyAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import { loadConfig } from '../src/config.ts';
import { createApp } from '../src/app.ts';
import { createSessionTools } from '../src/auth/session.ts';
import type { AppDeps } from '../src/deps.ts';
import { rulesScore } from '../src/fraud/service.ts';
import type { ChainService, OnChainVehicle, TaxLine } from '../src/chain/service.ts';
import type { IndexerStatus } from '../src/chain/indexer.ts';
import { createUser } from '../src/repos/users.ts';
import { createCatalogVehicle } from '../src/repos/catalog.ts';
import { hashPassword } from '../src/lib/password.ts';
import { bookableRange, OPEN_WEEKDAYS } from '../src/modules/appointments/slots.ts';

export const REGISTRY = '0x00000000000000000000000000000000000000aa' as Address;

/** An in-memory stand-in for the contract. Tests mutate its fields to set up scenarios. */
export class FakeChain implements ChainService {
  readonly chainId = 31337;
  readonly registryAddress = REGISTRY;
  readonly deployBlock = 0n;
  readonly publicClient = undefined;
  takenPlates = new Set<string>();
  takenChassis = new Set<string>();
  vehicles = new Map<number, OnChainVehicle>();
  outstanding = new Map<number, TaxLine[]>();
  tokenUris = new Map<number, string>();
  year = 2026;

  isConfigured = () => true;
  canWriteMetadata = () => true;
  currentYear = async () => this.year;
  fees = async () => ({
    weiPerPkr: '1000000000000',
    registrationFeePkr: 5000,
    registrationFeeWei: '5000000000000000',
    transferFeePkr: 5000,
    transferFeeWei: '5000000000000000',
  });
  taxSchedule = async () => ({
    classes: {
      Motorcycle: [{ maxEngineCC: null, amountPkr: 800 }],
      Car: [{ maxEngineCC: 1000, amountPkr: 3000 }, { maxEngineCC: null, amountPkr: 6000 }],
      SUV: [{ maxEngineCC: null, amountPkr: 8000 }],
      Commercial: [{ maxEngineCC: null, amountPkr: 12000 }],
    },
    ageDiscounts: [{ olderThanYears: 5, discountPercent: 20 }],
  });
  isPlateAvailable = async (plate: string) => !this.takenPlates.has(plate);
  isChassisAvailable = async (hash: Hex) => !this.takenChassis.has(hash);
  outstandingTax = async (tokenId: number) => this.outstanding.get(tokenId) ?? [];
  readVehicle = async (tokenId: number) => {
    const v = this.vehicles.get(tokenId);
    if (!v) throw new Error(`fake chain: no vehicle ${tokenId}`);
    return v;
  };
  tokenURI = async (tokenId: number) => this.tokenUris.get(tokenId) ?? '';
  setTokenURI = async (tokenId: number, uri: string) => {
    this.tokenUris.set(tokenId, uri);
    return '0xfeed' as Hex;
  };
}

const indexerStatus = (): IndexerStatus => ({
  enabled: false,
  running: false,
  lastBlock: null,
  headBlock: null,
  lagBlocks: null,
  lastError: null,
  lastSyncAt: null,
});

export const makeApp = () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-test-secret-test-secret-0123456789',
    WEB_ORIGIN: 'http://localhost:5173',
    DEPLOYMENT_FILE: '/nonexistent.json',
  });
  const chain = new FakeChain();
  const issued: number[] = [];
  const deps: AppDeps = {
    config,
    chain,
    sessions: createSessionTools(config),
    certificates: {
      storage: 'api',
      svg: async () => '<svg/>',
      metadata: async (tokenId) => ({ name: `Certificate ${tokenId}` }),
      issue: async (tokenId) => {
        issued.push(tokenId);
        return `http://localhost:4000/api/certificates/${tokenId}/metadata.json`;
      },
    },
    chat: { enabled: false, reply: async () => 'stub reply' },
    fraud: { engineAvailable: () => false, score: async (kind, features) => rulesScore(kind, features) },
  };
  return { app: createApp(deps, indexerStatus), chain, deps, issued };
};

export const newWallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());

let cnicCounter = 1000000;
export const uniqueCnic = () => `35202-${String(++cnicCounter).padStart(7, '0')}-1`;

/** Run the real wallet sign-in: nonce -> sign -> verify (-> register when new). */
export const CITIZEN_PASSWORD = 'Passw0rd-test';

export const signInCitizen = async (app: Express, account = newWallet(), profile: Partial<Record<string, string>> = {}) => {
  const agent = request.agent(app);
  const { body: nonce } = await agent.get('/api/auth/nonce').query({ address: account.address }).expect(200);
  const signature = await account.signMessage({ message: nonce.message });
  const { body: login } = await agent.post('/api/auth/wallet').send({ address: account.address, signature }).expect(200);
  if (!login.registered) {
    await agent
      .post('/api/auth/register')
      .send({
        walletProof: login.walletProof,
        fullName: profile.fullName ?? 'Ali Raza Khan',
        fatherName: profile.fatherName ?? 'Raza Khan',
        cnic: profile.cnic ?? uniqueCnic(),
        email: profile.email ?? `${account.address.slice(2, 10).toLowerCase()}@example.com`,
        phone: profile.phone ?? '+92-300-1234567',
        password: profile.password ?? CITIZEN_PASSWORD,
      })
      .expect(201);
  }
  return { agent, account };
};

export const STAFF_PASSWORD = 'correct horse battery staple';

export const signInStaff = async (app: Express, role: 'admin' | 'inspector') => {
  const account = newWallet();
  const email = `${role}-${account.address.slice(2, 8).toLowerCase()}@taxtron.local`;
  await createUser({
    fullName: `Test ${role}`,
    email,
    cnic: uniqueCnic(),
    walletAddress: account.address.toLowerCase(),
    role,
    passwordHash: await hashPassword(STAFF_PASSWORD),
  });
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: STAFF_PASSWORD }).expect(200);
  return { agent, account, email };
};

/** The first bookable inspection date (tomorrow or later, not a Sunday). */
export const bookableDate = (offset = 0): string => {
  const { from } = bookableRange();
  const d = new Date(`${from}T00:00:00Z`);
  let found = -1;
  while (true) {
    if (OPEN_WEEKDAYS.includes(d.getUTCDay())) {
      found += 1;
      if (found === offset) return d.toISOString().slice(0, 10);
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
};

export const CIVIC = {
  chassisNumber: 'JHMFA1F80AS123456',
  engineNumber: 'R18A1-123456',
  make: 'Honda',
  model: 'Civic',
  variant: '1.8L EX',
  modelYear: 2023,
  engineCC: 1799,
  fuelType: 'Petrol' as const,
  color: 'White',
  bodyType: 'Sedan',
  vehicleClass: 'Car' as const,
};

export const seedCatalog = () => createCatalogVehicle(CIVIC);

export const applicationBody = (overrides: Record<string, unknown> = {}) => ({
  source: 'catalog',
  chassisNumber: CIVIC.chassisNumber,
  engineNumber: CIVIC.engineNumber,
  make: CIVIC.make,
  model: CIVIC.model,
  modelYear: CIVIC.modelYear,
  engineCC: CIVIC.engineCC,
  fuelType: CIVIC.fuelType,
  color: CIVIC.color,
  vehicleClass: CIVIC.vehicleClass,
  appointment: { date: bookableDate(), time: '09:00' },
  ...overrides,
});
