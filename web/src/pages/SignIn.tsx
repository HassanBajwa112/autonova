import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { LOGIN_ERROR_MESSAGE } from '@taxtron/shared';
import { useAuth } from '../auth/useAuth.ts';
import { ApiError } from '../api/client.ts';
import { describeTxError } from '../wallet/errors.ts';
import { useWalletConnector } from '../wallet/hooks.ts';
import { Alert, Button, Card, Field, Input, useToast } from '../components/ui/index.ts';
import { LogoMark } from '../layout/Logo.tsx';

/**
 * SRS 4.6.1 User Login: email and password for users and admins, then the dashboard.
 * A wrong email or password always shows "Incorrect email or password."
 */
export const SignIn = () => {
  const { user, login, signInWithWallet } = useAuth();
  const { available } = useWalletConnector();
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [walletBusy, setWalletBusy] = useState(false);
  const [error, setError] = useState<string>();
  const from = (location.state as { from?: string } | null)?.from;
  const home = (role: string) => (role === 'citizen' ? (from?.startsWith('/console') ? '/dashboard' : (from ?? '/dashboard')) : from?.startsWith('/console') ? from : '/console');

  // Pre-condition: the user must not already be logged in.
  if (user) return <Navigate to={home(user.role)} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const signedIn = await login(email.trim(), password);
      navigate(home(signedIn.role), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? LOGIN_ERROR_MESSAGE : err instanceof Error ? err.message : LOGIN_ERROR_MESSAGE);
    } finally {
      setBusy(false);
    }
  };

  /** Secondary route for accounts made before passwords, and for people who prefer their wallet. */
  const withWallet = async () => {
    setWalletBusy(true);
    setError(undefined);
    try {
      const result = await signInWithWallet();
      if (result.registered && result.user) {
        notify({ tone: 'success', title: `Welcome back, ${result.user.fullName.split(' ')[0]}` });
        navigate(home(result.user.role), { replace: true });
      } else {
        navigate('/register', { state: { walletProof: result.walletProof, address: result.address } });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : describeTxError(err));
    } finally {
      setWalletBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="mb-8 text-center">
        <LogoMark className="mx-auto size-9" />
        <h1 className="mt-5 text-[1.75rem] font-semibold tracking-tight">Log in</h1>
        <p className="mt-2 text-ink-2">Welcome back to AutoNova.</p>
      </div>

      <Card className="p-6 sm:p-8">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Email">
            <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password">
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email || !password}>
            Log in
          </Button>
        </form>
        <div className="mt-6 space-y-3 border-t border-line pt-5 text-center text-sm">
          <p className="text-ink-2">
            New to AutoNova?{' '}
            <Link to="/register" className="font-medium text-ink underline underline-offset-4">
              Create an account
            </Link>
          </p>
          <button type="button" onClick={() => void withWallet()} disabled={!available || walletBusy} className="text-ink-3 underline-offset-4 hover:text-ink hover:underline disabled:opacity-50">
            {walletBusy ? 'Waiting for your wallet…' : 'Log in with your wallet instead'}
          </button>
        </div>
      </Card>
    </div>
  );
};
