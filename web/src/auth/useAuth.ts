import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDisconnect, useSignMessage } from 'wagmi';
import { api } from '../api/client.ts';
import { keys, useMe } from '../api/queries.ts';
import type { User } from '../api/types.ts';
import { useWallet } from '../wallet/hooks.ts';

export interface RegistrationProfile {
  fullName: string;
  fatherName: string;
  cnic: string;
  email: string;
  phone: string;
  password: string;
}

export const useAuth = () => {
  const queryClient = useQueryClient();
  const me = useMe();
  const wallet = useWallet();
  const { mutateAsync: signMessageAsync } = useSignMessage();
  const { mutateAsync: disconnectAsync } = useDisconnect();

  const setUser = useCallback((user: User | null) => queryClient.setQueryData(keys.me, user), [queryClient]);

  /**
   * Wallet sign-in: connect, sign a one-time message (free, no transaction), verify it.
   * Returns `{ registered: false, walletProof }` for a wallet with no account yet.
   */
  const signInWithWallet = useCallback(async () => {
    const address = wallet.address ?? (await wallet.connect());
    const { message } = await api.get<{ message: string }>(`/auth/nonce?address=${address}`);
    const signature = await signMessageAsync({ message, account: address });
    const result = await api.post<{ registered: boolean; user?: User; walletProof?: string }>('/auth/wallet', { address, signature });
    if (result.registered && result.user) {
      setUser(result.user);
      await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    }
    return { ...result, address };
  }, [wallet, signMessageAsync, setUser, queryClient]);

  const register = useCallback(
    async (walletProof: string, profile: RegistrationProfile) => {
      const { user } = await api.post<{ user: User }>('/auth/register', { walletProof, ...profile });
      setUser(user);
      return user;
    },
    [setUser],
  );

  /** SRS 4.6.1: users and admins sign in with email and password. */
  const login = useCallback(
    async (email: string, password: string) => {
      const { user } = await api.post<{ user: User }>('/auth/login', { email, password });
      setUser(user);
      await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      return user;
    },
    [setUser, queryClient],
  );

  const signOut = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    await disconnectAsync().catch(() => undefined);
    queryClient.clear();
    setUser(null);
  }, [disconnectAsync, queryClient, setUser]);

  return { user: me.data ?? null, loading: me.isLoading, signInWithWallet, register, login, signOut };
};
