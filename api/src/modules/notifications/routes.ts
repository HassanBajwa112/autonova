import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { notFound } from '../../lib/errors.ts';
import { requireAuth, requireRole } from '../../auth/session.ts';
import { Notification, type NotificationDoc } from '../../models/Notification.ts';
import { runTaxReminders } from './deadlines.ts';

const serialize = (n: NotificationDoc) => ({
  id: n.id as string,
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
      const filter = { user: req.user!._id, ...(unread === 'true' ? { read: false } : {}) };
      const [items, unreadCount] = await Promise.all([
        Notification.find(filter).sort({ createdAt: -1 }).limit(limit),
        Notification.countDocuments({ user: req.user!._id, read: false }),
      ]);
      res.json({ unread: unreadCount, notifications: items.map(serialize) });
    },
  );

  router.post('/read-all', requireAuth, async (req, res) => {
    await Notification.updateMany({ user: req.user!._id, read: false }, { read: true });
    res.status(204).end();
  });

  router.post(
    '/:id/read',
    requireAuth,
    validate({ params: z.object({ id: z.string().regex(/^[0-9a-f]{24}$/) }) }),
    async (req, res) => {
      const result = await Notification.updateOne({ _id: req.valid.params.id, user: req.user!._id }, { read: true });
      if (!result.matchedCount) throw notFound('Notification');
      res.status(204).end();
    },
  );

  /** Admin: send tax-deadline reminders now (they also run automatically every 6 hours). */
  router.post('/run-tax-reminders', requireRole('admin'), async (_req, res) => {
    res.json({ created: await runTaxReminders() });
  });

  return router;
};
