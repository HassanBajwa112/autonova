/**
 * Demo data: registers five cars for two demo customers, end to end, the same way the web app does.
 *   1. each customer signs in with their wallet and registers (first run only)
 *   2. the customer applies for the car and books an inspection slot
 *   3. the admin (inspector) approves it on-chain
 *   4. the customer pays the registration fee, which mints the certificate
 *
 * Safe to run again: it carries on from wherever each car got to. It only sends transactions from
 * the wallets whose keys you give it, so run it yourself (see scripts/demo-sepolia.sh for Sepolia).
 *
 * Environment:
 *   API_URL            default http://localhost:4000
 *   RPC_URL            default http://127.0.0.1:8545
 *   ADMIN_KEY          private key of a wallet with the inspector role
 *   STAFF_EMAIL / STAFF_PASSWORD   that admin's email login
 *   CUSTOMER_1_KEY, CUSTOMER_2_KEY, CUSTOMER_PASSWORD
 */
import { createPublicClient, createWalletClient, defineChain, formatEther, getAddress, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { taxTronRegistryAbi } from '@taxtron/shared';

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (see the header of scripts/demo-seed.ts).`);
  return value;
};

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const RPC_URL = process.env.RPC_URL ?? 'http://127.0.0.1:8545';

interface Customer {
  key: Hex;
  profile: { fullName: string; fatherName: string; cnic: string; email: string; phone: string };
  /** Catalog chassis numbers to register for this customer. */
  chassis: string[];
}

const CUSTOMERS: Customer[] = [
  {
    key: need('CUSTOMER_1_KEY') as Hex,
    profile: { fullName: 'Ayesha Khan', fatherName: 'Imran Khan', cnic: '35202-1111111-1', email: 'customer1@autonova.demo', phone: '+92-300-1111111' },
    chassis: ['1HGBH41JXMN109186', 'MAJ3A1F80AS987654', 'KMHTC6ADXNU654321'], // Corolla, Swift, Tucson
  },
  {
    key: need('CUSTOMER_2_KEY') as Hex,
    profile: { fullName: 'Bilal Ahmed', fatherName: 'Nadeem Ahmed', cnic: '35202-2222222-2', email: 'customer2@autonova.demo', phone: '+92-321-2222222' },
    chassis: ['YAMAHA123456789YZF', 'JT2BF28K123456789'], // Yamaha YZF-R15, Toyota Hilux
  },
];

// ---------------------------------------------------------------------------------- tiny API client

class Api {
  cookie = '';
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${API_URL}/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(';')[0]!;
      if (pair.startsWith('taxtron_session=')) this.cookie = pair;
    }
    const text = await response.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${data?.error?.message ?? text.slice(0, 120)}`);
    return data as T;
  }
  get = <T>(path: string) => this.request<T>('GET', path);
  post = <T>(path: string, body: unknown = {}) => this.request<T>('POST', path, body);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wallets upgraded to smart accounts (EIP-7702) may have only one transaction in flight: wait and retry. */
const withRetry = async <T>(run: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 6 || !/in-flight|nonce too low|replacement transaction underpriced/i.test(String(error))) throw error;
      await sleep(15_000);
    }
  }
};
const say = (text: string) => console.log(text);

interface Application {
  applicationId: string;
  inspectionId: string;
  status: 'submitted' | 'approved' | 'rejected' | 'registered';
  plate: string | null;
  vehicle: { chassisNumber: string; make: string; model: string };
}

/** The API indexes the chain when asked, so poll until the application reaches a status. */
const waitForStatus = async (api: Api, applicationId: string, status: Application['status'], seconds = 120): Promise<Application> => {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const { application } = await api.get<{ application: Application }>(`/applications/${applicationId}`);
    if (application.status === status) return application;
    await sleep(3000);
  }
  throw new Error(`${applicationId} did not become ${status} within ${seconds} seconds.`);
};

// ---------------------------------------------------------------------------------- main

