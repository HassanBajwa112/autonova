import { NavLink, Outlet } from 'react-router';
import { clsx } from 'clsx';
import { useMe } from '../../api/queries.ts';
import { shortAddress } from '../../components/ui/index.ts';
import { useWallet } from '../../wallet/hooks.ts';

const LINKS = [
  { to: '/console', label: 'Overview', end: true },
  { to: '/console/inspections', label: 'Inspections' },
  { to: '/console/transfers', label: 'Transfers' },
  { to: '/console/vehicles', label: 'Vehicles' },
  { to: '/console/transactions', label: 'Transactions', admin: true },
  { to: '/console/tax', label: 'Tax and reports', admin: true },
  { to: '/console/fraud', label: 'Fraud alerts', admin: true },
  { to: '/console/settings', label: 'Settings', admin: true },
  { to: '/console/users', label: 'Users', admin: true },
  { to: '/console/catalog', label: 'Catalog', admin: true },
];

const ConsoleLayout = () => {
  const { data: user } = useMe();
  const wallet = useWallet(user?.walletAddress);
  const links = LINKS.filter((l) => !l.admin || user?.role === 'admin');

  return (
    <div className="grid gap-8 lg:grid-cols-[11rem_1fr]">
      <aside>

        <nav aria-label="Console" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
          {links.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                clsx('flex shrink-0 items-center rounded-lg px-3 py-2 text-sm', isActive ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink')
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-8 hidden px-3 text-xs text-ink-3 lg:block">
          <p>Staff wallet {user ? shortAddress(user.walletAddress) : '-'}</p>
          <p className={clsx('mt-1', wallet.problem ? 'text-warning' : 'text-success')}>
            {wallet.problem === null ? 'Connected in MetaMask' : wallet.problem === 'wrong-account' ? 'MetaMask is on another account' : wallet.problem === 'wrong-chain' ? 'Wrong network' : 'Not connected'}
          </p>
        </div>
      </aside>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
};

export default ConsoleLayout;
