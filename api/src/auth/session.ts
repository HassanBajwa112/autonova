import type { CookieOptions, RequestHandler, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import type { UserRole } from '@taxtron/shared';
import type { Config } from '../config.ts';
import { findUserById, type User } from '../repos/users.ts';
import { forbidden, unauthorized } from '../lib/errors.ts';

export const SESSION_COOKIE = 'taxtron_session';
const ISSUER = 'taxtron-api';
const AUDIENCE = 'taxtron-web';

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
  }
}

export interface SessionTools {
  /** Sign the user in by setting an httpOnly session cookie. */
  startSession(res: Response, user: Pick<User, 'id' | 'role'>): Promise<void>;
  endSession(res: Response): void;
  /** Short-lived proof that the caller controls a wallet, used to finish registration. */
  signWalletProof(address: string): Promise<string>;
  verifyWalletProof(token: string): Promise<string>;
  /** Loads `req.user` from the session cookie when present and valid. Never rejects. */
  loadUser: RequestHandler;
}

export const createSessionTools = (config: Config): SessionTools => {
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.env === 'production',
    path: '/',
  };

  const sign = (claims: Record<string, unknown>, subject: string, ttl: string) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(ttl)
      .sign(config.jwtSecret);

  const verify = async (token: string) =>
    (await jwtVerify(token, config.jwtSecret, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] }))
      .payload;

  return {
    async startSession(res, user) {
      const token = await sign({ typ: 'session', role: user.role }, user.id, `${config.sessionHours}h`);
      res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: config.sessionHours * 3600 * 1000 });
    },

    endSession(res) {
      res.clearCookie(SESSION_COOKIE, cookieOptions);
    },

    signWalletProof: (address) => sign({ typ: 'wallet-proof' }, address.toLowerCase(), '15m'),

    async verifyWalletProof(token) {
      try {
        const payload = await verify(token);
        if (payload.typ !== 'wallet-proof' || !payload.sub) throw new Error('wrong token type');
        return payload.sub;
      } catch {
        throw unauthorized('Your wallet verification expired. Please connect your wallet again.');
      }
    },

    async loadUser(req, _res, next) {
      const token = req.cookies?.[SESSION_COOKIE];
      if (typeof token !== 'string') return next();
      try {
        const payload = await verify(token);
        if (payload.typ !== 'session' || !payload.sub) return next();
        // Re-read the user every request, so a deactivation or role change applies immediately
        // rather than when the token expires.
        const user = await findUserById(payload.sub);
        if (user?.isActive) req.user = user;
      } catch {
        // Invalid or expired token: treat as signed out.
      }
      next();
    },
  };
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  next(req.user ? undefined : unauthorized());
};

/** Allow only the given roles. The role comes from the database, never from the client. */
export const requireRole =
  (...roles: UserRole[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    next(roles.includes(req.user.role as UserRole) ? undefined : forbidden());
  };

export const isStaff = (role: string | undefined) => role === 'admin' || role === 'inspector';
