import { describe, expect, it } from 'vitest';
import { classForBodyType, maskCnic, maskName, normalizeCnic, normalizePlate, normalizeSerial } from '@taxtron/shared';
import { plateForSequence } from '../src/lib/plates.ts';
import { dateProblem, isValidSlot, todayInPakistan } from '../src/modules/appointments/slots.ts';
import { verifyPassword, hashPassword } from '../src/lib/password.ts';
import { loadConfig } from '../src/config.ts';

describe('shared identifier rules', () => {
  it('normalises plates so uniqueness checks cannot be bypassed', () => {
    expect(normalizePlate(' lea 1234 ')).toBe('LEA-1234');
    expect(normalizePlate('LEA_1234')).toBe('LEA-1234');
    expect(normalizePlate('lea--12*34')).toBe('LEA-1234');
    expect(normalizeSerial(' jhm fa1 ')).toBe('JHMFA1');
  });

  it('normalises and masks CNICs and names', () => {
    expect(normalizeCnic('3520212345678')).toBe('35202-1234567-8');
    expect(maskCnic('35202-1234567-8')).toBe('35202-*******-8');
    expect(maskName('Muhammad Ali Khan')).toBe('Muhammad A. K.');
  });

  it('maps body types to tax classes', () => {
    expect(classForBodyType('Hatchback')).toBe('Car');
    expect(classForBodyType('MUV')).toBe('SUV');
    expect(classForBodyType('scooter')).toBe('Motorcycle');
    expect(classForBodyType('Bus')).toBe('Commercial');
    expect(classForBodyType('Spaceship')).toBe('Car');
  });
});

describe('plate series', () => {
  it('counts AAA-0001 to AAA-9999, then AAB-0001', () => {
    expect(plateForSequence(1)).toBe('AAA-0001');
    expect(plateForSequence(9999)).toBe('AAA-9999');
    expect(plateForSequence(10_000)).toBe('AAB-0001');
    expect(plateForSequence(9999 * 26 + 1)).toBe('ABA-0001');
    expect(plateForSequence(1, 'I')).toBe('IAA-0001');
  });
});

describe('appointment calendar (Pakistan time)', () => {
  // 2026-06-15 is a Monday. 20:00 UTC is already Tuesday 01:00 in Pakistan.
  const mondayNoonUtc = new Date('2026-06-15T12:00:00Z');
  const lateMondayUtc = new Date('2026-06-15T20:00:00Z');

  it('uses the Pakistan date, not the server date', () => {
    expect(todayInPakistan(mondayNoonUtc)).toBe('2026-06-15');
    expect(todayInPakistan(lateMondayUtc)).toBe('2026-06-16');
  });

  it('allows tomorrow up to 30 days ahead, closed on Sundays', () => {
    expect(dateProblem('2026-06-15', mondayNoonUtc)).toMatch(/tomorrow/);
    expect(dateProblem('2026-06-16', mondayNoonUtc)).toBeNull();
    expect(dateProblem('2026-06-21', mondayNoonUtc)).toMatch(/Sunday/);
    expect(dateProblem('2026-07-16', mondayNoonUtc)).toMatch(/30 days/);
    expect(dateProblem('16/06/2026', mondayNoonUtc)).toMatch(/date like/);
    expect(isValidSlot('2026-06-16', '09:30', mondayNoonUtc)).toBe(true);
    expect(isValidSlot('2026-06-16', '13:00', mondayNoonUtc)).toBe(false);
  });
});

describe('staff passwords', () => {
  it('hashes with a random salt and verifies', async () => {
    const a = await hashPassword('a long staff password');
    const b = await hashPassword('a long staff password');
    expect(a).not.toBe(b);
    expect(await verifyPassword('a long staff password', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
    expect(await verifyPassword('anything', undefined)).toBe(false);
  });
});

describe('configuration', () => {
  it('refuses to start without a strong JWT secret', () => {
    expect(() => loadConfig({ NODE_ENV: 'test' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'short' })).toThrow(/at least 32/);
  });
});
