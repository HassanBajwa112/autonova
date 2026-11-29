import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, useLocation } from 'react-router';
import type { UserRole } from '@taxtron/shared';
import { AppLayout } from './layout/AppLayout.tsx';
import { LoadingCard } from './components/ui/index.ts';
import { useMe } from './api/queries.ts';
import { Home } from './pages/Home.tsx';
import { Pricing } from './pages/Pricing.tsx';
import { Verify } from './pages/Verify.tsx';
import { Help } from './pages/Help.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { Register } from './pages/Register.tsx';
import { NotFound } from './pages/NotFound.tsx';
import { Dashboard } from './pages/citizen/Dashboard.tsx';
import { RegisterVehicle } from './pages/citizen/RegisterVehicle.tsx';
import { ApplicationDetail } from './pages/citizen/ApplicationDetail.tsx';
import { Vehicles } from './pages/citizen/Vehicles.tsx';
import { VehicleDetail } from './pages/citizen/VehicleDetail.tsx';
import { Transfers } from './pages/citizen/Transfers.tsx';
import { FindVehicle } from './pages/citizen/FindVehicle.tsx';
import { History } from './pages/citizen/History.tsx';
import { Notifications } from './pages/citizen/Notifications.tsx';

// The staff console is a separate bundle: citizens never download it.
const ConsoleLayout = lazy(() => import('./pages/console/ConsoleLayout.tsx'));
const Overview = lazy(() => import('./pages/console/Overview.tsx'));
const Inspections = lazy(() => import('./pages/console/Inspections.tsx'));
const InspectionDetail = lazy(() => import('./pages/console/InspectionDetail.tsx'));
const ConsoleTransfers = lazy(() => import('./pages/console/ConsoleTransfers.tsx'));
const ConsoleVehicles = lazy(() => import('./pages/console/ConsoleVehicles.tsx'));
const Settings = lazy(() => import('./pages/console/Settings.tsx'));
const Users = lazy(() => import('./pages/console/Users.tsx'));
const Catalog = lazy(() => import('./pages/console/Catalog.tsx'));
const Transactions = lazy(() => import('./pages/console/Transactions.tsx'));
const TaxReports = lazy(() => import('./pages/console/TaxReports.tsx'));
const FraudAlerts = lazy(() => import('./pages/console/FraudAlerts.tsx'));

/** Shows children only to the given roles; sends everyone else to the right sign-in page. */
const RequireRole = ({ roles, children }: { roles: UserRole[]; children: ReactNode }) => {
  const { data: user, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <LoadingCard />;
  if (!user) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  if (!roles.includes(user.role)) return <Navigate to={user.role === 'citizen' ? '/dashboard' : '/console'} replace />;
  return <>{children}</>;
};

const lazyPage = (node: ReactNode) => <Suspense fallback={<LoadingCard />}>{node}</Suspense>;
const citizen = (node: ReactNode) => <RequireRole roles={['citizen']}>{node}</RequireRole>;

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/pricing', element: <Pricing /> },
      { path: '/verify', element: <Verify /> },
      { path: '/verify/:plate', element: <Verify /> },
      { path: '/help', element: <Help /> },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/register', element: <Register /> },
      { path: '/staff/sign-in', element: <Navigate to="/sign-in" replace /> },
      { path: '/dashboard', element: citizen(<Dashboard />) },
      { path: '/vehicles/new', element: citizen(<RegisterVehicle />) },
      { path: '/applications/:applicationId', element: citizen(<ApplicationDetail />) },
      { path: '/vehicles', element: citizen(<Vehicles />) },
      { path: '/vehicles/:tokenId', element: citizen(<VehicleDetail />) },
      { path: '/transfers', element: citizen(<Transfers />) },
      { path: '/transfers/find', element: citizen(<FindVehicle />) },
      { path: '/history', element: citizen(<History />) },
      { path: '/notifications', element: <RequireRole roles={['citizen', 'inspector', 'admin']}><Notifications /></RequireRole> },
      {
        path: '/console',
        element: <RequireRole roles={['inspector', 'admin']}>{lazyPage(<ConsoleLayout />)}</RequireRole>,
        children: [
          { index: true, element: lazyPage(<Overview />) },
          { path: 'inspections', element: lazyPage(<Inspections />) },
          { path: 'inspections/:applicationId', element: lazyPage(<InspectionDetail />) },
          { path: 'transfers', element: lazyPage(<ConsoleTransfers />) },
          { path: 'vehicles', element: lazyPage(<ConsoleVehicles />) },
          { path: 'transactions', element: <RequireRole roles={['admin']}>{lazyPage(<Transactions />)}</RequireRole> },
          { path: 'tax', element: <RequireRole roles={['admin']}>{lazyPage(<TaxReports />)}</RequireRole> },
          { path: 'fraud', element: <RequireRole roles={['admin']}>{lazyPage(<FraudAlerts />)}</RequireRole> },
          { path: 'settings', element: <RequireRole roles={['admin']}>{lazyPage(<Settings />)}</RequireRole> },
          { path: 'users', element: <RequireRole roles={['admin']}>{lazyPage(<Users />)}</RequireRole> },
          { path: 'catalog', element: <RequireRole roles={['admin']}>{lazyPage(<Catalog />)}</RequireRole> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
