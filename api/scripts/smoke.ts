/**
 * End-to-end check against a running API and local chain: the whole citizen journey, with real
 * signatures and real transactions. Run it before a demo:
 *   npm run chain   (terminal 1)     npm run deploy:local && npm run api:seed
 *   npm run api:dev (terminal 2)     npm run smoke -w api
 *
 * Uses public development accounts 5 and 6 as citizens, account 0 as the admin/inspector.
 */
import { createPublicClient, createWalletClient, defineChain, http, parseEventLogs, type Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { taxTronRegistryAbi } from '@taxtron/shared';

const API = process.env.API_URL ?? 'http://localhost:4000';
const RPC = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const KEYS = {
  admin: '0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d',
  seller: '0x395df67f0c2d2d9fe1ad08d1bc8b6627011959b79c53d7dd6a3536a33ab8a4fd', // account 5
  buyer: '0xe485d098507f54e7733a205420dfddbe58db035fa577fc294ebd14db90767a52', // account 6
} as const;

const chain = defineChain({ id: 31337, name: 'TaxTron Local', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const publicClient = createPublicClient({ chain, transport: http(RPC) });
const walletFor = (key: Hex) => createWalletClient({ chain, transport: http(RPC), account: privateKeyToAccount(key) });

let step = 0;
const ok = (message: string) => console.log(`  ${String(++step).padStart(2)}. ✓ ${message}`);
const fail = (message: string): never => {
  console.error(`  ✗ ${message}`);
  process.exit(1);
};

/** A tiny cookie-keeping API client. */
const client = () => {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0]!;
    const text = await res.text();
    const json = text ? JSON.parse(text) : undefined;
    if (!res.ok) fail(`${method} ${path} -> ${res.status} ${json?.error?.message ?? text}`);
    return json;
  };
  return { get: (p: string) => call('GET', p), post: (p: string, b?: unknown) => call('POST', p, b ?? {}) };
};

const signIn = async (account: PrivateKeyAccount, profile: { fullName: string; cnic: string; email: string }) => {
  const api = client();
  const { message } = await api.get(`/api/auth/nonce?address=${account.address}`);
  const login = await api.post('/api/auth/wallet', { address: account.address, signature: await account.signMessage({ message }) });
  if (!login.registered) {
    await api.post('/api/auth/register', { walletProof: login.walletProof, fatherName: 'Demo Father', phone: '+92-300-1234567', password: 'Passw0rd-smoke', ...profile });
  }
  return api;
};

const waitFor = async <T>(what: string, check: () => Promise<T | undefined | false>, timeoutMs = 15_000): Promise<T> => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 500));
  }
  return fail(`timed out waiting for ${what}`);
};

