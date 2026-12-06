#!/usr/bin/env node
// One command for local development: `npm run dev`
//   1. checks prerequisites (Node, Foundry, PostgreSQL) and creates api/.env if missing
//   2. starts the local chain, or reuses one already running
//   3. deploys the contract if it is not on the chain, then seeds staff and catalog
//   4. runs the API and the web app with labelled logs; Ctrl+C stops everything it started
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'http://127.0.0.1:8545';
const API = 'http://localhost:4000';
const WEB = 'http://localhost:5173';
const CHAIN_ID = 1337;

const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = color('1');
const dim = color('2');
const red = color('31');
const green = color('32');
const yellow = color('33');
const LABELS = { chain: color('35')('chain'), ai: color('33')('  ai '), api: color('36')(' api '), web: color('34')(' web ') };

const step = (text) => console.log(`${green('›')} ${text}`);
const fail = (text, hint) => {
  console.error(`\n${red('✗')} ${bold(text)}`);
  if (hint) console.error(`  ${hint}`);
  stopAll(1);
};

const children = [];
let stopping = false;
const stopAll = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGTERM'); // the whole process group (npm -> tsx -> node)
    } catch {
      // already exited
    }
  }
  setTimeout(() => process.exit(code), 300);
};
process.on('SIGINT', () => {
  console.log(dim('\nStopping…'));
  stopAll(0);
});
process.on('SIGTERM', () => stopAll(0));

/** Start a long-running process with prefixed output. */
const start = (name, args) => {
  const child = spawn('npm', args, { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '1' } });
  children.push(child);
  const prefix = (stream, out) => {
    let buffer = '';
    stream.on('data', (data) => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) out.write(`${LABELS[name]} ${line}\n`);
    });
  };
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!stopping) fail(`${name} exited (code ${code}).`, 'See its log lines above.');
  });
  return child;
};

/** Start the Python fraud-detection service (SRS 4.1.1). Optional: the API falls back to rules without it. */
const startFraudService = (python) => {
  const child = spawn(python, ['fraud-service/server.py', '--port', '8001'], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    stream.on('data', (data) => data.toString().split('\n').filter((l) => l.trim()).forEach((line) => out.write(`${LABELS.ai} ${line}\n`)));
  }
  child.on('exit', (code) => {
    if (!stopping) console.log(yellow(`! The fraud service stopped (code ${code}); transactions will be scored by rules only.`));
  });
};

