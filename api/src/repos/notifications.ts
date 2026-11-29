import type { NotificationKind } from '@taxtron/shared';
import { sql } from '../db/client.ts';

export interface Notification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  createdAt: Date;
}

export interface NotificationDraft {
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;
  /** Same key for the same user = created once, even if the source event is replayed. */
  dedupeKey?: string;
}

const COLUMNS = ['id', 'kind', 'title', 'body', 'link', 'read', 'createdAt'];

/** Create a notification. Returns false when the same dedupeKey was already used for this user. */
export const createNotification = async (userId: string, draft: NotificationDraft): Promise<boolean> => {
  const rows = await sql`
    insert into notifications ${sql({ userId, ...draft }, 'userId', 'kind', 'title', 'body', 'link', 'dedupeKey')}
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
    returning id`;
  return rows.length > 0;
};

export const listNotifications = async (userId: string, opts: { unreadOnly?: boolean; limit: number }): Promise<Notification[]> =>
  sql<Notification[]>`
    select ${sql(COLUMNS)} from notifications where user_id = ${userId} ${opts.unreadOnly ? sql`and not read` : sql``}
    order by created_at desc limit ${opts.limit}`;

export const countUnread = async (userId: string): Promise<number> => {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from notifications where user_id = ${userId} and not read`;
  return row!.n;
};

export const markAllRead = async (userId: string) => {
  await sql`update notifications set read = true where user_id = ${userId} and not read`;
};

/** Returns false when the notification does not exist or belongs to someone else. */
export const markRead = async (userId: string, id: string): Promise<boolean> => {
  const result = await sql`update notifications set read = true where id = ${id} and user_id = ${userId}`;
  return result.count > 0;
};
