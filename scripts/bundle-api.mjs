#!/usr/bin/env node
// Bundles the API into one file Vercel can run as a serverless function: web/api/index.js.
// The output is committed (Vercel needs the file to exist before its build starts). Rebuild it after
// changing anything under api/ or shared/:  npm run bundle:api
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
  minify: true,
  keepNames: true,
  legalComments: 'none',
  logLevel: 'info',
});
