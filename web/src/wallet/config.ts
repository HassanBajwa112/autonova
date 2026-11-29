import { createConfig, http, injected } from 'wagmi';
import { defineChain } from 'viem';

const chainId = Number(import.meta.env.VITE_CHAIN_ID ?? 31337);
const rpcUrl = import.meta.env.VITE_RPC_URL ?? 'http://127.0.0.1:8545';

/** The local development chain the contracts are deployed to. */
export const taxtronChain = defineChain({
  id: chainId,
  name: 'AutoNova Local',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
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
