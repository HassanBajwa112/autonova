import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { api } from '../../api/client.ts';
import { keys, useNotifications } from '../../api/queries.ts';
import { Button, Card, EmptyState, LoadingCard, PageHeader, formatDate } from '../../components/ui/index.ts';
import { StaggerItem, StaggerList } from '../../motion/Motion.tsx';

/** Tax deadlines, ownership updates and payment receipts (SRS: notifications). */
export const Notifications = () => {
  const { data, isLoading } = useNotifications();
  const queryClient = useQueryClient();

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.notifications });
  const markRead = async (id: string) => {
    await api.post(`/notifications/${id}/read`);
    await refresh();
  };
  const markAll = async () => {
    await api.post('/notifications/read-all');
    await refresh();
  };

  if (isLoading) return <LoadingCard lines={4} />;
  const items = data?.notifications ?? [];

  return (
    <>
      <PageHeader
        title="Notifications"
        description={data?.unread ? `${data.unread} unread` : 'You are all caught up.'}
        action={data?.unread ? <Button variant="secondary" onClick={() => void markAll()}>Mark all as read</Button> : undefined}
      />
      <Card>
        {items.length === 0 ? (
          <EmptyState title="No notifications yet">Tax reminders and ownership updates will appear here.</EmptyState>
        ) : (
          <StaggerList as="ul" gap={0.04} className="divide-y divide-line">
            {items.map((n) => (
              <StaggerItem as="li" key={n.id} className={clsx('flex items-start gap-3 px-5 py-4 sm:px-6', !n.read && 'bg-brand-soft')}>
                <div className="min-w-0 flex-1">
                  <p className={clsx(!n.read && 'font-medium')}>
                    {n.link ? (
                      <Link to={n.link} onClick={() => !n.read && void markRead(n.id)} className="hover:underline">
                        {n.title}
                      </Link>
                    ) : (
                      n.title
                    )}
                  </p>
                  {n.body && <p className="mt-0.5 text-sm text-ink-2">{n.body}</p>}
                  <p className="mt-1 text-sm text-ink-3">{formatDate(n.createdAt, true)}</p>
                </div>
                {!n.read && (
                  <button type="button" onClick={() => void markRead(n.id)} className="shrink-0 text-sm text-ink-3 underline-offset-4 hover:text-ink hover:underline">
                    Mark as read
                  </button>
                )}
              </StaggerItem>
            ))}
          </StaggerList>
        )}
      </Card>
    </>
  );
};
