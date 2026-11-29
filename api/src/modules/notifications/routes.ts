import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { notFound } from '../../lib/errors.ts';
import { requireAuth, requireRole } from '../../auth/session.ts';
import { countUnread, listNotifications, markAllRead, markRead, type Notification } from '../../repos/notifications.ts';
import { runTaxReminders } from './deadlines.ts';

const serialize = (n: Notification) => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body ?? null,
  link: n.link ?? null,
  read: n.read,
  createdAt: n.createdAt,
});

/** SRS: users receive notifications for due taxes and ownership updates. */
export const notificationsRouter = (_deps: AppDeps) => {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    validate({ query: z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }) }),
    async (req, res) => {
      const { unread, limit } = req.valid.query as { unread?: string; limit: number };
      const [items, unreadCount] = await Promise.all([
        listNotifications(req.user!.id, { unreadOnly: unread === 'true', limit }),
        countUnread(req.user!.id),
      ]);
      res.json({ unread: unreadCount, notifications: items.map(serialize) });
    },
  );

  router.post('/read-all', requireAuth, async (req, res) => {
    await markAllRead(req.user!.id);
    res.status(204).end();
  });

  router.post(
    '/:id/read',
    requireAuth,
    validate({ params: z.object({ id: z.uuid() }) }),
    async (req, res) => {
      if (!(await markRead(req.user!.id, req.valid.params.id))) throw notFound('Notification');
      res.status(204).end();
    },
  );

  /** Admin: send tax-deadline reminders now (they also run automatically every 6 hours). */
  router.post('/run-tax-reminders', requireRole('admin'), async (_req, res) => {
    res.json({ created: await runTaxReminders() });
  });

  return router;
};
