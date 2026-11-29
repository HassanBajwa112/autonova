import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../deps.ts';
import { validate } from '../../lib/validate.ts';

const tokenParam = z.object({ tokenId: z.coerce.number().int().positive() });

/** Public by design: NFT metadata and images must be readable by wallets and marketplaces. */
export const certificatesRouter = ({ certificates }: AppDeps) => {
  const router = Router();

  router.get('/:tokenId/metadata.json', validate({ params: tokenParam }), async (req, res) => {
    res.json(await certificates.metadata(req.valid.params.tokenId));
  });

  router.get('/:tokenId/image.svg', validate({ params: tokenParam }), async (req, res) => {
    res
      .type('image/svg+xml')
      .set('Cache-Control', 'public, max-age=300')
      .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
      .send(await certificates.svg(req.valid.params.tokenId));
  });

  return router;
};
