import { rateLimit } from 'express-rate-limit';

const isTest = process.env.NODE_ENV === 'test';
/** Production keeps the strict limits; local development allows far more so test suites can run. */
const relaxed = process.env.NODE_ENV !== 'production';

const limiter = (windowMinutes: number, limit: number, message: string) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: isTest ? 10_000 : relaxed ? limit * 20 : limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message } },
  });

/** Sign-in and registration: slows down password guessing and nonce flooding. */
export const authLimiter = limiter(15, 30, 'Too many sign-in attempts. Please wait a few minutes.');

/** The AI assistant costs money per message. */
export const chatLimiter = limiter(10, 20, 'You are sending messages too quickly. Please wait a moment.');

export const apiLimiter = limiter(1, 300, 'Too many requests. Please slow down.');
