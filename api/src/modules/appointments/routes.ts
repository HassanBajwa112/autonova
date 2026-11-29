import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { badRequest } from '../../lib/errors.ts';
import { requireAuth, requireRole } from '../../auth/session.ts';
import { bookedTimes, listAppointments } from '../../repos/appointments.ts';
import { SLOT_TIMES, OPEN_WEEKDAYS, bookableRange, dateProblem } from './slots.ts';

export const appointmentsRouter = (_deps: AppDeps) => {
  const router = Router();

  /** Free and booked slots for one day. */
  router.get('/slots', requireAuth, validate({ query: z.object({ date: z.string() }) }), async (req, res) => {
    const date: string = req.valid.query.date;
    const problem = dateProblem(date);
    if (problem) throw badRequest(problem);
    const booked = new Set(await bookedTimes(date));
    res.json({
      date,
      slots: SLOT_TIMES.map((time) => ({ time, available: !booked.has(time) })),
    });
  });

  /** The bookable window, so the calendar can grey out other days without guessing. */
  router.get('/calendar', requireAuth, (_req, res) => {
    res.json({ ...bookableRange(), openWeekdays: OPEN_WEEKDAYS, times: SLOT_TIMES, timezone: 'Asia/Karachi' });
  });

  /** Staff: booked appointments in a date range, with the application they belong to. */
  router.get(
    '/',
    requireRole('inspector', 'admin'),
    validate({
      query: z.object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
    }),
    async (req, res) => {
      const { from, to } = req.valid.query as { from?: string; to?: string };
      res.json({ appointments: await listAppointments({ from, to }) });
    },
  );

  return router;
};