const send = async (key: Hex, functionName: string, args: readonly unknown[], value?: bigint) => {
  const { request } = await publicClient.simulateContract({
    address: registry, abi: taxTronRegistryAbi, functionName, args, value, account: privateKeyToAccount(key),
  } as never);
  const hash = await walletFor(key).writeContract(request as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') fail(`${functionName} reverted`);
  return receipt;
};

let registry: Hex;

const main = async () => {
  console.log(`TaxTron smoke test against ${API}\n`);
  const health = await client().get('/api/health');
  if (!health.ok) fail(`API not healthy: ${JSON.stringify(health)}`);
  const pricing = await client().get('/api/public/pricing');
  registry = pricing.registryAddress;
  ok(`API healthy; contract ${registry}; registration fee PKR ${pricing.fees.registrationFeePkr}`);

  const run = Date.now().toString().slice(-6);
  const seller = privateKeyToAccount(KEYS.seller);
  const buyer = privateKeyToAccount(KEYS.buyer);
  const sellerApi = await signIn(seller, { fullName: 'Bilal Ahmed', cnic: '35202-5555555-5', email: 'bilal@example.com' });
  const buyerApi = await signIn(buyer, { fullName: 'Hina Siddiqui', cnic: '35202-6666666-6', email: 'hina@example.com' });
  ok('seller and buyer signed in with wallet signatures');

  const calendar = await sellerApi.get('/api/appointments/calendar');
  let date = calendar.from as string;
  while (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) date = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
  const slots = await sellerApi.get(`/api/appointments/slots?date=${date}`);
  const slot = slots.slots.find((s: { available: boolean }) => s.available);
  if (!slot) fail(`no free slot on ${date}`);
  const { application } = await sellerApi.post('/api/applications', {
    source: 'manual', chassisNumber: `SMOKE${run}CH`, engineNumber: `SMOKE${run}EN`, make: 'Toyota', model: 'Corolla',
    modelYear: 2021, engineCC: 1600, fuelType: 'Petrol', color: 'Grey', vehicleClass: 'Car',
    appointment: { date, time: slot.time },
  });
  ok(`application ${application.applicationId} submitted, inspection booked ${date} ${slot.time}`);

  const staff = client();
  await staff.post('/api/auth/login', { email: 'admin@taxtron.local', password: process.env.SEED_STAFF_PASSWORD });
  const prepared = await staff.post(`/api/applications/${application.applicationId}/prepare-approval`, { notes: 'Smoke test inspection passed.' });
  const { inspectionId, applicant, spec } = prepared.transaction.args;
  ok(`inspector reserved plate ${spec.plate}`);

  await send(KEYS.admin, 'approveInspection', [inspectionId, applicant, spec]);
  await waitFor('approval to be indexed', async () => {
    const { application: a } = await sellerApi.get(`/api/applications/${application.applicationId}`);
    return a.status === 'approved' && a;
  });
  ok('inspector signed approveInspection on-chain; indexer marked the application approved');

  const fee = BigInt(pricing.fees.registrationFeeWei);
  const receipt = await send(KEYS.seller, 'payRegistrationFee', [inspectionId], fee);
  const [registered] = parseEventLogs({ abi: taxTronRegistryAbi, logs: receipt.logs, eventName: 'VehicleRegistered' });
  const tokenId = Number(registered!.args.tokenId);
  const app = await waitFor('registration to be indexed', async () => {
    const { application: a } = await sellerApi.get(`/api/applications/${application.applicationId}`);
    return a.status === 'registered' && a;
  });
  ok(`seller paid the fee; certificate #${tokenId} minted; application ${app.status}`);

  const vehicle = await waitFor('certificate metadata', async () => {
    const { vehicle: v } = await sellerApi.get(`/api/vehicles/${tokenId}`);
    return v.metadataUri && v;
  });
  const metadata = await client().get(`/api/certificates/${tokenId}/metadata.json`);
  ok(`certificate metadata set on-chain by the registrar: ${vehicle.metadataUri.replace(API, '')} ("${metadata.name}")`);

  const tax = await sellerApi.get(`/api/vehicles/${tokenId}/tax`);
  const due = tax.outstanding[0];
  await send(KEYS.seller, 'payTax', [BigInt(tokenId), due.year], BigInt(due.amountWei));
  await waitFor('tax payment to be indexed', async () => {
    const { vehicle: v } = await sellerApi.get(`/api/vehicles/${tokenId}`);
    return v.taxPayments.some((p: { year: number }) => p.year === due.year);
  });
  ok(`seller paid ${due.year} tax of PKR ${due.amountPkr}; indexer recorded it`);

  const { recipient } = await sellerApi.get('/api/transfers/recipient?cnic=35202-6666666-6');
  await send(KEYS.seller, 'requestTransfer', [BigInt(tokenId), recipient.walletAddress]);
  ok(`seller found buyer by CNIC (${recipient.name}, ${recipient.cnic}) and requested the transfer`);

  const queue = await waitFor('transfer request in the admin queue', async () => {
    const { transfers } = await staff.get('/api/transfers?state=requested');
    return transfers.find((t: { tokenId: number }) => t.tokenId === tokenId);
  });
  await send(KEYS.admin, 'approveTransfer', [BigInt(tokenId)]);
  ok(`admin saw the request (${queue.fromName} → ${queue.toName}) and approved it on-chain`);

  await send(KEYS.buyer, 'completeTransfer', [BigInt(tokenId)], BigInt(pricing.fees.transferFeeWei));
  await waitFor('ownership change to be indexed', async () => {
    const { vehicles } = await buyerApi.get('/api/vehicles/mine');
    return vehicles.some((v: { tokenId: number }) => v.tokenId === tokenId);
  });
  ok('buyer paid the transfer fee; the vehicle now shows under the buyer');

  // SRS: admin monitoring, tax records and compliance report.
  const txs = await staff.get(`/api/admin/transactions?q=${spec.plate}`);
  if (txs.total < 4) fail(`expected the blockchain monitor to list this vehicle's transactions, got ${txs.total}`);
  const report = await staff.get('/api/admin/reports/tax-compliance');
  if (report.totals.paid < 1) fail('the compliance report should show a paid vehicle');
  const history = await sellerApi.get('/api/history/mine?type=tax');
  ok(`admin monitor shows ${txs.total} transactions for ${spec.plate}; compliance ${report.totals.compliancePercent}%; seller tax history has ${history.total} entry`);

  const verify = await client().get(`/api/public/verify/${spec.plate}`);
  if (!verify.vehicle.taxPaidThisYear) fail('public verification should show tax paid');
  ok(`public verification of ${spec.plate}: ${verify.vehicle.make} ${verify.vehicle.model}, owner ${verify.vehicle.owner}, tax paid`);

  console.log('\nAll checks passed.');
};

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
