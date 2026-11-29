import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client.ts';
import type {
  AppNotification,
  AdminStats,
  Application,
  CatalogRecord,
  ComplianceReport,
  FraudAlertRow,
  OwnerPeriod,
  Pricing,
  TaxLine,
  TaxPayment,
  TaxPaymentRow,
  Transfer,
  IncomingTransferRequest,
  OutgoingTransferRequest,
  TxRecord,
  User,
  Vehicle,
  Verification,
} from './types.ts';

export const keys = {
  me: ['me'] as const,
  pricing: ['pricing'] as const,
  myApplications: ['applications', 'mine'] as const,
  application: (id: string) => ['applications', id] as const,
  myVehicles: ['vehicles', 'mine'] as const,
  vehicle: (tokenId: number) => ['vehicles', tokenId] as const,
  vehicleTax: (tokenId: number) => ['vehicles', tokenId, 'tax'] as const,
  myTransfers: ['transfers', 'mine'] as const,
  myTransferRequests: ['transfers', 'requests'] as const,
  calendar: ['appointments', 'calendar'] as const,
  slots: (date: string) => ['appointments', 'slots', date] as const,
  queue: (status?: string, q?: string) => ['staff', 'applications', status ?? 'all', q ?? ''] as const,
  transferQueue: (state?: string) => ['staff', 'transfers', state ?? 'all'] as const,
  stats: ['staff', 'stats'] as const,
  staffVehicles: (plate: string) => ['staff', 'vehicles', plate] as const,
  users: (role?: string, q?: string) => ['staff', 'users', role ?? 'all', q ?? ''] as const,
  verify: (plate: string) => ['verify', plate] as const,
  notifications: ['notifications'] as const,
  history: (type: string) => ['history', type] as const,
  ownership: (tokenId: number) => ['vehicles', tokenId, 'ownership'] as const,
  health: ['health'] as const,
};

/** The signed-in user, or null. A 401 just means "signed out". */
export const useMe = () =>
  useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return (await api.get<{ user: User }>('/auth/me')).user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });

export const usePricing = () =>
  useQuery({ queryKey: keys.pricing, queryFn: () => api.get<Pricing>('/public/pricing'), staleTime: 5 * 60_000 });

export const useMyApplications = () =>
  useQuery({ queryKey: keys.myApplications, queryFn: async () => (await api.get<{ applications: Application[] }>('/applications/mine')).applications });

export const useApplication = (id: string) =>
  useQuery({ queryKey: keys.application(id), queryFn: async () => (await api.get<{ application: Application }>(`/applications/${id}`)).application });

export const useMyVehicles = () =>
  useQuery({ queryKey: keys.myVehicles, queryFn: () => api.get<{ currentYear: number; vehicles: Vehicle[] }>('/vehicles/mine') });

export const useVehicle = (tokenId: number) =>
  useQuery({
    queryKey: keys.vehicle(tokenId),
    queryFn: () => api.get<{ vehicle: Vehicle; pendingTransfer: { state: string; toWallet: string; requestedAt: string } | null }>(`/vehicles/${tokenId}`),
  });

export const useVehicleTax = (tokenId: number) =>
  useQuery({
    queryKey: keys.vehicleTax(tokenId),
    queryFn: () => api.get<{ currentYear: number; outstanding: TaxLine[]; paid: TaxPayment[] }>(`/vehicles/${tokenId}/tax`),
  });

export const useMyTransfers = () =>
  useQuery({ queryKey: keys.myTransfers, queryFn: () => api.get<{ outgoing: Transfer[]; incoming: Transfer[] }>('/transfers/mine') });

export const useCalendar = () =>
  useQuery({
    queryKey: keys.calendar,
    queryFn: () => api.get<{ from: string; to: string; openWeekdays: number[]; times: string[] }>('/appointments/calendar'),
    staleTime: 10 * 60_000,
  });

export const useSlots = (date: string | undefined) =>
  useQuery({
    queryKey: keys.slots(date ?? ''),
    queryFn: () => api.get<{ date: string; slots: { time: string; available: boolean }[] }>(`/appointments/slots?date=${date}`),
    enabled: Boolean(date),
  });

export const useApplicationQueue = (status?: string, q?: string) =>
  useQuery({
    queryKey: keys.queue(status, q),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (q) params.set('q', q);
      return (await api.get<{ applications: Application[] }>(`/applications?${params}`)).applications;
    },
  });

export const useMyTransferRequests = () =>
  useQuery({
    queryKey: keys.myTransferRequests,
    queryFn: () => api.get<{ incoming: IncomingTransferRequest[]; outgoing: OutgoingTransferRequest[] }>('/transfer-requests/mine'),
  });

export const useTransferQueue = (state?: string) =>
  useQuery({
    queryKey: keys.transferQueue(state),
    queryFn: async () => (await api.get<{ transfers: Transfer[] }>(`/transfers${state ? `?state=${state}` : ''}`)).transfers,
  });

