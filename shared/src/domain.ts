import { keccak256, toBytes, type Hex } from 'viem';

// ---------------------------------------------------------------------------------------------
// Vehicle classes: must match `TaxTronRegistry.VehicleClass` (same order, same numbers).
// ---------------------------------------------------------------------------------------------

export const VEHICLE_CLASSES = ['Motorcycle', 'Car', 'SUV', 'Commercial'] as const;
export type VehicleClass = (typeof VEHICLE_CLASSES)[number];

export const vehicleClassIndex = (vehicleClass: VehicleClass): number => VEHICLE_CLASSES.indexOf(vehicleClass);
export const vehicleClassFromIndex = (index: number): VehicleClass => {
  const value = VEHICLE_CLASSES[index];
  if (!value) throw new Error(`Unknown vehicle class index ${index}`);
  return value;
};

/** Maps the body types used by the original app and the vehicle catalog to a tax class. */
const BODY_TYPE_TO_CLASS: Record<string, VehicleClass> = {
  car: 'Car',
  sedan: 'Car',
  hatchback: 'Car',
  coupe: 'Car',
  suv: 'SUV',
  muv: 'SUV',
  jeep: 'SUV',
  motorcycle: 'Motorcycle',
  motorbike: 'Motorcycle',
  bike: 'Motorcycle',
  scooter: 'Motorcycle',
  rickshaw: 'Motorcycle',
  van: 'Commercial',
  bus: 'Commercial',
  truck: 'Commercial',
  pickup: 'Commercial',
};

export const classForBodyType = (bodyType: string): VehicleClass =>
  BODY_TYPE_TO_CLASS[bodyType.trim().toLowerCase()] ?? 'Car';

export const FUEL_TYPES = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'Other'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

// ---------------------------------------------------------------------------------------------
// Statuses: must match `TaxTronRegistry.VehicleStatus` and `TransferState`.
// ---------------------------------------------------------------------------------------------

