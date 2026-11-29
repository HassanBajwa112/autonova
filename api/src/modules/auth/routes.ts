import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getAddress, isAddress, verifyMessage, type Hex } from 'viem';
import { CNIC_PATTERN, LOGIN_ERROR_MESSAGE, PASSWORD_HINT, PASSWORD_PATTERN, PHONE_PATTERN, buildSignInMessage, normalizeCnic } from '@taxtron/shared';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { conflict, unauthorized } from '../../lib/errors.ts';
import { hashPassword, verifyPassword } from '../../lib/password.ts';
import { requireAuth } from '../../auth/session.ts';
import { Nonce } from '../../models/Nonce.ts';
import { User, toSelf } from '../../models/User.ts';
import { authLimiter } from '../../lib/rateLimit.ts';

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), 'Enter a valid wallet address.')
  .transform((value) => getAddress(value));

export const authRouter = ({ config, sessions }: AppDeps) => {
  const router = Router();
  const origin = new URL(config.webOrigin);

  const messageFor = (wallet: string, nonce: string, issuedAt: string) =>
    buildSignInMessage({
      domain: origin.host,
      address: wallet,
      uri: origin.origin,
      chainId: config.deployment?.chainId ?? 31337,
      nonce,
      issuedAt,
    });

  /** Step 1 of wallet sign-in: get a one-time message to sign. */
  router.get('/nonce', authLimiter, validate({ query: z.object({ address }) }), async (req, res) => {
    const wallet: string = req.valid.query.address;
    const nonce = randomBytes(16).toString('hex');
    const issuedAt = new Date().toISOString();
    await Nonce.create({ address: wallet, nonce, issuedAt });
    res.json({ message: messageFor(wallet, nonce, issuedAt) });
  });

  /**
   * Step 2: send the signature. Existing citizens are signed in. New wallets get a short-lived
   * `walletProof` to finish registration with, so they do not have to sign twice.
   */
  router.post(
    '/wallet',
    authLimiter,
    validate({ body: z.object({ address, signature: z.string().regex(/^0x[0-9a-fA-F]+$/) }) }),
    async (req, res) => {
      const { address: wallet, signature } = req.valid.body as { address: string; signature: Hex };
      const pending = await Nonce.find({ address: wallet }).sort({ createdAt: -1 }).limit(5);

      let matched: (typeof pending)[number] | undefined;
      for (const candidate of pending) {
        const ok = await verifyMessage({
          address: wallet as Hex,
          message: messageFor(wallet, candidate.nonce, candidate.issuedAt),
          signature,
        }).catch(() => false);
        if (ok) {
          matched = candidate;
          break;
        }
      }
      if (!matched) throw unauthorized('The signature could not be verified. Please try signing in again.');
      await Nonce.deleteMany({ address: wallet }); // single use

      const user = await User.findOne({ walletAddress: wallet.toLowerCase() });
      if (user && !user.isActive) throw unauthorized('This account has been deactivated.');
      if (!user) {
        res.json({ registered: false, walletProof: await sessions.signWalletProof(wallet) });
        return;
      }
      user.lastLoginAt = new Date();
      await user.save();
      await sessions.startSession(res, user);
      res.json({ registered: true, user: toSelf(user) });
    },
  );

  router.post(
    '/register',
    authLimiter,
    validate({
      body: z.object({
        walletProof: z.string().min(1),
        fullName: z.string().trim().min(3, 'Enter your full name.').max(100),
        fatherName: z.string().trim().min(3, "Enter your father's name.").max(100),
        cnic: z
          .string()
          .transform(normalizeCnic)
          .refine((v) => CNIC_PATTERN.test(v), 'CNIC must look like 35202-1234567-8.'),
        email: z.email('Enter a valid email address.').transform((v) => v.toLowerCase()),
        phone: z
          .string()
          .trim()
          .refine((v) => PHONE_PATTERN.test(v), 'Phone must look like +92-300-1234567.'),
        password: z.string().regex(PASSWORD_PATTERN, PASSWORD_HINT),
      }),
    }),
    async (req, res) => {
      const { walletProof, password, ...profile } = req.valid.body;
      const walletAddress = await sessions.verifyWalletProof(walletProof);

      const clash = await User.findOne({
        $or: [{ walletAddress }, { cnic: profile.cnic }, { email: profile.email }],
      }).lean();
      if (clash) {
        if (clash.walletAddress === walletAddress) throw conflict('This wallet already has an account.');
        if (clash.cnic === profile.cnic) throw conflict('An account with this CNIC already exists.');
        throw conflict('An account with this email already exists.');
      }

      const user = await User.create({ ...profile, walletAddress, role: 'citizen', passwordHash: await hashPassword(password) });
      await sessions.startSession(res, user);
      res.status(201).json({ user: toSelf(user) });
    },
  );

  /**
   * SRS 4.6.1: users and admins sign in with email and password. Whatever the reason for a failed
   * attempt (unknown email, wrong password, deactivated account) the answer is the same.
   */
  router.post(
    '/login',
    authLimiter,
    validate({ body: z.object({ email: z.email(), password: z.string().min(1).max(200) }) }),
    async (req, res) => {
      const { email, password } = req.valid.body as { email: string; password: string };
      const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
      const ok = await verifyPassword(password, user?.passwordHash);
      if (!user || !ok || !user.isActive) throw unauthorized(LOGIN_ERROR_MESSAGE);
      user.lastLoginAt = new Date();
      await user.save();
      await sessions.startSession(res, user);
      res.json({ user: toSelf(user) });
    },
  );

  router.post('/logout', (_req, res) => {
    sessions.endSession(res);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: toSelf(req.user!) });
  });

  return router;
};
