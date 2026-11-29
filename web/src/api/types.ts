import type { ApplicationStatus, TransferStateName, UserRole, VehicleClass, FuelType } from '@taxtron/shared';

export interface User {
  id: string;
  fullName: string;
  fatherName: string | null;
  cnic: string;
  email: string;
  phone: string | null;
  walletAddress: string;
  role: UserRole;
  isVerified?: boolean;
  createdAt: string;
  isActive?: boolean;
  lastLoginAt?: string | null;
}

export interface VehicleDetails {
  make: string;
  model: string;
  variant?: string | null;
  modelYear: number;
  engineCC: number;
  fuelType: FuelType;
  color: string;
  vehicleClass: VehicleClass;
  chassisNumber: string;
  engineNumber: string;
}

export interface Application {
  applicationId: string;
  inspectionId: string;
  status: ApplicationStatus;
  vehicle: VehicleDetails;
  source: 'catalog' | 'manual';
  appointment: { date: string; time: string };
  plate: string | null;
  inspectorNotes: string | null;
  totalFeePkr?: number | null;
  rejectionReason: string | null;
  approvalTxHash: string | null;
  approvedAt: string | null;
  tokenId: number | null;
  registrationTxHash: string | null;
  registeredAt: string | null;
  applicantWallet: string;
  createdAt: string;
  applicant?: { id: string; fullName: string; fatherName: string | null; cnic: string; email: string; phone: string | null };
}

export interface TaxPayment {
  year: number;
  amountPkr: number;
  amountWei: string;
  payer?: string;
  txHash: string;
  paidAt: string;
}

export interface HistoryEntry {
  kind: 'registered' | 'tax_paid' | 'transferred' | 'status_changed' | 'metadata_set';
  from?: string;
  to?: string;
  detail?: string;
  txHash: string;
  blockNumber: number;
  at: string;
}

export interface Vehicle {
  tokenId: number;
  plate: string;
  ownerWallet: string;
  make: string;
  model: string;
  modelYear: number;
  engineCC: number;
  vehicleClass: VehicleClass;
  status: 'Active' | 'Suspended' | 'None';
  statusReason: string | null;
  registeredYear: number;
  registeredAt: string;
  registrationTxHash: string;
  chassisNumber?: string | null;
  metadataUri: string | null;
  registrationNumber?: string;
  isVerified?: boolean;
  color?: string | null;
  fuelType?: string | null;
  taxPayments: TaxPayment[];
  history?: HistoryEntry[];
  taxPaidThisYear?: boolean;
  pendingTransfer?: { state: TransferStateName; toWallet: string } | null;
}

export interface TaxLine {
  year: number;
  amountPkr: number;
  amountWei: string;
}

export interface Transfer {
  id: string;
  tokenId: number;
  plate: string;
  fromWallet: string;
  fromName: string | null;
  toWallet: string;
  toName: string | null;
  state: TransferStateName;
  requestTxHash: string;
  approveTxHash: string | null;
  completeTxHash: string | null;
  cancelTxHash: string | null;
  requestedAt: string;
  settledAt: string | null;
}

export interface Pricing {
  currentYear: number;
  chainId: number;
  registryAddress: `0x${string}`;
  fees: {
    weiPerPkr: string;
    registrationFeePkr: number;
    registrationFeeWei: string;
    transferFeePkr: number;
    transferFeeWei: string;
  };
  schedule: {
    classes: Record<VehicleClass, { maxEngineCC: number | null; amountPkr: number }[]>;
    ageDiscounts: { olderThanYears: number; discountPercent: number }[];
  };
}

export interface CatalogLookup {
  vehicle: Omit<VehicleDetails, 'color'> & { color: string | null };
  alreadyRegistered: boolean;
}

export interface PreparedApproval {
  application: Application;
  transaction: {
    chainId: number;
    address: `0x${string}`;
    functionName: 'approveInspection';
    args: {
      inspectionId: `0x${string}`;
      applicant: `0x${string}`;
      spec: {
        make: string;
        model: string;
        plate: string;
        modelYear: number;
        engineCC: number;
        vehicleClass: number;
        chassisHash: `0x${string}`;
        engineHash: `0x${string}`;
      };
    };
  };
}

