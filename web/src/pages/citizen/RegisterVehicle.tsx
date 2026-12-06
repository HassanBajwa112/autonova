import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { FUEL_TYPES, VEHICLE_CLASSES, normalizeSerial, type FuelType, type VehicleClass } from '@taxtron/shared';
import { api, ApiError } from '../../api/client.ts';
import { useCalendar, useSlots } from '../../api/queries.ts';
import type { Application, CatalogLookup, VehicleDetails } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, Details, Field, Input, PageHeader, Select, Skeleton, Stepper, fieldErrors, formatDate, useToast } from '../../components/ui/index.ts';

const STEPS = [{ label: 'Vehicle details' }, { label: 'Inspection time' }, { label: 'Review & submit' }];

type Draft = VehicleDetails & { source: 'catalog' | 'manual' };
const EMPTY_MANUAL: Draft = {
  source: 'manual', make: '', model: '', variant: '', modelYear: new Date().getFullYear(), engineCC: 1000,
  fuelType: 'Petrol', color: '', vehicleClass: 'Car', chassisNumber: '', engineNumber: '',
};

const VehicleStep = ({ initial, onNext }: { initial?: Draft; onNext: (draft: Draft) => void }) => {
  const [chassis, setChassis] = useState(initial?.chassisNumber ?? '');
  const [lookup, setLookup] = useState<CatalogLookup | 'missing' | undefined>(initial?.source === 'catalog' ? undefined : initial ? 'missing' : undefined);
  const [draft, setDraft] = useState<Draft | undefined>(initial);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const value = normalizeSerial(chassis);
    if (value.length < 5) return setError('Enter the full chassis number (VIN), found on your registration papers or the vehicle frame.');
    setSearching(true);
    setError(undefined);
    try {
      const result = await api.get<CatalogLookup>(`/catalog/${encodeURIComponent(value)}`);
      setLookup(result);
      setDraft({ ...result.vehicle, color: result.vehicle.color ?? '', source: 'catalog' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setLookup('missing');
        setDraft({ ...EMPTY_MANUAL, chassisNumber: value });
      } else setError(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      setSearching(false);
    }
  };

  const enterManually = () => {
    const value = normalizeSerial(chassis);
    if (value.length < 5) return setError('Enter the chassis number (VIN) first, then fill in the details yourself.');
    setError(undefined);
    setLookup('missing');
    setDraft({ ...EMPTY_MANUAL, chassisNumber: value });
  };

  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  const next = () => {
    if (!draft) return;
    const problems: Record<string, string> = {};
    if (draft.source === 'manual') {
      if (draft.make.trim().length < 2) problems.make = 'Enter the manufacturer, e.g. Toyota.';
      if (!draft.model.trim()) problems.model = 'Enter the model, e.g. Corolla.';
      if (normalizeSerial(draft.engineNumber).length < 5) problems.engineNumber = 'Enter the engine number from the engine block or papers.';
      if (!(draft.engineCC >= 50)) problems.engineCC = 'Enter the engine size in cc.';
      if (!(draft.modelYear >= 1950 && draft.modelYear <= new Date().getFullYear() + 1)) problems.modelYear = 'Enter a valid model year.';
    }
    if (draft.color.trim().length < 3) problems.color = 'Enter the current colour of the vehicle.';
    setErrors(problems);
    if (!Object.keys(problems).length) onNext({ ...draft, engineNumber: normalizeSerial(draft.engineNumber) });
  };

  const catalog = lookup && lookup !== 'missing' ? lookup : undefined;

  return (
    <Card>
      <CardHeader title="Find your vehicle" description="Start with the chassis number (VIN). If the manufacturer has registered it, we fill in the rest." />
      <CardBody className="space-y-6">
        <form onSubmit={search} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Chassis number" className="flex-1" error={error}>
            <Input value={chassis} onChange={(e) => setChassis(e.target.value)} placeholder="e.g. JHMFA1F80AS123456" className="font-mono uppercase" autoComplete="off" />
          </Field>
          <Button type="submit" variant="secondary" loading={searching}>
            Look up
          </Button>
        </form>

        {!draft && (
          <p className="text-sm text-ink-2">
            New or imported vehicle, not from a registered manufacturer?{' '}
            <button type="button" onClick={enterManually} className="font-semibold text-brand underline">Enter the details manually</button>
          </p>
        )}

        {catalog?.alreadyRegistered && (
          <Alert tone="danger" title="This vehicle is already registered">
            A vehicle with this chassis number is registered or has an application in progress. If you bought it, ask the seller to transfer it to you.
          </Alert>
        )}

        {catalog && !catalog.alreadyRegistered && draft && (
          <div className="space-y-4">
            <Alert tone="success" title="Found in the manufacturer catalog">Check these details match your vehicle.</Alert>
            <Details
              columns={3}
              items={[
                ['Make & model', `${catalog.vehicle.make} ${catalog.vehicle.model}${catalog.vehicle.variant ? ` ${catalog.vehicle.variant}` : ''}`],
                ['Model year', catalog.vehicle.modelYear],
                ['Engine', `${catalog.vehicle.engineCC.toLocaleString()} cc, ${catalog.vehicle.fuelType}`],
                ['Class', catalog.vehicle.vehicleClass],
                ['Engine number', <span key="e" className="font-mono">{catalog.vehicle.engineNumber}</span>],
                ['Chassis number', <span key="c" className="font-mono">{catalog.vehicle.chassisNumber}</span>],
              ]}
            />
            <Field label="Current colour" hint="Change it if the vehicle has been repainted." error={errors.color} className="max-w-xs">
              <Input value={draft.color} onChange={(e) => update('color', e.target.value)} />
            </Field>
          </div>
        )}

        {lookup === 'missing' && draft && (
          <div className="space-y-4">
            <Alert tone="info" title="Not in the catalog">That's fine. Enter the details from your purchase or import papers; the inspector will check them.</Alert>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Make" error={errors.make}><Input value={draft.make} onChange={(e) => update('make', e.target.value)} placeholder="Toyota" /></Field>
              <Field label="Model" error={errors.model}><Input value={draft.model} onChange={(e) => update('model', e.target.value)} placeholder="Corolla" /></Field>
              <Field label="Variant" optional><Input value={draft.variant ?? ''} onChange={(e) => update('variant', e.target.value)} placeholder="1.6 Altis" /></Field>
              <Field label="Model year" error={errors.modelYear}><Input inputMode="numeric" maxLength={4} value={draft.modelYear || ''} onChange={(e) => update('modelYear', Number(e.target.value.replace(/\D/g, '')))} /></Field>
              <Field label="Engine size (cc)" error={errors.engineCC}><Input inputMode="numeric" value={draft.engineCC || ''} onChange={(e) => update('engineCC', Number(e.target.value.replace(/\D/g, '')))} /></Field>
              <Field label="Engine number" error={errors.engineNumber}><Input className="font-mono uppercase" value={draft.engineNumber} onChange={(e) => update('engineNumber', e.target.value)} /></Field>
              <Field label="Fuel">
                <Select value={draft.fuelType} onChange={(e) => update('fuelType', e.target.value as FuelType)}>
                  {FUEL_TYPES.map((f) => <option key={f}>{f}</option>)}
                </Select>
              </Field>
              <Field label="Vehicle class" hint="Decides the tax band">
                <Select value={draft.vehicleClass} onChange={(e) => update('vehicleClass', e.target.value as VehicleClass)}>
                  {VEHICLE_CLASSES.map((c) => <option key={c}>{c}</option>)}
                </Select>
              </Field>
              <Field label="Colour" error={errors.color}><Input value={draft.color} onChange={(e) => update('color', e.target.value)} placeholder="White" /></Field>
            </div>
          </div>
        )}

        <div className="flex justify-end border-t border-line pt-5">
          <Button onClick={next} disabled={!draft || Boolean(catalog?.alreadyRegistered)}>Continue</Button>
        </div>
      </CardBody>
    </Card>
  );
};

const AppointmentStep = ({ initial, onBack, onNext }: { initial?: { date: string; time: string }; onBack: () => void; onNext: (slot: { date: string; time: string }) => void }) => {
  const calendar = useCalendar();
  const [date, setDate] = useState(initial?.date);
  const [time, setTime] = useState(initial?.time);
  const slots = useSlots(date);

  const days = useMemo(() => {
    if (!calendar.data) return [];
    const out: string[] = [];
    const d = new Date(`${calendar.data.from}T00:00:00Z`);
    const end = new Date(`${calendar.data.to}T00:00:00Z`);
    while (d <= end && out.length < 18) {
      if (calendar.data.openWeekdays.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  }, [calendar.data]);

  const label = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return {
      weekday: d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
      day: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    };
  };

  return (
    <Card>
      <CardHeader title="Choose an inspection time" description="Inspection centre hours: Monday to Saturday. Times are Pakistan time (PKT)." />
      <CardBody className="space-y-6">
        <fieldset>
          <legend className="mb-3 text-sm font-semibold">Date</legend>
          {calendar.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {days.map((iso) => {
                const { weekday, day } = label(iso);
                const selected = iso === date;
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => { setDate(iso); setTime(undefined); }}
                    className={clsx('rounded-xl border px-2 py-2.5 text-center transition-colors', selected ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong hover:border-brand')}
                  >
                    <span className="block text-xs font-medium opacity-80">{weekday}</span>
                    <span className="block font-semibold">{day}</span>
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>

        {date && (
          <fieldset>
            <legend className="mb-3 text-sm font-semibold">Time on {formatDate(date)}</legend>
            {slots.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {slots.data?.slots.map((slot) => (
                  <button
                    key={slot.time}
                    type="button"
                    disabled={!slot.available}
                    aria-pressed={slot.time === time}
                    onClick={() => setTime(slot.time)}
                    className={clsx(
                      'rounded-xl border px-2 py-2.5 font-semibold transition-colors disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-ink-3 disabled:line-through',
                      slot.time === time ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong hover:border-brand',
                    )}
                  >
                    {slot.time}
                    <span className="sr-only">{slot.available ? '' : ' (booked)'}</span>
                  </button>
                ))}
              </div>
            )}
          </fieldset>
        )}

        <div className="flex justify-between border-t border-line pt-5">
          <Button variant="ghost" onClick={onBack}>Back</Button>
          <Button onClick={() => date && time && onNext({ date, time })} disabled={!date || !time}>
            Continue
          </Button>
        </div>
      </CardBody>
    </Card>
  );
};

export const RegisterVehicle = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notify = useToast();
  const [step, setStep] = useState(0);
  const [vehicle, setVehicle] = useState<Draft>();
  const [slot, setSlot] = useState<{ date: string; time: string }>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    if (!vehicle || !slot) return;
    setSubmitting(true);
    setError(undefined);
    try {
      const { application } = await api.post<{ application: Application }>('/applications', { ...vehicle, appointment: slot });
      await queryClient.invalidateQueries({ queryKey: ['applications'] });
      notify({ tone: 'success', title: 'Application submitted', description: `Inspection booked for ${formatDate(slot.date)} at ${slot.time}.` });
      navigate(`/applications/${application.applicationId}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && /slot/i.test(err.message)) {
        setError(err.message);
        setStep(1);
      } else {
        const details = err instanceof ApiError ? Object.values(fieldErrors(err.details)).join(' ') : '';
        setError(`${err instanceof Error ? err.message : 'Submission failed.'} ${details}`.trim());
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Register a vehicle" description="Three short steps. You'll pay the registration fee only after your vehicle passes inspection." />
      <Stepper steps={STEPS} current={step} />
      {error && <Alert tone="danger" className="mb-4" title="We couldn't submit your application">{error}</Alert>}

      {step === 0 && <VehicleStep initial={vehicle} onNext={(v) => { setVehicle(v); setStep(1); setError(undefined); }} />}
      {step === 1 && <AppointmentStep initial={slot} onBack={() => setStep(0)} onNext={(s) => { setSlot(s); setStep(2); setError(undefined); }} />}
      {step === 2 && vehicle && slot && (
        <Card>
          <CardHeader title="Review and submit" description="Check everything before you submit." />
          <CardBody className="space-y-6">
            <Details
              columns={3}
              items={[
                ['Vehicle', `${vehicle.make} ${vehicle.model}${vehicle.variant ? ` ${vehicle.variant}` : ''}`],
                ['Model year', vehicle.modelYear],
                ['Engine', `${vehicle.engineCC.toLocaleString()} cc, ${vehicle.fuelType}`],
                ['Class', vehicle.vehicleClass],
                ['Colour', vehicle.color],
                ['Chassis number', <span key="c" className="font-mono">{vehicle.chassisNumber}</span>],
                ['Inspection', `${formatDate(slot.date)} at ${slot.time} PKT`],
              ]}
            />
            <Alert tone="info" title="Bring to your inspection">The vehicle, your original CNIC, and the vehicle's purchase or import documents.</Alert>
            <div className="flex justify-between border-t border-line pt-5">
              <Button variant="ghost" onClick={() => setStep(1)}>Back</Button>
              <Button loading={submitting} onClick={() => void submit()}>Submit application</Button>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
};
