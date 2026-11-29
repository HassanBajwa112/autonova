import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { CNIC_PATTERN, PASSWORD_HINT, PASSWORD_PATTERN, PHONE_PATTERN, normalizeCnic } from '@taxtron/shared';
import { useAuth, type RegistrationProfile } from '../auth/useAuth.ts';
import { ApiError } from '../api/client.ts';
import { useWalletConnector } from '../wallet/hooks.ts';
import { describeTxError } from '../wallet/errors.ts';
import { Alert, Button, Card, Field, Input, fieldErrors, shortAddress, useToast } from '../components/ui/index.ts';
import { LogoMark } from '../layout/Logo.tsx';

const EMPTY: RegistrationProfile = { fullName: '', fatherName: '', cnic: '', email: '', phone: '', password: '' };

const validate = (p: RegistrationProfile): Record<string, string> => {
  const errors: Record<string, string> = {};
  if (p.fullName.trim().length < 3) errors.fullName = 'Enter your full name as on your CNIC.';
  if (p.fatherName.trim().length < 3) errors.fatherName = "Enter your father's name.";
  if (!CNIC_PATTERN.test(normalizeCnic(p.cnic))) errors.cnic = 'Enter all 13 digits, like 35202-1234567-8.';
  if (!/^\S+@\S+\.\S+$/.test(p.email)) errors.email = 'Enter a valid email address.';
  if (!PHONE_PATTERN.test(p.phone.trim())) errors.phone = 'Enter a mobile number like +92-300-1234567.';
  if (!PASSWORD_PATTERN.test(p.password)) errors.password = PASSWORD_HINT;
  return errors;
};

/**
 * SRS 4.6.2 User Registration: personal details (valid email format required), then the account is
 * created and the user is logged in. A wallet is linked first, because registered vehicles, fees
 * and tax are recorded against it on the blockchain.
 */
export const Register = () => {
  const { user, register, signInWithWallet } = useAuth();
  const { available } = useWalletConnector();
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useToast();
  const carried = location.state as { walletProof?: string; address?: string } | null;
  const [proof, setProof] = useState(carried?.walletProof && carried.address ? { walletProof: carried.walletProof, address: carried.address } : undefined);
  const [profile, setProfile] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.role === 'citizen' ? '/dashboard' : '/console'} replace />;

  const connect = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await signInWithWallet();
      if (result.registered && result.user) {
        notify({ tone: 'info', title: 'This wallet already has an account', description: `Signed in as ${result.user.fullName}.` });
        navigate('/dashboard', { replace: true });
      } else {
        setProof({ walletProof: result.walletProof!, address: result.address });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : describeTxError(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const local = validate(profile);
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setError(undefined);
    try {
      const created = await register(proof!.walletProof, { ...profile, cnic: normalizeCnic(profile.cnic), email: profile.email.trim() });
      notify({ tone: 'success', title: 'Account created', description: `Welcome to AutoNova, ${created.fullName.split(' ')[0]}.` });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrors(err.details));
        setError(err.message);
        if (err.status === 401) setProof(undefined); // the wallet check expired: connect again
      } else setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const set = (key: keyof RegistrationProfile) => (e: ChangeEvent<HTMLInputElement>) => {
    setProfile((p) => ({ ...p, [key]: e.target.value }));
    setErrors(({ [key]: _fixed, ...rest }) => rest); // clear a field's error as soon as it is edited
  };

  return (
    <div className="mx-auto max-w-lg">
      <div className="mb-8 text-center">
        <LogoMark className="mx-auto size-9" />
        <h1 className="mt-5 text-[1.75rem] font-semibold tracking-tight">Create your account</h1>
        <p className="mt-2 text-ink-2">
          Already registered?{' '}
          <Link to="/sign-in" className="font-medium text-ink underline underline-offset-4">
            Log in
          </Link>
        </p>
      </div>

      <Card className="p-6 sm:p-8">
        {!proof ? (
          <div className="space-y-5">
            <p className="text-sm text-ink-2">
              First, connect the wallet your vehicles will be registered to. You'll sign a short message, which is free and is not a payment.
            </p>
            {!available && (
              <Alert tone="warning" title="MetaMask not detected">
                Install the{' '}
                <a className="font-medium underline" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
                  MetaMask extension
                </a>{' '}
                and reload this page.
              </Alert>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <Button size="lg" className="w-full" loading={busy} disabled={!available} onClick={() => void connect()}>
              Connect wallet
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            <p className="text-sm text-ink-3">Wallet {shortAddress(proof.address)} connected</p>
            <Field label="Full name" hint="As printed on your CNIC" error={errors.fullName}>
              <Input autoComplete="name" value={profile.fullName} onChange={set('fullName')} required />
            </Field>
            <Field label="Father's name" error={errors.fatherName}>
              <Input value={profile.fatherName} onChange={set('fatherName')} required />
            </Field>
            <Field label="CNIC number" hint="13 digits. Dashes are added for you." error={errors.cnic}>
              <Input inputMode="numeric" placeholder="35202-1234567-8" value={profile.cnic} onChange={set('cnic')} onBlur={() => setProfile((p) => ({ ...p, cnic: normalizeCnic(p.cnic) }))} required />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email" error={errors.email}>
                <Input type="email" autoComplete="email" value={profile.email} onChange={set('email')} required />
              </Field>
              <Field label="Mobile number" error={errors.phone}>
                <Input type="tel" autoComplete="tel" placeholder="+92-300-1234567" value={profile.phone} onChange={set('phone')} required />
              </Field>
            </div>
            <Field label="Password" hint={PASSWORD_HINT} error={errors.password}>
              <Input type="password" autoComplete="new-password" value={profile.password} onChange={set('password')} required />
            </Field>
            {error && <Alert tone="danger" title="We couldn't create your account">{error}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={() => setProof(undefined)}>
                Use a different wallet
              </Button>
              <Button type="submit" loading={busy}>
                Create account
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
};