export interface AdminStats {
  year: number;
  applications: Partial<Record<ApplicationStatus, number>>;
  vehicles: number;
  citizens: number;
  activeTransfers: number;
  taxCollectedPkr: number;
  taxPaymentsThisYear: number;
  openFraudAlerts: number;
  compliancePercent: number;
  recentTransactions: TxRecord[];
  indexer: { enabled: boolean; running: boolean; lastBlock: number | null; headBlock: number | null; lagBlocks: number | null; lastError: string | null };
}

export interface Verification {
  verified: boolean;
  vehicle: {
    tokenId: number;
    plate: string;
    make: string;
    model: string;
    modelYear: number;
    vehicleClass: VehicleClass;
    status: string;
    registeredYear: number;
    owner: string;
    taxPaidThisYear: boolean;
    year: number;
  };
  registryAddress: string;
  chainId: number;
}

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface TxRecord {
  id: string;
  kind: string;
  txHash: string;
  blockNumber: number;
  at: string;
  tokenId: number | null;
  plate: string | null;
  fromWallet: string | null;
  toWallet: string | null;
  amountPkr: number | null;
  year: number | null;
  detail: string | null;
  fraudScore?: number | null;
}

export interface OwnerPeriod {
  ownerWallet: string;
  ownerName: string | null;
  startDate: string;
  endDate: string | null;
  current: boolean;
}

export interface VerifyResult {
  tokenId: number;
  verified: boolean;
  checkedAt: string;
  checks: { field: string; recorded: string; onChain: string; match: boolean }[];
}

export interface FraudAlertRow {
  id: string;
  kind: string;
  txHash: string;
  tokenId: number | null;
  plate: string | null;
  subjectWallet: string | null;
  score: number;
  level: 'low' | 'medium' | 'high';
  reasons: string[];
  engine: 'isolation-forest' | 'rules';
  status: 'open' | 'confirmed' | 'dismissed';
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  at: string;
}

export interface ComplianceReport {
  year: number;
  deadline: string;
  daysToDeadline: number;
  generatedAt: string;
  totals: { vehicles: number; paid: number; unpaid: number; compliancePercent: number; collectedPkr: number };
  byClass: { vehicleClass: string; vehicles: number; paid: number; collectedPkr: number }[];
  unpaid: { tokenId: number; plate: string; ownerName: string; ownerWallet: string; make: string; model: string; vehicleClass: string }[];
}

export interface TaxPaymentRow {
  tokenId: number;
  plate: string;
  ownerName?: string;
  vehicleClass: string;
  year: number;
  amountPkr: number;
  payer?: string;
  txHash: string;
  paidAt: string;
}

export interface CatalogRecord {
  chassisNumber: string;
  engineNumber: string;
  make: string;
  model: string;
  variant?: string;
  modelYear: number;
  engineCC: number;
  fuelType: string;
  color?: string;
  bodyType?: string;
  vehicleClass: string;
  basePrice?: number;
  taxRate?: number;
}

export type TransferRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

interface TransferRequestBase {
  id: string;
  tokenId: number;
  plate: string;
  make: string;
  model: string;
  modelYear: number;
  status: TransferRequestStatus;
  message: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** A buyer's request to me, as the owner. */
export interface IncomingTransferRequest extends TransferRequestBase {
  chassisNumber: string | null;
  buyer: { name: string; cnic: string; wallet: string };
}

/** A request I made, as the buyer. */
export interface OutgoingTransferRequest extends TransferRequestBase {
  owner: { name: string | null; wallet: string };
}

export type LookupState = 'yours' | 'unavailable' | 'in_transfer' | 'requested' | 'available';

export interface ChassisLookup {
  state: LookupState;
  reason?: string;
  requestId?: string;
  vehicle: {
    tokenId: number;
    plate: string;
    make: string;
    model: string;
    modelYear: number;
    vehicleClass: VehicleClass;
    color: string | null;
    chassisNumber: string;
    registeredYear: number;
    status: 'Active' | 'Suspended' | 'None';
    ownerName: string | null;
  };
}
