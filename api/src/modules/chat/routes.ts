import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';
import { chatLimiter } from '../../lib/rateLimit.ts';

const Turn = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(2000),
});

const ChatBody = z.object({
  messages: z
    .array(Turn)
    .min(1)
    .max(20)
    .refine((turns) => turns[0]?.role === 'user', 'The conversation must start with a user message.')
    .refine((turns) => turns.at(-1)?.role === 'user', 'The last message must be from the user.'),
});

/** The help assistant. Open to visitors too, but rate-limited because each message costs money. */
export const chatRouter = ({ chat }: AppDeps) => {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json({ enabled: chat.enabled });
  });

  router.post('/', chatLimiter, validate({ body: ChatBody }), async (req, res) => {
    const reply = await chat.reply(req.valid.body.messages);
    res.json({ reply });
  });

  return router;
};
