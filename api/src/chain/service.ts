import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { taxTronRegistryAbi, VEHICLE_CLASSES, type VehicleClass } from '@taxtron/shared';
import type { Config } from '../config.ts';
import { unavailable } from '../lib/errors.ts';

export interface TaxLine {
  year: number;
  amountPkr: number;
  amountWei: string;
}

export interface FeeSchedule {
  weiPerPkr: string;
  registrationFeePkr: number;
  registrationFeeWei: string;
  transferFeePkr: number;
  transferFeeWei: string;
}

export interface TaxSchedule {
  classes: Record<VehicleClass, { maxEngineCC: number | null; amountPkr: number }[]>;
  ageDiscounts: { olderThanYears: number; discountPercent: number }[];
}

export interface OnChainVehicle {
  plate: string;
  make: string;
  model: string;
  modelYear: number;
  engineCC: number;
  vehicleClass: VehicleClass;
  inspectionId: Hex;
  registeredYear: number;
  registeredAt: Date;
  status: 'None' | 'Active' | 'Suspended';
  owner: Address;
}

/** Everything the API needs from the blockchain. Tests replace it with a fake. */
export interface ChainService {
  readonly chainId: number;
  readonly registryAddress: Address | undefined;
  readonly deployBlock: bigint;
  readonly publicClient: PublicClient | undefined;
  isConfigured(): boolean;
  currentYear(): Promise<number>;
  fees(): Promise<FeeSchedule>;
  taxSchedule(): Promise<TaxSchedule>;
  isPlateAvailable(plate: string): Promise<boolean>;
  isChassisAvailable(chassisHash: Hex): Promise<boolean>;
  outstandingTax(tokenId: number): Promise<TaxLine[]>;
  readVehicle(tokenId: number): Promise<OnChainVehicle>;
  tokenURI(tokenId: number): Promise<string>;
  /** Attach certificate metadata. Needs the registrar wallet (REGISTRAR_PRIVATE_KEY). */
  setTokenURI(tokenId: number, uri: string): Promise<Hex>;
  canWriteMetadata(): boolean;
}

const STATUS = ['None', 'Active', 'Suspended'] as const;

export const createChainService = (config: Config): ChainService => {
  const deployment = config.deployment;
  const chain = defineChain({
    id: deployment?.chainId ?? 31337,
    name: 'AutoNova Local',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) }) as PublicClient;
  const registrar = config.registrarPrivateKey
    ? createWalletClient({ chain, transport: http(config.rpcUrl), account: privateKeyToAccount(config.registrarPrivateKey) })
    : undefined;

  const address = (): Address => {
    if (!deployment) {
      throw unavailable('The blockchain contract is not deployed yet. Run `npm run deploy:local`.');
    }
    return deployment.registryAddress;
  };

  const read = <T>(functionName: string, args: readonly unknown[] = []): Promise<T> =>
    publicClient.readContract({ address: address(), abi: taxTronRegistryAbi, functionName, args } as never) as Promise<T>;

  const service: ChainService = {
    chainId: chain.id,
    registryAddress: deployment?.registryAddress,
    deployBlock: deployment?.deployBlock ?? 0n,
    publicClient,
    isConfigured: () => deployment !== undefined,
    canWriteMetadata: () => registrar !== undefined,

    currentYear: async () => Number(await read<number>('currentYear')),

    fees: async () => {
      const [weiPerPkr, registrationFeePkr, transferFeePkr] = await Promise.all([
        read<bigint>('weiPerPkr'),
        read<bigint>('registrationFeePkr'),
        read<bigint>('transferFeePkr'),
      ]);
      return {
        weiPerPkr: weiPerPkr.toString(),
        registrationFeePkr: Number(registrationFeePkr),
        registrationFeeWei: (registrationFeePkr * weiPerPkr).toString(),
        transferFeePkr: Number(transferFeePkr),
        transferFeeWei: (transferFeePkr * weiPerPkr).toString(),
      };
    },

    taxSchedule: async () => {
      const bands = await Promise.all(
        VEHICLE_CLASSES.map((_, index) =>
          read<readonly { maxEngineCC: number; amountPkr: bigint }[]>('getTaxBands', [index]),
        ),
      );
      const discounts = await read<readonly { olderThanYears: number; discountBps: number }[]>('getAgeDiscounts');
      const classes = Object.fromEntries(
        VEHICLE_CLASSES.map((name, index) => [
          name,
          (bands[index] ?? []).map((band) => ({
            maxEngineCC: band.maxEngineCC === 0xffffffff ? null : Number(band.maxEngineCC),
            amountPkr: Number(band.amountPkr),
          })),
        ]),
      ) as TaxSchedule['classes'];
      return {
        classes,
        ageDiscounts: discounts.map((d) => ({
          olderThanYears: Number(d.olderThanYears),
          discountPercent: Number(d.discountBps) / 100,
        })),
      };
    },

    isPlateAvailable: (plate) => read<boolean>('isPlateAvailable', [plate]),
    isChassisAvailable: (chassisHash) => read<boolean>('isChassisAvailable', [chassisHash]),

    outstandingTax: async (tokenId) => {
      const years = await read<readonly number[]>('outstandingTaxYears', [BigInt(tokenId)]);
      return Promise.all(
        years.map(async (year) => {
          const amountPkr = await read<bigint>('annualTaxPkr', [BigInt(tokenId), year]);
          const amountWei = await read<bigint>('quoteTaxWei', [BigInt(tokenId), year]);
          return { year: Number(year), amountPkr: Number(amountPkr), amountWei: amountWei.toString() };
        }),
      );
    },

    readVehicle: async (tokenId) => {
      const [vehicle, owner] = await Promise.all([
        read<{
          spec: { make: string; model: string; plate: string; modelYear: number; engineCC: number; vehicleClass: number };
          inspectionId: Hex;
          registeredYear: number;
          registeredAt: bigint;
          status: number;
        }>('getVehicle', [BigInt(tokenId)]),
        read<Address>('ownerOf', [BigInt(tokenId)]),
      ]);
      return {
        plate: vehicle.spec.plate,
        make: vehicle.spec.make,
        model: vehicle.spec.model,
        modelYear: Number(vehicle.spec.modelYear),
        engineCC: Number(vehicle.spec.engineCC),
        vehicleClass: VEHICLE_CLASSES[vehicle.spec.vehicleClass] ?? 'Car',
        inspectionId: vehicle.inspectionId,
        registeredYear: Number(vehicle.registeredYear),
        registeredAt: new Date(Number(vehicle.registeredAt) * 1000),
        status: STATUS[vehicle.status] ?? 'None',
        owner,
      };
    },

    tokenURI: (tokenId) => read<string>('tokenURI', [BigInt(tokenId)]),

    setTokenURI: async (tokenId, uri) => {
      if (!registrar) throw unavailable('REGISTRAR_PRIVATE_KEY is not configured.');
      const hash = await registrar.writeContract({
        address: address(),
        abi: taxTronRegistryAbi,
        functionName: 'setTokenURI',
        args: [BigInt(tokenId), uri],
      });
      await publicClient.waitForTransactionReceipt({ hash });
      return hash;
    },
  };
  return service;
};