export const useAdminStats = () =>
  useQuery({ queryKey: keys.stats, queryFn: () => api.get<AdminStats>('/admin/stats'), refetchInterval: 15_000 });

export const useStaffVehicles = (plate: string) =>
  useQuery({
    queryKey: keys.staffVehicles(plate),
    queryFn: async () => (await api.get<{ vehicles: Vehicle[] }>(`/vehicles${plate ? `?plate=${encodeURIComponent(plate)}` : ''}`)).vehicles,
  });

export const useUsers = (role?: string, q?: string) =>
  useQuery({
    queryKey: keys.users(role, q),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (role) params.set('role', role);
      if (q) params.set('q', q);
      return (await api.get<{ users: User[] }>(`/admin/users?${params}`)).users;
    },
  });

export const useVerification = (plate: string | undefined) =>
  useQuery({
    queryKey: keys.verify(plate ?? ''),
    queryFn: () => api.get<Verification>(`/public/verify/${encodeURIComponent(plate!)}`),
    enabled: Boolean(plate),
    retry: false,
  });

/**
 * After a transaction confirms, the API learns about it from the chain indexer a moment later.
 * Poll `check` until it returns true, so the UI only says "done" once the record really exists.
 */
export const waitForIndexer = async (check: () => Promise<boolean>, timeoutMs = 20_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check().catch(() => false)) return true;
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  return false;
};

export const refreshAfterChainChange = (client: QueryClient) =>
  Promise.all([
    client.invalidateQueries({ queryKey: ['applications'] }),
    client.invalidateQueries({ queryKey: ['vehicles'] }),
    client.invalidateQueries({ queryKey: ['transfers'] }),
    client.invalidateQueries({ queryKey: ['staff'] }),
    client.invalidateQueries({ queryKey: ['notifications'] }),
    client.invalidateQueries({ queryKey: ['history'] }),
  ]);

export const useNotifications = (enabled = true) =>
  useQuery({
    queryKey: keys.notifications,
    queryFn: () => api.get<{ unread: number; notifications: AppNotification[] }>('/notifications'),
    enabled,
    refetchInterval: 30_000,
  });

export const useHistory = (type: 'all' | 'tax' | 'ownership') =>
  useQuery({
    queryKey: keys.history(type),
    queryFn: () => api.get<{ total: number; transactions: TxRecord[] }>(`/history/mine?type=${type}`),
  });

export const useOwnershipHistory = (tokenId: number) =>
  useQuery({
    queryKey: keys.ownership(tokenId),
    queryFn: async () => (await api.get<{ owners: OwnerPeriod[] }>(`/vehicles/${tokenId}/ownership-history`)).owners,
  });

/** Is the blockchain reachable? Polled so the app can warn people before they try to pay. */
export const useHealth = () =>
  useQuery({
    queryKey: keys.health,
    queryFn: () => api.get<{ ok: boolean; db: boolean; chain: boolean }>('/health'),
    refetchInterval: 20_000,
    retry: false,
    staleTime: 10_000,
  });

export const useAdminTransactions = (kind: string, q: string, flagged: boolean) =>
  useQuery({
    queryKey: ['staff', 'transactions', kind, q, flagged] as const,
    queryFn: () => {
      const params = new URLSearchParams({ limit: '100' });
      if (kind) params.set('kind', kind);
      if (q) params.set('q', q);
      if (flagged) params.set('flagged', 'true');
      return api.get<{ total: number; transactions: TxRecord[] }>(`/admin/transactions?${params}`);
    },
    refetchInterval: 15_000,
  });

export const useTaxPayments = (year: number | undefined, q: string) =>
  useQuery({
    queryKey: ['staff', 'tax-payments', year ?? 'all', q] as const,
    queryFn: () => {
      const params = new URLSearchParams({ limit: '100' });
      if (year) params.set('year', String(year));
      if (q) params.set('q', q);
      return api.get<{ total: number; totalPkr: number; payments: TaxPaymentRow[] }>(`/admin/tax-payments?${params}`);
    },
  });

export const useComplianceReport = (year: number | undefined) =>
  useQuery({
    queryKey: ['staff', 'compliance', year ?? 'current'] as const,
    queryFn: () => api.get<ComplianceReport>(`/admin/reports/tax-compliance${year ? `?year=${year}` : ''}`),
  });

export const useFraudAlerts = (status: string) =>
  useQuery({
    queryKey: ['staff', 'fraud', status] as const,
    queryFn: () => api.get<{ counts: Partial<Record<'open' | 'confirmed' | 'dismissed', number>>; modelAvailable: boolean; alerts: FraudAlertRow[] }>(`/admin/fraud-alerts${status ? `?status=${status}` : ''}`),
    refetchInterval: 15_000,
  });

export const useCatalog = (q: string) =>
  useQuery({
    queryKey: ['staff', 'catalog', q] as const,
    queryFn: () => api.get<{ total: number; vehicles: CatalogRecord[] }>(`/admin/catalog?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  });
