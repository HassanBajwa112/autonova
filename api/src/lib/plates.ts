import { PLATE_PATTERN, normalizePlate } from '@taxtron/shared';
import type { ChainService } from '../chain/service.ts';
import { Application } from '../models/Application.ts';
import { nextSequence } from '../models/Counter.ts';
import { conflict, badRequest } from './errors.ts';

const PER_SERIES = 9999;

/** 0 -> "AAA", 1 -> "AAB", ... 17575 -> "ZZZ". */
const seriesLetters = (index: number): string => {
  let n = index;
  let letters = '';
  for (let i = 0; i < 3; i += 1) {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26);
  }
  return letters;
};

/** The n-th plate in the national series: 1 -> "AAA-0001", 10000 -> "AAB-0001". */
export const plateForSequence = (sequence: number, prefix = ''): string => {
  const index = Math.floor((sequence - 1) / PER_SERIES);
  const number = ((sequence - 1) % PER_SERIES) + 1;
  const letters = prefix ? prefix + seriesLetters(index).slice(1) : seriesLetters(index);
  return `${letters}-${String(number).padStart(4, '0')}`;
};

const isFree = async (plate: string, chain: ChainService, exceptApplicationId?: string) => {
  const taken = await Application.exists({
    plate,
    ...(exceptApplicationId ? { applicationId: { $ne: exceptApplicationId } } : {}),
  });
  if (taken) return false;
  return chain.isPlateAvailable(plate);
};

/**
 * Reserve a plate for an application: the inspector's choice if given and free, otherwise the next
 * free plate in the series. The contract re-checks uniqueness when the approval is signed.
 */
export const choosePlate = async (
  chain: ChainService,
  applicationId: string,
  requested: string | undefined,
  prefix: string,
): Promise<string> => {
  if (requested) {
    const plate = normalizePlate(requested);
    if (!PLATE_PATTERN.test(plate)) throw badRequest('Plates look like ABC-1234 (2-4 letters, up to 4 digits).');
    if (!(await isFree(plate, chain, applicationId))) throw conflict(`Plate ${plate} is already taken.`);
    return plate;
  }
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const plate = plateForSequence(await nextSequence('plate'), prefix);
    if (await isFree(plate, chain, applicationId)) return plate;
  }
  throw conflict('Could not find a free plate. Enter one manually.');
};
