/** Runs pipeline jobs. Start with: npm run worker */
import { join } from 'node:path';
import { anthropicProvider } from './core/ai/anthropic.ts';
import { createGateway, type Provider } from './core/ai/gateway.ts';
import { fakeProvider } from './core/ai/fake.ts';
import { migrate, openDb } from './core/db.ts';
import { requeueStale, runNextJob } from './core/pipeline/jobs.ts';
import { openPlatform } from './core/platform.ts';

// Commands run from the project folder, wherever they were launched from.
process.chdir(join(import.meta.dirname, '..'));

const db = openDb();
await migrate(db);
const platform = openPlatform(db);
// One provider today. A backup provider goes second in this list; the gateway fails over to it during an outage.
let providers: Provider[] = [anthropicProvider()];
if (process.env.AIADS_FAKE_AI === '1') {
  if (process.env.NODE_ENV === 'production') throw new Error('AIADS_FAKE_AI cannot be used in production.');
  console.warn('\n  AIADS_FAKE_AI=1: campaigns are filled with FAKE text by a stand-in model. Nothing is sent to Claude.\n');
  providers = [fakeProvider()];
}
const gateway = createGateway(db, providers);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stopping = true; });

console.log('aiads worker: waiting for jobs');
let lastSweep = 0;
while (!stopping) {
  if (Date.now() - lastSweep > 60_000) {
    await requeueStale(db);
    lastSweep = Date.now();
  }
  const worked = await runNextJob(platform, gateway).catch((err) => {
    console.error('aiads worker:', err);
    return false;
  });
  if (!worked) await new Promise((r) => setTimeout(r, 1000));
}
await db.close();
