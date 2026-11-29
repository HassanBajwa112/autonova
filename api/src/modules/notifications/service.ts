import type { NotificationKind } from '@taxtron/shared';
import { createNotification, type NotificationDraft } from '../../repos/notifications.ts';
import { activeAdminIds, usersByWallets } from '../../repos/users.ts';

type Draft = NotificationDraft;

/** Create a notification for one user. Safe to call twice with the same dedupeKey. */
export const notifyUser = (userId: string, draft: Draft): Promise<boolean> => createNotification(userId, draft);

/** Notify whoever owns each wallet. Wallets without an account are skipped. Returns how many were created. */
export const notifyWallets = async (wallets: (string | undefined)[], draft: Omit<Draft, 'dedupeKey'> & { dedupeKey?: string }) => {
  const unique = [...new Set(wallets.filter((w): w is string => Boolean(w)).map((w) => w.toLowerCase()))];
  if (!unique.length) return 0;
  const users = await usersByWallets(unique);
  const results = await Promise.all(
    users.map((u) => notifyUser(u.id, { ...draft, dedupeKey: draft.dedupeKey ? `${draft.dedupeKey}:${u.walletAddress}` : undefined })),
  );
  return results.filter(Boolean).length;
};

export const notifyAdmins = async (draft: Draft) => {
  const admins = await activeAdminIds();
  await Promise.all(admins.map((id) => notifyUser(id, draft)));
};
