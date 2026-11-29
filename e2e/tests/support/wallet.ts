import type { Page } from '@playwright/test';
import { createWalletClient, defineChain, http, numberToHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

export const RPC = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const chain = defineChain({ id: 31337, name: 'AutoNova Local', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });

/** Account 0 of the public development mnemonic: the contract admin and an inspector. */
export const ADMIN_KEY: Hex = '0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d';

const rpc = async (method: string, params: unknown[] = []) => {
  const response = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await response.json()) as { result?: unknown; error?: { code: number; message: string; data?: unknown } };
};

/** A brand-new wallet with 100 test ETH. */
export const fundedWallet = async (): Promise<PrivateKeyAccount> => {
  const account = privateKeyToAccount(generatePrivateKey());
  await rpc('anvil_setBalance', [account.address, numberToHex(100n * 10n ** 18n)]);
  return account;
};

/**
 * Installs a test wallet into the page. It speaks EIP-1193 and announces itself with EIP-6963,
 * exactly like MetaMask, but every request is handled in Node by viem with a real private key:
 * messages and transactions are genuinely signed, nothing is faked or unlocked.
 */
export const installWallet = async (page: Page, initial: PrivateKeyAccount) => {
  let current = initial;

  await page.exposeFunction('__testWalletRequest', async (method: string, params: unknown[]) => {
    try {
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return { result: [current.address] };
        case 'eth_chainId':
          return { result: numberToHex(chain.id) };
        case 'wallet_switchEthereumChain':
        case 'wallet_addEthereumChain':
          return { result: null };
        case 'wallet_requestPermissions':
        case 'wallet_getPermissions':
          return { result: [{ parentCapability: 'eth_accounts' }] };
        case 'personal_sign':
          return { result: await current.signMessage({ message: { raw: params[0] as Hex } }) };
        case 'eth_sendTransaction': {
          const tx = params[0] as { to: Hex; data?: Hex; value?: Hex; gas?: Hex };
          const client = createWalletClient({ account: current, chain, transport: http(RPC) });
          const hash = await client.sendTransaction({
            to: tx.to,
            data: tx.data,
            value: tx.value ? BigInt(tx.value) : undefined,
            gas: tx.gas ? BigInt(tx.gas) : undefined,
          });
          return { result: hash };
        }
        default:
          return await rpc(method, params);
      }
    } catch (error) {
      return { error: { code: -32000, message: (error as Error).message } };
    }
  });

  await page.addInitScript(() => {
    const listeners: Record<string, ((value: unknown) => void)[]> = {};
    const provider = {
      on: (event: string, fn: (value: unknown) => void) => void (listeners[event] ??= []).push(fn),
      removeListener: (event: string, fn: (value: unknown) => void) => void (listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn)),
      emit: (event: string, value: unknown) => (listeners[event] ?? []).forEach((fn) => fn(value)),
      request: async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
        const response = await (window as unknown as { __testWalletRequest: (m: string, p: unknown[]) => Promise<{ result?: unknown; error?: { code: number; message: string; data?: unknown } }> }).__testWalletRequest(method, params);
        if (response.error) throw Object.assign(new Error(response.error.message), response.error);
        return response.result;
      },
    };
    (window as unknown as { __testWallet: typeof provider }).__testWallet = provider;
    const detail = { info: { uuid: '7e57e57e-0000-4000-8000-000000000001', name: 'Test Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E', rdns: 'dev.taxtron.testwallet' }, provider };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  });

  return {
    get account() {
      return current;
    },
    /** Switch the wallet's account, as when a user picks another account in MetaMask. */
    async use(account: PrivateKeyAccount) {
      current = account;
      await page.evaluate((address) => (window as unknown as { __testWallet?: { emit: (e: string, v: unknown) => void } }).__testWallet?.emit('accountsChanged', [address]), account.address).catch(() => undefined);
    },
  };
};

export const adminAccount = () => privateKeyToAccount(ADMIN_KEY);
