/** Inspection centre timetable, in Pakistan time (UTC+5, no daylight saving). */
export const TIMEZONE = 'Asia/Karachi';
export const OPEN_WEEKDAYS = [1, 2, 3, 4, 5, 6]; // Monday to Saturday
export const SLOT_TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '14:00', '14:30', '15:00', '15:30'];
export const BOOKING_WINDOW_DAYS = 30;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in Pakistan as YYYY-MM-DD. */
export const todayInPakistan = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    now,
  );

const toUtcDate = (date: string) => new Date(`${date}T00:00:00Z`);
const addDays = (date: string, days: number) => {
  const d = toUtcDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const bookableRange = (now: Date = new Date()) => {
  const today = todayInPakistan(now);
  return { from: addDays(today, 1), to: addDays(today, BOOKING_WINDOW_DAYS) };
};

/** Why a date can't be booked, or null if it can. Bookings start tomorrow. */
export const dateProblem = (date: string, now: Date = new Date()): string | null => {
  if (!DATE_PATTERN.test(date) || Number.isNaN(toUtcDate(date).getTime())) return 'Use a date like 2026-12-01.';
  const { from, to } = bookableRange(now);
  if (date < from) return 'Appointments can be booked from tomorrow onwards.';
  if (date > to) return `Appointments can be booked up to ${BOOKING_WINDOW_DAYS} days ahead.`;
  if (!OPEN_WEEKDAYS.includes(toUtcDate(date).getUTCDay())) return 'The inspection centre is closed on Sundays.';
  return null;
};

export const isValidSlot = (date: string, time: string, now: Date = new Date()) =>
  dateProblem(date, now) === null && SLOT_TIMES.includes(time);
