import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { keccak256, toBytes } from 'viem';
import { api, ApiError, errorMessage } from '../../api/client.ts';
import { useMe, useUsers } from '../../api/queries.ts';
import type { User } from '../../api/types.ts';
import { Alert, Badge, Button, Card, Dialog, Field, Hash, Input, LoadingCard, PageHeader, Select, fieldErrors, formatDate, useToast } from '../../components/ui/index.ts';
import { WalletGate } from '../../wallet/WalletGate.tsx';
import { TxProgress } from '../../wallet/TxProgress.tsx';
import { useContractTx } from '../../wallet/hooks.ts';

const INSPECTOR_ROLE = keccak256(toBytes('INSPECTOR_ROLE'));
const EMPTY = { fullName: '', email: '', cnic: '', walletAddress: '', role: 'inspector', password: '' };

const CreateStaff = ({ onClose }: { onClose: () => void }) => {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const notify = useToast();
  const tx = useContractTx();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<User>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    setErrors({});
    try {
      const { user } = await api.post<{ user: User }>('/admin/staff', form);
      setCreated(user);
      await queryClient.invalidateQueries({ queryKey: ['staff', 'users'] });
    } catch (err) {
      if (err instanceof ApiError) setErrors(fieldErrors(err.details));
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const grant = async () => {
    const receipt = await tx.run({ functionName: 'grantRole', args: [INSPECTOR_ROLE, created!.walletAddress] });
    if (receipt) notify({ tone: 'success', title: 'Inspector role granted on-chain', description: `${created!.fullName} can now approve inspections.` });
  };

  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Dialog open onClose={() => !tx.busy && onClose()} title={created ? 'Staff account created' : 'Add a staff member'} size="lg">
      {created ? (
        <div className="space-y-4">
          <Alert tone="success" title={`${created.fullName} can now sign in`}>Share the password with them securely and ask them to keep it private.</Alert>
          {created.role === 'inspector' ? (
            <>
              <p className="text-ink-2">To approve inspections, their wallet also needs the inspector role in the contract. Grant it with your admin wallet:</p>
              <TxProgress stage={tx.stage} hash={tx.hash} error={tx.error} doneMessage="Role granted" />
              {tx.stage !== 'done' && (
                <WalletGate expectedAddress={me?.walletAddress}>
                  <Button loading={tx.busy} onClick={() => void grant()}>Grant inspector role</Button>
                </WalletGate>
              )}
            </>
          ) : (
            <Alert tone="info">The contract has a single administrator wallet. Hand it over with the contract's two-step transfer only if this person replaces you.</Alert>
          )}
          <div className="flex justify-end"><Button variant="secondary" disabled={tx.busy} onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" error={errors.fullName}><Input value={form.fullName} onChange={set('fullName')} /></Field>
            <Field label="Work email" error={errors.email}><Input type="email" value={form.email} onChange={set('email')} /></Field>
            <Field label="CNIC" error={errors.cnic}><Input inputMode="numeric" placeholder="35202-1234567-8" value={form.cnic} onChange={set('cnic')} /></Field>
            <Field label="Role">
              <Select value={form.role} onChange={set('role')}>
                <option value="inspector">Inspector</option>
                <option value="admin">Administrator</option>
              </Select>
            </Field>
            <Field label="Wallet address" className="sm:col-span-2" error={errors.walletAddress}><Input className="font-mono" placeholder="0x…" value={form.walletAddress} onChange={set('walletAddress')} /></Field>
            <Field label="Temporary password" hint="At least 12 characters." className="sm:col-span-2" error={errors.password}><Input type="password" autoComplete="new-password" value={form.password} onChange={set('password')} /></Field>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving}>Create account</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
};

const Users = () => {
  const { data: me } = useMe();
  const [role, setRole] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useUsers(role || undefined, search || undefined);
  const queryClient = useQueryClient();
  const notify = useToast();

  const toggleVerified = async (user: User) => {
    try {
      await api.patch(`/admin/users/${user.id}`, { isVerified: !user.isVerified });
      await queryClient.invalidateQueries({ queryKey: ['staff', 'users'] });
      notify({ tone: 'info', title: `${user.fullName} ${user.isVerified ? 'marked as unverified' : 'verified'}` });
    } catch (err) {
      notify({ tone: 'error', title: 'Could not update user', description: errorMessage(err) });
    }
  };

  const toggle = async (user: User) => {
    try {
      await api.patch(`/admin/users/${user.id}`, { isActive: !user.isActive });
      await queryClient.invalidateQueries({ queryKey: ['staff', 'users'] });
      notify({ tone: 'info', title: `${user.fullName} ${user.isActive ? 'deactivated' : 'reactivated'}` });
    } catch (err) {
      notify({ tone: 'error', title: 'Could not update user', description: errorMessage(err) });
    }
  };

  return (
    <>
      <PageHeader title="Users" description="Citizens and staff. Deactivating someone signs them out immediately." action={<Button onClick={() => setCreating(true)}>Add staff</Button>} />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="role-filter" className="sr-only">Role</label>
        <Select id="role-filter" value={role} onChange={(e) => setRole(e.target.value)} className="h-10 sm:w-44">
          <option value="">All roles</option>
          <option value="citizen">Citizens</option>
          <option value="inspector">Inspectors</option>
          <option value="admin">Administrators</option>
        </Select>
        <form role="search" className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); }}>
          <label htmlFor="user-search" className="sr-only">Search users</label>
          <Input id="user-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email, CNIC or wallet" className="h-10" />
          <Button type="submit" variant="secondary" size="sm" className="h-10">Search</Button>
        </form>
      </div>
      {isLoading && <LoadingCard lines={4} />}
      {error && <Alert tone="danger" title="Couldn't load users">{error.message}</Alert>}
      {data && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="bg-surface-2 text-left text-ink-2">
                <tr>
                  <th className="px-4 py-3 font-semibold">Name</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Wallet</th>
                  <th className="px-4 py-3 font-semibold">Joined</th>
                  <th className="px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u.id} className="border-t border-line">
                    <td className="px-4 py-3">
                      <p className="font-semibold">{u.fullName}</p>
                      <p className="text-ink-3">{u.email}, {u.cnic}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={u.role === 'citizen' ? 'neutral' : 'brand'}>{u.role}</Badge>
                        {u.role === 'citizen' && (u.isVerified ? <Badge tone="success">Verified</Badge> : <Badge tone="neutral">Not verified</Badge>)}
                        {!u.isActive && <Badge tone="danger">Deactivated</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3"><Hash value={u.walletAddress} label="wallet" /></td>
                    <td className="px-4 py-3">{formatDate(u.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        {u.role === 'citizen' && <Button size="sm" variant="ghost" onClick={() => void toggleVerified(u)}>{u.isVerified ? 'Unverify' : 'Verify'}</Button>}
                        {u.id !== me?.id && <Button size="sm" variant="secondary" onClick={() => void toggle(u)}>{u.isActive ? 'Deactivate' : 'Reactivate'}</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {creating && <CreateStaff onClose={() => setCreating(false)} />}
    </>
  );
};

export default Users;
