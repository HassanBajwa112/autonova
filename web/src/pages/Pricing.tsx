import { useState } from 'react';
import { formatEther } from 'viem';
import { VEHICLE_CLASSES, formatPkr, type VehicleClass } from '@taxtron/shared';
import { usePricing } from '../api/queries.ts';
import { Alert, Card, Field, Input, LoadingCard, PageHeader, Select, trimEth } from '../components/ui/index.ts';
import { bandLabel, estimateAnnualTax } from '../lib/tax.ts';

const CLASS_HINT: Record<VehicleClass, string> = {
  Motorcycle: 'including scooters and rickshaws',
  Car: 'sedans, hatchbacks and coupes',
  SUV: 'and MUVs',
  Commercial: 'vans, buses, trucks and pickups',
};

export const Pricing = () => {
  const { data: pricing, isLoading, error } = usePricing();
  const [vehicleClass, setVehicleClass] = useState<VehicleClass>('Car');
  const [engineCC, setEngineCC] = useState('1300');
  const [modelYear, setModelYear] = useState('2020');

  if (isLoading) return <LoadingCard lines={6} />;
  if (error || !pricing) return <Alert tone="danger" title="Fees are unavailable right now">Is the local chain running? Please try again shortly.</Alert>;

  const estimate = estimateAnnualTax(pricing.schedule, vehicleClass, Number(engineCC) || 0, Number(modelYear) || pricing.currentYear, pricing.currentYear);
  const eth = (wei: string | bigint) => `${trimEth(formatEther(BigInt(wei)))} ETH`;
  const discounts = pricing.schedule.ageDiscounts.map((d) => `${d.discountPercent}% off after ${d.olderThanYears} years`).join(', ');

  return (
    <>
      <PageHeader title="Fees and tax" description="Read live from the smart contract, so this is exactly what you pay." />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card className="divide-y divide-line">
            {[
              ['Registration', 'Once, after your vehicle passes inspection', pricing.fees.registrationFeePkr, pricing.fees.registrationFeeWei],
              ['Ownership transfer', 'Paid by the buyer', pricing.fees.transferFeePkr, pricing.fees.transferFeeWei],
            ].map(([label, note, pkr, wei]) => (
              <div key={label as string} className="flex items-baseline justify-between gap-4 px-5 py-4 sm:px-6">
                <div>
                  <p className="font-medium">{label}</p>
                  <p className="text-sm text-ink-3">{note}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-semibold">{formatPkr(pkr as number)}</p>
                  <p className="text-sm text-ink-3">{eth(wei as string)}</p>
                </div>
              </div>
            ))}
          </Card>

          <Card className="px-5 py-5 sm:px-6">
            <h2 className="font-semibold">Annual tax for {pricing.currentYear}</h2>
            <p className="mt-1 text-sm text-ink-3">By vehicle class and engine size. {discounts.charAt(0).toUpperCase() + discounts.slice(1)}.</p>
            <div className="mt-5 space-y-6">
              {VEHICLE_CLASSES.map((cls) => {
                const bands = pricing.schedule.classes[cls] ?? [];
                return (
                  <table key={cls} className="w-full text-sm">
                    <caption className="pb-2 text-left">
                      <span className="font-medium text-ink">{cls}</span> <span className="text-ink-3">{CLASS_HINT[cls]}</span>
                    </caption>
                    <tbody>
                      {bands.map((band, index) => (
                        <tr key={index} className="border-t border-line">
                          <th scope="row" className="py-2 text-left font-normal text-ink-2">
                            {bandLabel(band.maxEngineCC, index === 0 ? null : bands[index - 1]!.maxEngineCC)}
                          </th>
                          <td className="py-2 text-right">{formatPkr(band.amountPkr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })}
            </div>
          </Card>
        </div>

        <Card className="h-fit space-y-4 px-5 py-5 sm:px-6 lg:sticky lg:top-24">
          <h2 className="font-semibold">Estimate your tax</h2>
          <Field label="Vehicle class">
            <Select value={vehicleClass} onChange={(e) => setVehicleClass(e.target.value as VehicleClass)}>
              {VEHICLE_CLASSES.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Engine (cc)">
              <Input inputMode="numeric" value={engineCC} onChange={(e) => setEngineCC(e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="Model year">
              <Input inputMode="numeric" maxLength={4} value={modelYear} onChange={(e) => setModelYear(e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <div className="border-t border-line pt-4" aria-live="polite">
            <p className="text-sm text-ink-3">{pricing.currentYear} tax</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight">{formatPkr(estimate.total)}</p>
            <p className="mt-1 text-sm text-ink-3">
              {estimate.discountPercent > 0 ? `${formatPkr(estimate.base)} less a ${estimate.discountPercent}% age discount` : eth(BigInt(estimate.total) * BigInt(pricing.fees.weiPerPkr))}
            </p>
          </div>
        </Card>
      </div>
    </>
  );
};
