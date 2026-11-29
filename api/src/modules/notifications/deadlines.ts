import { TAX_REMINDER_DAYS, daysUntilTaxDeadline, taxDeadline } from '@taxtron/shared';
import { Vehicle } from '../../models/Vehicle.ts';
import { todayInPakistan } from '../appointments/slots.ts';
import { notifyWallets } from './service.ts';

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pretty = (iso: string) => DATE.format(new Date(`${iso}T00:00:00Z`));

/**
 * SRS: "send notifications for tax deadlines". Looks at every active vehicle and, for each unpaid
 * year, sends the nearest reminder that has come due (60, 30, 7 days before, or on the day) or an
 * overdue notice. Each reminder is sent once per vehicle and year, however often this runs.
 * Returns how many notifications were created.
 */
export const runTaxReminders = async (now: Date = new Date()): Promise<number> => {
  const today = todayInPakistan(now);
  const currentYear = Number(today.slice(0, 4));
  let created = 0;

  const vehicles = await Vehicle.find({ status: 'Active', archived: { $ne: true } }).lean();
  for (const vehicle of vehicles) {
    const paid = new Set(vehicle.taxPayments.map((p) => p.year));
    const link = `/vehicles/${vehicle.tokenId}`;
    for (let year = vehicle.registeredYear; year <= currentYear; year += 1) {
      if (paid.has(year)) continue;
      const days = daysUntilTaxDeadline(year, today);
      if (days < 0) {
        created += await notifyWallets([vehicle.ownerWallet], {
          kind: 'tax_overdue',
          title: `${year} tax for ${vehicle.plate} is overdue`,
          body: `It was due by ${pretty(taxDeadline(year))}. Pay now to bring the vehicle up to date.`,
          link,
          dedupeKey: `tax_overdue:${vehicle.tokenId}:${year}`,
        });
        continue;
      }
      const threshold = [...TAX_REMINDER_DAYS].reverse().find((t) => days <= t);
      if (threshold === undefined) continue; // more than 60 days away
      created += await notifyWallets([vehicle.ownerWallet], {
        kind: 'tax_due',
        title: days === 0 ? `${year} tax for ${vehicle.plate} is due today` : `${year} tax for ${vehicle.plate} is due in ${days} day${days === 1 ? '' : 's'}`,
        body: `Deadline: ${pretty(taxDeadline(year))}.`,
        link,
        dedupeKey: `tax_due:${vehicle.tokenId}:${year}:${threshold}`,
      });
    }
  }
  return created;
};
