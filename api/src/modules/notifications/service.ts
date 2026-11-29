import type { NotificationKind } from '@taxtron/shared';
import { Notification } from '../../models/Notification.ts';
import { User } from '../../models/User.ts';

interface Draft {
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;
  /** Same key for the same user = created once, even if the source event is replayed. */
  dedupeKey?: string;
}

/** Create a notification for one user. Safe to call twice with the same dedupeKey. */
export const notifyUser = async (userId: unknown, draft: Draft): Promise<boolean> => {
  try {
    await Notification.create({ user: userId as never, ...draft });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false; // already sent
    throw error;
  }
};

/** Notify whoever owns each wallet. Wallets without an account are skipped. Returns how many were created. */
export const notifyWallets = async (wallets: (string | undefined)[], draft: Omit<Draft, 'dedupeKey'> & { dedupeKey?: string }) => {
  const unique = [...new Set(wallets.filter((w): w is string => Boolean(w)).map((w) => w.toLowerCase()))];
  if (!unique.length) return 0;
  const users = await User.find({ walletAddress: { $in: unique } }).select('_id walletAddress').lean();
  const results = await Promise.all(
    users.map((u) => notifyUser(u._id, { ...draft, dedupeKey: draft.dedupeKey ? `${draft.dedupeKey}:${u.walletAddress}` : undefined })),
  );
  return results.filter(Boolean).length;
};

export const notifyAdmins = async (draft: Draft) => {
  const admins = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
  await Promise.all(admins.map((a) => notifyUser(a._id, draft)));
};
