import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FUEL_TYPES, formatPkr } from '@taxtron/shared';
import { api, ApiError, errorMessage } from '../../api/client.ts';
import { useCatalog } from '../../api/queries.ts';
import type { CatalogRecord } from '../../api/types.ts';
import { Alert, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, LoadingCard, PageHeader, Select, Textarea, fieldErrors, useToast } from '../../components/ui/index.ts';

const COLUMNS = ['chassisNumber', 'engineNumber', 'make', 'model', 'variant', 'modelYear', 'engineCC', 'fuelType', 'color', 'bodyType', 'basePrice', 'taxRate'];
const EXAMPLE = `${COLUMNS.join(',')}
JTDBR32E720123456,1NZ-9988776,Toyota,Corolla,1.6 Altis,2022,1598,Petrol,Grey,Sedan
MA3FB32S5RA654321,K12M-112233,Suzuki,Swift,GLX,2024,1197,Petrol,Red,Hatchback`;

/** Minimal CSV parser: comma-separated, optional double quotes, header row required. */
const parseCsv = (text: string) => {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], problem: 'Add a header row and at least one vehicle.' };
  const split = (line: string) => (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()).slice(0, -1);
  const header = split(lines[0]!);
  const missing = ['chassisNumber', 'engineNumber', 'make', 'model', 'modelYear', 'engineCC'].filter((c) => !header.includes(c));
  if (missing.length) return { rows: [], problem: `Missing columns: ${missing.join(', ')}` };
  const rows = lines.slice(1).map((line) => Object.fromEntries(split(line).map((value, i) => [header[i], value]).filter(([key, value]) => key && value !== '')));
  return { rows, problem: undefined };
};


const BLANK = { chassisNumber: '', engineNumber: '', make: '', model: '', variant: '', modelYear: '', engineCC: '', fuelType: 'Petrol', color: '', bodyType: 'Sedan', basePrice: '', taxRate: '' };
type FormState = typeof BLANK;

const toBody = (f: FormState) => ({
  chassisNumber: f.chassisNumber,
  engineNumber: f.engineNumber,
  make: f.make,
  model: f.model,
  variant: f.variant || undefined,
  modelYear: Number(f.modelYear),
  engineCC: Number(f.engineCC),
  fuelType: f.fuelType,
  color: f.color || undefined,
  bodyType: f.bodyType || undefined,
  basePrice: f.basePrice === '' ? undefined : Number(f.basePrice),
  taxRate: f.taxRate === '' ? undefined : Number(f.taxRate),
});

