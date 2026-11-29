import { describe, expect, it } from 'vitest';
import { ContractFunctionRevertedError, UserRejectedRequestError, encodeErrorResult } from 'viem';
import { taxTronRegistryAbi } from '@taxtron/shared';
import { estimateAnnualTax, bandLabel } from '../lib/tax.ts';
import { describeTxError } from '../wallet/errors.ts';
import { trimEth, shortAddress } from '../components/ui/Values.tsx';
import type { Pricing } from '../api/types.ts';

// The contract's default schedule (contracts/src/TaxTronRegistry.sol).
const schedule: Pricing['schedule'] = {
  classes: {
    Motorcycle: [{ maxEngineCC: 125, amountPkr: 800 }, { maxEngineCC: 250, amountPkr: 1200 }, { maxEngineCC: null, amountPkr: 1600 }],
    Car: [
      { maxEngineCC: 1000, amountPkr: 3000 },
      { maxEngineCC: 1600, amountPkr: 4500 },
      { maxEngineCC: 2000, amountPkr: 6000 },
      { maxEngineCC: 3000, amountPkr: 9000 },
      { maxEngineCC: null, amountPkr: 12000 },
    ],
    SUV: [{ maxEngineCC: null, amountPkr: 8000 }],
    Commercial: [{ maxEngineCC: null, amountPkr: 12000 }],
  },
  ageDiscounts: [{ olderThanYears: 5, discountPercent: 20 }, { olderThanYears: 10, discountPercent: 30 }],
};

describe('tax estimate (must agree with the contract tests)', () => {
  it('matches the contract for the same vehicles', () => {
    expect(estimateAnnualTax(schedule, 'Car', 1799, 2023, 2026).total).toBe(6000); // contract: 6,000
    expect(estimateAnnualTax(schedule, 'Car', 1799, 2023, 2029).total).toBe(4800); // age 6: 20% off
    expect(estimateAnnualTax(schedule, 'Car', 1799, 2023, 2034).total).toBe(4200); // age 11: 30% off
    expect(estimateAnnualTax(schedule, 'Motorcycle', 125, 2023, 2026).total).toBe(800);
    expect(estimateAnnualTax(schedule, 'Car', 1600, 2021, 2026).total).toBe(4500); // band edge is inclusive
  });

  it('labels bands readably', () => {
    expect(bandLabel(1000, null)).toBe('Up to 1,000 cc');
    expect(bandLabel(1600, 1000)).toBe('1,001–1,600 cc');
    expect(bandLabel(null, 3000)).toBe('Above 3,000 cc');
    expect(bandLabel(null, null)).toBe('Any engine size');
  });
});

describe('transaction error messages', () => {
  it('explains a cancelled wallet prompt', () => {
    expect(describeTxError(new UserRejectedRequestError(new Error('User rejected')))).toBe('You cancelled the request in your wallet.');
  });

  it('turns contract custom errors into plain language', () => {
    const data = encodeErrorResult({ abi: taxTronRegistryAbi, errorName: 'OutstandingTax' });
    const error = new ContractFunctionRevertedError({ abi: taxTronRegistryAbi, data, functionName: 'requestTransfer' });
    expect(describeTxError(error)).toBe('All tax must be paid before the vehicle can be transferred.');
  });

  it('covers every custom error the contract can raise', () => {
    const contractErrors = taxTronRegistryAbi.filter((item) => item.type === 'error').map((item) => item.name);
    const unexplained = contractErrors.filter((name) => {
      const data = encodeErrorResult({ abi: taxTronRegistryAbi, errorName: name as never, args: (taxTronRegistryAbi.find((i) => i.type === 'error' && i.name === name) as unknown as { inputs: { type: string }[] }).inputs.map((input) => (input.type === 'address' ? '0x0000000000000000000000000000000000000001' : input.type.startsWith('uint') ? 1n : input.type === 'bytes32' ? `0x${'00'.repeat(32)}` : '0x')) as never });
      return describeTxError(new ContractFunctionRevertedError({ abi: taxTronRegistryAbi, data, functionName: 'x' })).includes('rejected by the contract');
    });
    // OpenZeppelin internals that callers can never trigger through AutoNova's functions.
    const internal = ['AccessControlBadConfirmation', 'AccessControlEnforcedDefaultAdminDelay', 'AccessControlEnforcedDefaultAdminRules', 'AccessControlInvalidDefaultAdmin', 'ERC721IncorrectOwner', 'ERC721InsufficientApproval', 'ERC721InvalidApprover', 'ERC721InvalidOperator', 'ERC721InvalidOwner', 'ERC721InvalidReceiver', 'ERC721InvalidSender', 'ERC721NonexistentToken', 'ExpectedPause', 'ReentrancyGuardReentrantCall', 'SafeCastOverflowedUintDowncast', 'EmptyField', 'InvalidEngineCC', 'InvalidModelYear', 'ZeroAddress', 'InvalidRate', 'InvalidStatus', 'VehicleNotFound', 'BandsNotAscending', 'DiscountTooLarge', 'EmptySchedule', 'LastBandMustBeOpenEnded'];
    expect(unexplained.filter((name) => !internal.includes(name))).toEqual([]);
  });
});

describe('formatting', () => {
  it('trims ETH and shortens addresses', () => {
    expect(trimEth('0.005000000000000000')).toBe('0.005');
    expect(trimEth('2.000000')).toBe('2');
    expect(shortAddress('0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1')).toBe('0x90F8…c9C1');
  });
});
