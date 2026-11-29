import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { clsx } from 'clsx';
import { Bell, ChevronDown, LogOut, Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../auth/useAuth.ts';
import { useHealth, useNotifications } from '../api/queries.ts';
import { AnimatePresence, m } from 'motion/react';
import { Alert, ButtonLink, Popover, shortAddress } from '../components/ui/index.ts';
import { AnimatedBackground } from '../motion/Background.tsx';
import { PageTransition } from '../motion/Motion.tsx';
import { ClickEffects, Splash, TopProgress } from '../motion/Effects.tsx';
import { pop } from '../motion/variants.ts';
import { Logo } from './Logo.tsx';
import { ChatWidget } from '../features/chat/ChatWidget.tsx';

const NAV: Record<'public' | 'citizen' | 'staff', { to: string; label: string; end?: boolean }[]> = {
  public: [
    { to: '/pricing', label: 'Fees' },
    { to: '/verify', label: 'Verify' },
    { to: '/help', label: 'Help' },
  ],
  citizen: [
    { to: '/dashboard', label: 'Overview', end: true },
    { to: '/vehicles', label: 'Vehicles', end: true },
    { to: '/transfers', label: 'Transfers' },
    { to: '/history', label: 'History' },
    { to: '/help', label: 'Help' },
  ],
  staff: [
    { to: '/console', label: 'Console', end: true },
    { to: '/verify', label: 'Verify' },
  ],
};

const useTheme = () => {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('taxtron-theme', theme);
    } catch {
      // storage unavailable (private mode): the choice lasts for this visit only
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))] as const;
};

/** Click the bell to peek at the latest notifications; "View all" opens the full page. */
const NotificationBell = () => {
  const { data } = useNotifications();
  const unread = data?.unread ?? 0;
  const latest = (data?.notifications ?? []).slice(0, 4);
  return (
    <Popover
      width="w-80 max-w-[calc(100vw-2rem)]"
      trigger={(props) => (
        <button
          type="button"
          onClick={props.toggle}
          aria-expanded={props['aria-expanded']}
          aria-controls={props['aria-controls']}
          aria-haspopup={props['aria-haspopup']}
          className="relative rounded-lg p-2 text-ink-2 hover:bg-surface-2 hover:text-ink"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        >
          <Bell className={clsx('size-5', unread > 0 && 'bell-ring')} aria-hidden />
          {unread > 0 && (
            <span className="absolute top-0.5 right-0.5 flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[0.65rem] font-semibold text-brand-ink" aria-hidden>
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div>
          <p className="text-sm font-medium">Notifications</p>
          {latest.length === 0 ? (
            <p className="mt-3 text-sm text-ink-3">You're all caught up.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {latest.map((n) => (
                <li key={n.id} className="py-2.5 text-sm">
                  <p className={clsx(n.read ? 'text-ink-2' : 'font-medium text-ink')}>{n.title}</p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-ink-3">{n.body}</p>}
                </li>
              ))}
            </ul>
          )}
          <Link to="/notifications" onClick={close} className="mt-3 block rounded-lg bg-surface-2 px-3 py-2 text-center text-sm font-medium hover:bg-line">
            View all notifications
          </Link>
        </div>
      )}
    </Popover>
  );
};

const AccountMenu = () => {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (!user) return null;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
      >
        <span className="flex size-6 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-ink sm:hidden" aria-hidden>{user.fullName.charAt(0).toUpperCase()}</span>
        <span className="hidden max-w-32 truncate sm:inline">{user.fullName.split(' ')[0]}</span>
        <span className="sr-only sm:hidden">{user.fullName}</span>
        <ChevronDown className="size-4 text-ink-3" aria-hidden />
      </button>
      <AnimatePresence>
      {open && (
        <m.div role="menu" variants={pop} initial="hidden" animate="show" exit="exit" style={{ transformOrigin: 'top right' }} className="popup absolute right-0 z-40 mt-2 w-60 rounded-xl p-2">
          <div className="px-3 pt-1.5 pb-3">
            <p className="font-medium">{user.fullName}</p>
            <p className="mt-0.5 text-sm text-ink-3">
              <span className="capitalize">{user.role}</span>, {shortAddress(user.walletAddress)}
            </p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              await signOut();
              navigate('/');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2"
          >
            <LogOut className="size-4 text-ink-3" aria-hidden /> Sign out
          </button>
        </m.div>
      )}
      </AnimatePresence>
    </div>
  );
};