/** Create, read, update and delete catalog records (SRS: CRUD on vehicle records; ER: VehicleDatabase). */
const RecordDialog = ({ record, onClose }: { record: CatalogRecord | 'new'; onClose: () => void }) => {
  const editing = record !== 'new';
  const queryClient = useQueryClient();
  const notify = useToast();
  const [form, setForm] = useState<FormState>(
    editing ? { ...BLANK, ...Object.fromEntries(Object.entries(record).map(([k, v]) => [k, v === undefined || v === null ? '' : String(v)])) } : BLANK,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setError(undefined);
    setErrors({});
    try {
      const body = toBody(form);
      if (editing) {
        const { chassisNumber: _chassis, ...rest } = body;
        await api.patch(`/admin/catalog/${encodeURIComponent(record.chassisNumber)}`, rest);
      } else {
        await api.post('/admin/catalog/vehicle', body);
      }
      await queryClient.invalidateQueries({ queryKey: ['staff', 'catalog'] });
      notify({ tone: 'success', title: editing ? 'Record updated' : 'Record added' });
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setErrors(fieldErrors(err.details));
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} size="lg" title={editing ? `Edit ${record.make} ${record.model}` : 'Add a vehicle to the catalog'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={() => void save()}>{editing ? 'Save changes' : 'Add vehicle'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Chassis number" error={errors.chassisNumber}><Input className="font-mono uppercase" value={form.chassisNumber} onChange={set('chassisNumber')} disabled={editing} /></Field>
        <Field label="Engine number" error={errors.engineNumber}><Input className="font-mono uppercase" value={form.engineNumber} onChange={set('engineNumber')} /></Field>
        <Field label="Make" error={errors.make}><Input value={form.make} onChange={set('make')} /></Field>
        <Field label="Model" error={errors.model}><Input value={form.model} onChange={set('model')} /></Field>
        <Field label="Variant" optional><Input value={form.variant} onChange={set('variant')} /></Field>
        <Field label="Model year" error={errors.modelYear}><Input inputMode="numeric" value={form.modelYear} onChange={set('modelYear')} /></Field>
        <Field label="Engine size (cc)" error={errors.engineCC}><Input inputMode="numeric" value={form.engineCC} onChange={set('engineCC')} /></Field>
        <Field label="Fuel"><Select value={form.fuelType} onChange={set('fuelType')}>{FUEL_TYPES.map((f) => <option key={f}>{f}</option>)}</Select></Field>
        <Field label="Body type" hint="Decides the tax class"><Input value={form.bodyType} onChange={set('bodyType')} /></Field>
        <Field label="Colour" optional><Input value={form.color} onChange={set('color')} /></Field>
        <Field label="Base price (PKR)" optional error={errors.basePrice}><Input inputMode="numeric" value={form.basePrice} onChange={set('basePrice')} /></Field>
        <Field label="Tax rate (%)" optional error={errors.taxRate}><Input inputMode="decimal" value={form.taxRate} onChange={set('taxRate')} /></Field>
      </div>
      {error && <Alert tone="danger" className="mt-4">{error}</Alert>}
    </Dialog>
  );
};

const Catalog = () => {
  const notify = useToast();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const { data, isLoading, error: loadError } = useCatalog(q);
  const [editing, setEditing] = useState<CatalogRecord | 'new'>();
  const [showImport, setShowImport] = useState(false);
  const [csv, setCsv] = useState('');
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<{ inserted: number; updated: number; errors: { row: number; message: string }[] }>();
  const [error, setError] = useState<string>();
  const parsed = useMemo(() => (csv.trim() ? parseCsv(csv) : undefined), [csv]);

  const remove = async (record: CatalogRecord) => {
    if (!window.confirm(`Delete ${record.make} ${record.model} (${record.chassisNumber}) from the catalog?`)) return;
    try {
      await api.delete(`/admin/catalog/${encodeURIComponent(record.chassisNumber)}`);
      await queryClient.invalidateQueries({ queryKey: ['staff', 'catalog'] });
      notify({ tone: 'info', title: 'Record deleted' });
    } catch (err) {
      notify({ tone: 'error', title: 'Could not delete', description: errorMessage(err) });
    }
  };

  const upload = async () => {
    if (!parsed?.rows.length) return;
    setUploading(true);
    setError(undefined);
    try {
      const res = await api.post<typeof result>('/admin/catalog', { vehicles: parsed.rows });
      setResult(res);
      await queryClient.invalidateQueries({ queryKey: ['staff', 'catalog'] });
      notify({ tone: 'success', title: 'Catalog updated', description: `${res!.inserted} added, ${res!.updated} updated.` });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Vehicle catalog"
        description="Manufacturer records. Registration forms fill in automatically from these by chassis number."
        action={<Button onClick={() => setEditing('new')}>Add vehicle</Button>}
      />
      <form role="search" className="mb-4 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); setQ(query.trim()); }}>
        <label htmlFor="catalog-search" className="sr-only">Search the catalog</label>
        <Input id="catalog-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chassis, make or model" className="h-10" />
        <Button type="submit" variant="secondary" size="sm" className="h-10">Search</Button>
      </form>
      {isLoading && <LoadingCard lines={4} />}
      {loadError && <Alert tone="danger" title="Couldn't load the catalog">{loadError.message}</Alert>}
      {data && (
        <Card className="overflow-hidden">
          {data.vehicles.length === 0 ? (
            <EmptyState title="No vehicles found" action={<Button variant="secondary" onClick={() => setEditing('new')}>Add a vehicle</Button>} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead className="text-left text-ink-3">
                  <tr><th className="px-5 py-3 font-medium sm:px-6">Vehicle</th><th className="py-3 font-medium">Chassis number</th><th className="py-3 font-medium">Engine</th><th className="py-3 font-medium">Base price</th><th className="py-3 font-medium">Tax rate</th><th className="px-5 py-3 sm:px-6"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody>
                  {data.vehicles.map((v) => (
                    <tr key={v.chassisNumber} className="border-t border-line">
                      <td className="px-5 py-3 sm:px-6"><p className="font-medium">{v.make} {v.model}</p><p className="text-ink-3">{v.modelYear}, {v.vehicleClass}</p></td>
                      <td className="py-3 font-mono text-xs">{v.chassisNumber}</td>
                      <td className="py-3">{v.engineCC.toLocaleString()} cc, {v.fuelType}</td>
                      <td className="py-3">{v.basePrice ? formatPkr(v.basePrice) : '-'}</td>
                      <td className="py-3">{v.taxRate !== undefined ? `${v.taxRate}%` : '-'}</td>
                      <td className="px-5 py-3 text-right whitespace-nowrap sm:px-6">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(v)}>Edit</Button>
                        <Button size="sm" variant="ghost" onClick={() => void remove(v)}>Delete</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader title="Import from CSV" description="Add or update many records at once." action={<Button size="sm" variant="ghost" onClick={() => setShowImport((s) => !s)}>{showImport ? 'Hide' : 'Show'}</Button>} />
        {showImport && (
          <CardBody className="space-y-4">
            <p className="text-sm text-ink-3">Columns: {COLUMNS.join(', ')}. Existing chassis numbers are updated.</p>
            <Field label="CSV data" hint="Paste from a spreadsheet export. Up to 1,000 rows at a time.">
              <Textarea value={csv} onChange={(e) => { setCsv(e.target.value); setResult(undefined); }} className="min-h-40 font-mono text-xs" spellCheck={false} placeholder={EXAMPLE} />
            </Field>
            {parsed?.problem && <Alert tone="warning">{parsed.problem}</Alert>}
            {parsed && !parsed.problem && <p className="text-sm text-ink-2">{parsed.rows.length} vehicle{parsed.rows.length === 1 ? '' : 's'} ready to import.</p>}
            {error && <Alert tone="danger">{error}</Alert>}
            {result && (
              <Alert tone={result.errors.length ? 'warning' : 'success'} title={`${result.inserted} added, ${result.updated} updated${result.errors.length ? `, ${result.errors.length} skipped` : ''}`}>
                {result.errors.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{result.errors.slice(0, 10).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>}
              </Alert>
            )}
            <Button loading={uploading} disabled={!parsed?.rows.length || Boolean(parsed?.problem)} onClick={() => void upload()}>Import vehicles</Button>
          </CardBody>
        )}
      </Card>
      {editing && <RecordDialog record={editing} onClose={() => setEditing(undefined)} />}
    </>
  );
};

export default Catalog;
