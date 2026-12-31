/**
 * Runs all of Craft's services as separate programs on this computer, the way they run on Railway: billing, media and
 * connections, then core's worker and web app, then the mobile API. Stop everything with Ctrl+C.
 *
 *   npm run services                      on the Docker database (npm run db:up first). Nothing live is touched.
 *   npm run services -- --live-database   on the databases in .env. Never while Craft is running on Railway: this copy
 *                                         would take events that Railway's services are waiting for.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const live = process.argv.includes('--live-database');
const at = (port: number) => `http://127.0.0.1:${port}`;
const PORTS = { web: 3000, billing: 4100, media: 4200, mobile: 4300, connections: 4400 };

const env: NodeJS.ProcessEnv = {
  ...process.env,
  // Everything on one computer shares one database, so each program keeps few connections, as on Railway.
  AIADS_DB_POOL: process.env.AIADS_DB_POOL || '3',
  CRAFT_SERVICE_SECRET: process.env.CRAFT_SERVICE_SECRET || randomBytes(32).toString('hex'),
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6380',
  BILLING_URL: at(PORTS.billing), MEDIA_URL: at(PORTS.media), CONNECTIONS_URL: at(PORTS.connections),
  // On the Docker database, nothing reads or writes the live databases, the live file storage or the Meta sync.
  ...(live ? {} : {
    DATABASE_URL: process.env.CRAFT_LOCAL_DATABASE_URL || 'postgres://aiads:aiads@127.0.0.1:5433/aiads',
    LEARNING_DATABASE_URL: '', BILLING_DATABASE_URL: '', MEDIA_DATABASE_URL: '', CONNECTIONS_DATABASE_URL: '',
    SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', LEARNING_SUPABASE_URL: '', LEARNING_SUPABASE_SERVICE_ROLE_KEY: '', META_MARKETING_TOKEN: '',
  }),
};

const node = ['--disable-warning=ExperimentalWarning'];
const programs: { name: string; args: string[]; env?: Record<string, string> }[] = [
  { name: 'worker', args: [...node, 'src/worker.ts'] },
  { name: 'billing', args: [...node, 'src/services/billing/main.ts'], env: { PORT: String(PORTS.billing) } },
  { name: 'media', args: [...node, 'src/services/media/main.ts'], env: { PORT: String(PORTS.media) } },
  { name: 'connections', args: [...node, 'src/services/connections/main.ts'], env: { PORT: String(PORTS.connections) } },
  { name: 'web', args: ['node_modules/next/dist/bin/next', 'dev', '-p', String(PORTS.web)], env: { MOBILE_API_URL: at(PORTS.mobile) } },
  { name: 'mobile', args: [...node, 'src/services/mobile/main.ts'], env: { PORT: String(PORTS.mobile), CORE_URL: at(PORTS.web) } },
];

console.log(`Craft: six programs for five services (core is the web app and the worker), on ${live ? 'the LIVE databases in .env' : 'the Docker database'}.`);
const running = new Map<string, ChildProcess>();
let stopping = false;
const stopAll = () => {
  if (stopping) return;
  stopping = true;
  for (const c of running.values()) c.kill('SIGTERM');
};

for (const p of programs) {
  const child = spawn(process.execPath, p.args, { cwd: root, env: { ...env, ...p.env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  running.set(p.name, child);
  for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
    let rest = '';
    stream.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop()!;
      for (const l of lines) out.write(`${p.name.padEnd(11)} | ${l}\n`);
    });
  }
  child.on('exit', (code) => {
    running.delete(p.name);
    // One service stopping leaves the others running, as on Railway.
    console.log(`${p.name.padEnd(11)} | stopped${code ? ` (code ${code})` : ''}`);
    if (!running.size) process.exit(0);
  });
}
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