/** Run a one-off command to completion, failing loudly with its output. */
const run = (label, args) => {
  const result = spawnSync('npm', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) fail(`${label} failed.`, `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n  '));
  return result.stdout;
};

const portOpen = (port, host = '127.0.0.1') =>
  new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });

const rpc = async (method, params = []) => {
  const response = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const json = await response.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
};

const waitFor = async (what, check, timeoutMs = 60_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  fail(`Timed out waiting for ${what}.`);
};

const has = (command) => spawnSync('which', [command]).status === 0;

// ------------------------------------------------------------------------------------------

const main = async () => {
  console.log(bold('\nAutoNova · local development\n'));

  const major = Number(process.versions.node.split('.')[0]);
  if (major !== 22) console.log(yellow(`! Node ${process.versions.node} detected; AutoNova is tested on Node 22 (brew install node@22).`));
  if (!has('anvil') || !has('forge')) fail('Foundry is not installed.', 'Install it with: brew install foundry');

  const envFile = join(root, 'api/.env');
  if (!existsSync(envFile)) {
    const template = readFileSync(join(root, 'api/.env.example'), 'utf8')
      .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${randomBytes(32).toString('hex')}`)
      .replace(/^SEED_STAFF_PASSWORD=$/m, `SEED_STAFF_PASSWORD=${randomBytes(15).toString('base64url')}`);
    writeFileSync(envFile, template, { mode: 0o600 });
    step(`Created ${bold('api/.env')} with fresh secrets ${dim('(staff password: SEED_STAFF_PASSWORD in that file)')}`);
  }
  const env = Object.fromEntries(
    readFileSync(envFile, 'utf8').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  const database = new URL(env.DATABASE_URL || 'postgres://127.0.0.1:5432/autonova_dev');
  if (!(await portOpen(Number(database.port || 5432), database.hostname))) {
    fail('PostgreSQL is not running.', 'Install and start it with: brew install postgresql@17 && brew services start postgresql@17');
  }
  step('PostgreSQL is running');

  for (const [port, name] of [[4000, 'API'], [5173, 'web app']]) {
    if (await portOpen(port)) fail(`Port ${port} (${name}) is already in use.`, `Stop whatever is using it (lsof -i :${port}) and try again.`);
  }

  // Chain: reuse one that is already running on 8545, otherwise start Anvil.
  const chainRunning = await rpc('eth_chainId').then((id) => Number(id) === CHAIN_ID).catch(() => false);
  if (chainRunning) {
    step('Using the local chain already running on :8545');
  } else {
    if (await portOpen(8545)) fail('Port 8545 is in use by something that is not the AutoNova chain.');
    start('chain', ['run', 'chain', '-w', 'contracts']);
    await waitFor('the local chain', async () => Number(await rpc('eth_chainId')) === CHAIN_ID);
    step('Local chain started on :8545');
  }

  // Deploy only when the recorded contract is not on this chain (fresh chain or wiped state).
  const deploymentFile = join(root, 'shared/deployments/local.json');
  let deployed = false;
  if (existsSync(deploymentFile)) {
    const recorded = JSON.parse(readFileSync(deploymentFile, 'utf8'));
    const address = recorded.contracts?.TaxTronRegistry?.address;
    // A deployment recorded under another chain ID (the old 31337) is stale even if its code survives in saved state.
    deployed = recorded.chainId === CHAIN_ID && Boolean(address) && (await rpc('eth_getCode', [address, 'latest'])) !== '0x';
  }
  if (deployed) {
    step('Contract already deployed');
  } else {
    step('Deploying the contract…');
    run('Contract deployment', ['run', 'deploy:local', '-w', 'contracts']);
    step('Contract deployed');
  }

  run('Seeding', ['run', 'seed', '-w', 'api']);
  step('Staff accounts and vehicle catalog ready');

  // AI/ML fraud detection runs as a small Python service next to the API.
  if (has('python3')) {
    if (await portOpen(8001)) {
      step('Using the fraud-detection service already running on :8001');
    } else {
      startFraudService('python3');
      await waitFor('the fraud-detection service', async () => (await fetch('http://127.0.0.1:8001/health')).ok, 15_000);
      step('Fraud-detection service started on :8001');
    }
  } else {
    console.log(yellow('! python3 not found: fraud detection will use rules only (brew install python).'));
  }

  start('api', ['run', 'dev', '-w', 'api']);
  start('web', ['run', 'dev', '-w', 'web']);
  await waitFor('the API', async () => (await fetch(`${API}/api/health`)).ok);
  await waitFor('the web app', async () => (await fetch(WEB)).ok);

  const line = dim('─'.repeat(64));
  console.log(`\n${line}
  ${bold('AutoNova is running')}

  Web app      ${bold(WEB)}
  Staff login  ${WEB}/staff/sign-in   ${dim('admin@taxtron.local · inspector@taxtron.local')}
               ${dim('password: SEED_STAFF_PASSWORD in api/.env')}
  API          ${API}/api/health
  AI service   http://127.0.0.1:8001/health   ${dim('Python fraud detection')}

  MetaMask     network RPC ${RPC} · chain ID ${CHAIN_ID} · symbol ETH
               ${dim('import the dev recovery phrase from contracts/package.json (local only)')}

  ${dim('Press Ctrl+C to stop.')}
${line}\n`);
};

main().catch((error) => fail(error.message));