export const AppLayout = () => {
  const { user } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const links = !user ? NAV.public : user.role === 'citizen' ? NAV.citizen : NAV.staff;
  const health = useHealth();
  // SRS use case 4.6.3: the blockchain network must be available. Say so before anyone tries to pay.
  const chainDown = health.data ? !health.data.chain : false;
  // A deployment without a backend (the Vercel demo) answers every API call with 503.
  const backendMissing = health.isError;

  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const navLink = ({ isActive }: { isActive: boolean }) =>
    clsx('rounded-lg px-3 py-1.5 text-sm transition-colors', isActive ? 'bg-surface-2 font-medium text-ink' : 'text-ink-3 hover:text-ink');

  return (
    <div className="flex min-h-dvh flex-col">
      <AnimatedBackground />
      <TopProgress />
      <ClickEffects />
      <Splash />
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 px-3 pt-3 sm:px-4">
        <div className="glass mx-auto flex h-14 max-w-5xl items-center gap-3 rounded-2xl px-3 sm:px-4">
          <Link to={user ? (user.role === 'citizen' ? '/dashboard' : '/console') : '/'} className="mr-2 flex items-center gap-2.5" aria-label="AutoNova home">
            <Logo />
          </Link>
          <nav aria-label="Main" className="hidden flex-1 items-center justify-center gap-1 md:flex">
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={navLink}>
                {link.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg p-2 text-ink-2 hover:bg-surface-2 hover:text-ink"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
            </button>
            {user ? (
              <>
                <NotificationBell />
                <AccountMenu />
              </>
            ) : (
              <ButtonLink to="/sign-in" size="sm" className="hidden h-8 sm:inline-flex">
                Log in
              </ButtonLink>
            )}
            <button
              type="button"
              className="rounded-lg p-2 text-ink-2 hover:bg-surface-2 md:hidden"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            >
              {menuOpen ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
            </button>
          </div>
        </div>
        <AnimatePresence>
        {menuOpen && (
          <m.nav
            id="mobile-nav"
            aria-label="Main"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="glass-strong mx-auto mt-2 max-w-5xl rounded-2xl px-3 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {links.map((link) => (
                <NavLink key={link.to} to={link.to} end={link.end} className={navLink}>
                  {link.label}
                </NavLink>
              ))}
              {!user && (
                <NavLink to="/sign-in" className={navLink}>
                  Log in
                </NavLink>
              )}
            </div>
          </m.nav>
        )}
        </AnimatePresence>
      </header>

      {backendMissing && (
        <div className="mx-auto mt-4 w-full max-w-5xl px-4 sm:px-6">
          <Alert tone="info" title="Backend not connected">
            The web app cannot reach the AutoNova API, so signing in, registering vehicles and payments are switched off. The public pages still work.
          </Alert>
        </div>
      )}
      {chainDown && (
        <div className="mx-auto mt-4 w-full max-w-5xl px-4 sm:px-6">
          <Alert tone="warning" title="The blockchain network is unavailable">
            You can browse, but registering vehicles and making payments won't work until it is back. We check again every few seconds.
          </Alert>
        </div>
      )}
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-4 pb-8 text-sm text-ink-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
          <p>AutoNova. Smart vehicles, smart ownership.</p>
          {!user && (
            <Link to="/register" className="hover:text-ink">
              Create an account
            </Link>
          )}
        </div>
      </footer>
      <ChatWidget />
    </div>
  );
};
