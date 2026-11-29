import type { VehicleClass } from '@taxtron/shared';
import type { Pricing } from '../api/types.ts';

/**
 * Estimate annual tax from the live schedule (read from the contract via the API). This is for
 * the calculator only: every payment uses the exact amount the contract quotes at payment time.
 */
export const estimateAnnualTax = (
  schedule: Pricing['schedule'],
  vehicleClass: VehicleClass,
  engineCC: number,
  modelYear: number,
  taxYear: number,
) => {
  const bands = schedule.classes[vehicleClass] ?? [];
  const band = bands.find((b) => b.maxEngineCC === null || engineCC <= b.maxEngineCC) ?? bands.at(-1);
  if (!band) return { base: 0, discountPercent: 0, total: 0 };
  const age = Math.max(0, taxYear - modelYear);
  const discountPercent = schedule.ageDiscounts
    .filter((d) => age > d.olderThanYears)
    .reduce((best, d) => Math.max(best, d.discountPercent), 0);
  return { base: band.amountPkr, discountPercent, total: Math.floor((band.amountPkr * (100 - discountPercent)) / 100) };
};

export const bandLabel = (maxEngineCC: number | null, previous: number | null) => {
  if (maxEngineCC === null) return previous === null ? 'Any engine size' : `Above ${previous.toLocaleString()} cc`;
  return previous === null ? `Up to ${maxEngineCC.toLocaleString()} cc` : `${(previous + 1).toLocaleString()}–${maxEngineCC.toLocaleString()} cc`;
};
