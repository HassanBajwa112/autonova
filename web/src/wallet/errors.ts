import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem';

/** Plain-language explanations for the contract's custom errors. */
const CONTRACT_ERRORS: Record<string, string> = {
  NotApplicant: 'This approval belongs to a different wallet. Switch MetaMask to the wallet you applied with.',
  ApprovalNotFound: 'This application has not been approved on the blockchain yet.',
  ApprovalAlreadyUsed: 'The registration fee for this application has already been paid.',
  AlreadyApproved: 'This application is already approved.',
  PlateUnavailable: 'That number plate is already taken. Choose another.',
  ChassisUnavailable: 'A vehicle with this chassis number is already registered.',
  InsufficientPayment: 'The payment was less than the amount due.',
  NotVehicleOwner: 'Only the vehicle owner can do this. Check which wallet MetaMask is using.',
  VehicleNotActive: 'This vehicle is suspended, so it cannot be transferred.',
  OutstandingTax: 'All tax must be paid before the vehicle can be transferred.',
  TaxAlreadyPaid: 'Tax for this year has already been paid.',
  TaxYearOutOfRange: 'Tax can only be paid for years from registration up to this year.',
  InvalidRecipient: 'You cannot transfer a vehicle to yourself.',
  TransferAlreadyPending: 'A transfer for this vehicle is already in progress.',
  NoPendingTransfer: 'There is no pending transfer for this vehicle.',
  TransferNotApproved: 'An administrator still needs to approve this transfer.',
  NotTransferRecipient: 'This transfer is for a different wallet.',
  NotAuthorized: 'Only the owner or an administrator can cancel this transfer.',
  Soulbound: 'Certificates can only change hands through the official transfer process.',
  AccessControlUnauthorizedAccount: 'This wallet does not have permission for this action. Switch MetaMask to your staff wallet.',
  EnforcedPause: 'AutoNova is temporarily paused by the administrator. Please try again later.',
  PaymentFailed: 'The treasury could not receive the payment. Please contact support.',
};

/** Turn wallet and contract errors into a sentence a citizen can act on. */
export const describeTxError = (error: unknown): string => {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return 'You cancelled the request in your wallet.';
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      const name = reverted.data?.errorName;
      if (name && CONTRACT_ERRORS[name]) return CONTRACT_ERRORS[name];
      if (name) return `The transaction was rejected by the contract (${name}).`;
    }
    const text = `${error.shortMessage} ${error.details ?? ''}`.toLowerCase();
    if (text.includes('insufficient funds')) return 'This wallet does not have enough ETH to pay for this.';
    if (text.includes('nonce')) return 'Your wallet is out of sync with the local chain. In MetaMask, open Settings → Advanced → Clear activity tab data, then try again.';
    if (text.includes('fetch') || text.includes('http request failed')) return 'Could not reach the blockchain. Is the local chain running?';
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : 'The transaction failed.';
};
