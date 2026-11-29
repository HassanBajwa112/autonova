#!/usr/bin/env node
// Bundles the API into one file Vercel can run as a serverless function: web/api/index.js.
// Run by the Vercel build (see web/vercel.json). Not used for local development.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [join(root, 'api/src/serverless.ts')],
  outfile: join(root, 'web/api/index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Some dependencies still use require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __autonovaRequire } from 'node:module'; const require = __autonovaRequire(import.meta.url);" },
  external: ['pino-pretty'],
  legalComments: 'none',
  logLevel: 'info',
});