const main = async () => {
  const pricing = await new Api().get<{ chainId: number; registryAddress: `0x${string}`; fees: { registrationFeeWei: string; registrationFeePkr: number } }>('/public/pricing');
  const chain = defineChain({ id: pricing.chainId, name: `chain-${pricing.chainId}`, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC_URL] } } });
  const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
  const registry = pricing.registryAddress;
  const fee = BigInt(pricing.fees.registrationFeeWei);
  say(`Chain ${pricing.chainId}, contract ${registry}, registration fee ${formatEther(fee)} ETH (PKR ${pricing.fees.registrationFeePkr})`);

  const walletFor = (key: Hex) => {
    const account = privateKeyToAccount(key);
    return { account, client: createWalletClient({ account, chain, transport: http(RPC_URL) }) };
  };

  // Admin: signs in with email and password (the API) and approves with their wallet (the chain).
  const admin = walletFor(need('ADMIN_KEY') as Hex);
  const staff = new Api();
  await staff.post('/auth/login', { email: need('STAFF_EMAIL'), password: need('STAFF_PASSWORD') });
  say(`Admin signed in; inspector wallet ${admin.account.address}`);

  let slotCursor = 0;

  for (const [index, customer] of CUSTOMERS.entries()) {
    const wallet = walletFor(customer.key);
    const api = new Api();
    say(`\nCustomer ${index + 1}: ${customer.profile.fullName} (${wallet.account.address})`);

    // Sign in with the wallet; register the first time.
    const nonce = await api.get<{ message: string }>(`/auth/nonce?address=${getAddress(wallet.account.address)}`);
    const signature = await wallet.account.signMessage({ message: nonce.message });
    const login = await api.post<{ registered: boolean; walletProof?: string }>('/auth/wallet', { address: getAddress(wallet.account.address), signature });
    if (!login.registered) {
      await api.post('/auth/register', { walletProof: login.walletProof, ...customer.profile, password: need('CUSTOMER_PASSWORD') });
      say('  registered a new account');
    } else {
      say('  account already exists, signed in');
    }

    const { applications } = await api.get<{ applications: Application[] }>('/applications/mine');

    for (const chassis of customer.chassis) {
      let application = applications.find((a) => a.vehicle.chassisNumber === chassis);
      const label = application ? `${application.vehicle.make} ${application.vehicle.model}` : chassis;

      if (!application) {
        const { vehicle } = await api.get<{ vehicle: Record<string, unknown> }>(`/catalog/${chassis}`);
        // One inspection slot per car, on consecutive free slots.
        const calendar = await api.get<{ from: string; to: string; openWeekdays: number[]; times: string[] }>('/appointments/calendar');
        const days: string[] = [];
        for (let d = new Date(`${calendar.from}T00:00:00Z`); days.length < 10; d.setUTCDate(d.getUTCDate() + 1)) {
          if (calendar.openWeekdays.includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10));
        }
        let appointment: { date: string; time: string } | undefined;
        for (; !appointment && slotCursor < days.length * calendar.times.length; slotCursor += 1) {
          const date = days[Math.floor(slotCursor / calendar.times.length)]!;
          const time = calendar.times[slotCursor % calendar.times.length]!;
          const { slots } = await api.get<{ slots: { time: string; available: boolean }[] }>(`/appointments/slots?date=${date}`);
          if (slots.find((s) => s.time === time)?.available) appointment = { date, time };
        }
        if (!appointment) throw new Error('No free inspection slot found.');
        const created = await api.post<{ application: Application }>('/applications', {
          source: 'catalog',
          chassisNumber: chassis,
          engineNumber: vehicle.engineNumber,
          make: vehicle.make,
          model: vehicle.model,
          variant: vehicle.variant ?? undefined,
          modelYear: vehicle.modelYear,
          engineCC: vehicle.engineCC,
          fuelType: vehicle.fuelType,
          color: vehicle.color ?? 'White',
          vehicleClass: vehicle.vehicleClass,
          appointment,
        });
        application = created.application;
        say(`  ${label}: applied (${application.applicationId}, inspection ${appointment.date} ${appointment.time})`);
      }

      if (application.status === 'rejected') {
        say(`  ${label}: was rejected earlier, skipping`);
        continue;
      }

      if (application.status === 'submitted') {
        const prepared = await staff.post<{ transaction: { args: { inspectionId: Hex; applicant: Hex; spec: Record<string, unknown> } } }>(
          `/applications/${application.applicationId}/prepare-approval`,
          {},
        );
        const { inspectionId, applicant, spec } = prepared.transaction.args;
        const hash = await withRetry(() => admin.client.writeContract({ address: registry, abi: taxTronRegistryAbi, functionName: 'approveInspection', args: [inspectionId, applicant, spec as never] }));
        await publicClient.waitForTransactionReceipt({ hash });
        application = await waitForStatus(staff, application.applicationId, 'approved');
        say(`  ${label}: approved on-chain, plate ${application.plate} (tx ${hash.slice(0, 12)}…)`);
      }

      if (application.status === 'approved') {
        const balance = await publicClient.getBalance({ address: wallet.account.address });
        if (balance < fee + fee / 10n) {
          say(`  ${label}: waiting for payment, but this wallet has only ${formatEther(balance)} ETH. Fund it, then run the script again.`);
          continue;
        }
        const inspectionIdToPay = application.inspectionId as Hex;
        const hash = await withRetry(() => wallet.client.writeContract({ address: registry, abi: taxTronRegistryAbi, functionName: 'payRegistrationFee', args: [inspectionIdToPay], value: fee }));
        await publicClient.waitForTransactionReceipt({ hash });
        application = await waitForStatus(api, application.applicationId, 'registered');
        say(`  ${label}: REGISTERED, plate ${application.plate} (tx ${hash.slice(0, 12)}…)`);
      } else if (application.status === 'registered') {
        say(`  ${label}: already registered, plate ${application.plate}`);
      }
    }
  }

  say('\nDone. Sign in as either customer and open Vehicles to see the cars.');
};

main().catch((error) => {
  console.error(`\nStopped: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