export const VEHICLE_STATUSES = ['None', 'Active', 'Suspended'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const APPLICATION_STATUSES = ['submitted', 'approved', 'rejected', 'registered'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const TRANSFER_STATES = ['requested', 'approved', 'completed', 'cancelled'] as const;
export type TransferStateName = (typeof TRANSFER_STATES)[number];

export const USER_ROLES = ['citizen', 'inspector', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

// ---------------------------------------------------------------------------------------------
// Identifier rules. The contract hashes plates and chassis numbers exactly as given, so every
// caller must normalise first or uniqueness checks can be bypassed ("lea-1234" vs "LEA-1234").
// ---------------------------------------------------------------------------------------------

export const CNIC_PATTERN = /^\d{5}-\d{7}-\d$/;
export const PHONE_PATTERN = /^\+?92-?3\d{2}-?\d{7}$/;
export const PLATE_PATTERN = /^[A-Z]{2,4}-\d{1,4}$/;

/** "lea 1234" / "LEA_1234" / " lea-1234 " -> "LEA-1234" */
export const normalizePlate = (plate: string): string =>
  plate
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-');

/** Chassis (VIN) and engine numbers: upper case, no spaces. */
export const normalizeSerial = (serial: string): string => serial.trim().toUpperCase().replace(/\s+/g, '');

/** "3520212345678" or "35202-1234567-8" -> "35202-1234567-8" */
export const normalizeCnic = (cnic: string): string => {
  const digits = cnic.replace(/\D/g, '');
  return digits.length === 13 ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}` : cnic.trim();
};

export const serialHash = (serial: string): Hex => keccak256(toBytes(normalizeSerial(serial)));

/** On-chain inspection ID for an off-chain application ID. */
export const inspectionIdFor = (applicationId: string): Hex => keccak256(toBytes(applicationId));

/** "35202-1234567-8" -> "35202-*******-8" for display to other citizens. */
export const maskCnic = (cnic: string): string => cnic.replace(/^(\d{5})-\d{7}-(\d)$/, '$1-*******-$2');

/** "Muhammad Ali Khan" -> "Muhammad A. K." */
export const maskName = (fullName: string): string => {
  const [first, ...rest] = fullName.trim().split(/\s+/);
  return [first, ...rest.map((part) => `${part.charAt(0).toUpperCase()}.`)].join(' ');
};

// ---------------------------------------------------------------------------------------------
// Money. The contract prices everything in PKR and converts with `weiPerPkr`.
// ---------------------------------------------------------------------------------------------

export const formatPkr = (amount: number | bigint): string => `PKR ${Number(amount).toLocaleString('en-PK')}`;

// ---------------------------------------------------------------------------------------------
// Wallet sign-in message (a minimal EIP-4361 / "Sign-In with Ethereum" message).
// ---------------------------------------------------------------------------------------------

export interface SignInMessageInput {
  domain: string;
  address: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
}

export const buildSignInMessage = ({ domain, address, uri, chainId, nonce, issuedAt }: SignInMessageInput) =>
  [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    'Sign in to TaxTron. This request will not trigger a blockchain transaction or cost any fees.',
    '',
    `URI: ${uri}`,
    'Version: 1',
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');

// ---------------------------------------------------------------------------------------------
// Passwords (SRS 4.6.1 / 4.6.2: users and admins log in with email and password).
// ---------------------------------------------------------------------------------------------

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).{8,200}$/;
export const PASSWORD_HINT = 'At least 8 characters, with a letter and a number.';
/** The exact message the SRS requires after a failed login (use case 4.6.1, step 4-A). */
export const LOGIN_ERROR_MESSAGE = 'Incorrect email or password.';

// ---------------------------------------------------------------------------------------------
// Tax deadlines (SRS 4.1: notifications for tax deadlines).
// Annual tax for a calendar year is due by 31 December of that year.
// ---------------------------------------------------------------------------------------------

/** Days before the deadline at which reminders are sent (0 = on the day). */
export const TAX_REMINDER_DAYS = [60, 30, 7, 0] as const;

export const taxDeadline = (year: number): string => `${year}-12-31`;

/** Whole days from `today` (YYYY-MM-DD) to the deadline of `year`; negative once overdue. */
export const daysUntilTaxDeadline = (year: number, today: string): number =>
  Math.round((Date.parse(`${taxDeadline(year)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

// ---------------------------------------------------------------------------------------------
// Notifications, transaction log and fraud detection.
// ---------------------------------------------------------------------------------------------

export const NOTIFICATION_KINDS = [
  'tax_due',
  'tax_overdue',
  'tax_paid',
  'inspection_approved',
  'vehicle_registered',
  'transfer_requested',
  'transfer_approved',
  'transfer_completed',
  'transfer_cancelled',
  'vehicle_status',
  'fraud_alert',
  'transfer_request_received',
  'transfer_request_accepted',
  'transfer_request_rejected',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const TRANSACTION_KINDS = [
  'inspection_approved',
  'inspection_revoked',
  'vehicle_registered',
  'tax_paid',
  'transfer_requested',
  'transfer_approved',
  'transfer_cancelled',
  'transfer_completed',
  'vehicle_status',
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export const FRAUD_LEVELS = ['low', 'medium', 'high'] as const;
export type FraudLevel = (typeof FRAUD_LEVELS)[number];
export const FRAUD_ALERT_STATUSES = ['open', 'confirmed', 'dismissed'] as const;
export type FraudAlertStatus = (typeof FRAUD_ALERT_STATUSES)[number];
/** A transaction scoring at or above this is flagged for admin review. */
export const FRAUD_FLAG_THRESHOLD = 0.6;
export const fraudLevel = (score: number): FraudLevel => (score >= 0.8 ? 'high' : score >= FRAUD_FLAG_THRESHOLD ? 'medium' : 'low');

/** The numeric features the fraud model sees for every transaction. */
export interface FraudFeatures {
  /** Age of the acting account, in days. */
  account_age_days: number;
  /** Transactions by the acting wallet in the last 24 hours (including this one). */
  events_24h: number;
  /** ...and in the last 7 days. */
  events_7d: number;
  /** Hours since the vehicle was registered (0 for the registration itself). */
  vehicle_age_hours: number;
  /** Ownership transfers of this vehicle in the last 30 days (including this one). */
  vehicle_transfers_30d: number;
  /** Age in days of the other party's account (buyer for a transfer; the applicant for a registration). */
  counterparty_age_days: number;
  /** 1 when the transaction happened between 00:00 and 05:00 Pakistan time. */
  off_hours: 0 | 1;
}

export const FRAUD_FEATURE_NAMES: (keyof FraudFeatures)[] = [
  'account_age_days',
  'events_24h',
  'events_7d',
  'vehicle_age_hours',
  'vehicle_transfers_30d',
  'counterparty_age_days',
  'off_hours',
];

export interface FraudScore {
  /** 0 (normal) to 1 (very suspicious). */
  score: number;
  level: FraudLevel;
  flagged: boolean;
  /** Plain-language reasons shown to the admin. */
  reasons: string[];
  /** Which engine produced the score. */
  engine: 'isolation-forest' | 'rules';
}
