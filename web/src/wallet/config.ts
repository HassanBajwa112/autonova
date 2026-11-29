import { createConfig, http, injected } from 'wagmi';
import { defineChain } from 'viem';

const chainId = Number(import.meta.env.VITE_CHAIN_ID ?? 31337);
const rpcUrl = import.meta.env.VITE_RPC_URL ?? 'http://127.0.0.1:8545';

const NAMES: Record<number, string> = { 31337: 'AutoNova Local', 11155111: 'Sepolia' };

/** The chain the contract is deployed to: the local development chain, or Sepolia for the hosted app. */
export const taxtronChain = defineChain({
  id: chainId,
  name: NAMES[chainId] ?? `Chain ${chainId}`,
  nativeCurrency: { name: chainId === 11155111 ? 'Sepolia Ether' : 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
  ...(chainId === 11155111 ? { blockExplorers: { default: { name: 'Etherscan', url: 'https://sepolia.etherscan.io' } } } : {}),
});

export const wagmiConfig = createConfig({
  chains: [taxtronChain],
  // EIP-6963 discovery finds MetaMask (and other wallets) whenever they announce themselves,
  // instead of checking `window.ethereum` once at page load.
  multiInjectedProviderDiscovery: true,
  connectors: [injected()],
  transports: { [taxtronChain.id]: http(rpcUrl) },
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
