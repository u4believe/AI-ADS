/** Runs pipeline jobs. Start with: npm run worker */
import { learning, migrateAll } from './core/services.ts';
import { learningStore } from './core/library/store.ts';
import { pruneTokens } from './core/apiauth.ts';
import { join } from 'node:path';
import { coreHandlers } from './core/handlers.ts';
import { checkSlos } from './core/alerts.ts';
import { pruneActivity } from './core/activity.ts';
import { AI_LOG_MONTHS, partitionUpkeep } from './platform/partitions.ts';
import { billingIsLocal, connectionsIsLocal, localBillingDb, localConnectionsDb, localMediaDb, mediaIsLocal } from './core/services.ts';
import { connectionHandlers } from './services/connections/handlers.ts';
import { connectionsTimed } from './services/connections/main.ts';
import { mediaHandlers } from './services/media/handlers.ts';
import { mediaTimed, startMediaWorker } from './services/media/main.ts';
import { bus } from './platform/bus.ts';
import { startLoops } from './platform/runner.ts';
import { billingHandlers } from './services/billing/handlers.ts';
import { billingTimed } from './services/billing/main.ts';
import { emailFromEnv } from './core/email.ts';
import { createGateway, describeRouting, routingProblems } from './core/ai/gateway.ts';
import { providersFromEnv } from './core/ai/providers.ts';
import { migrate, openDb } from './core/db.ts';
import { requeueStale, runNextJob } from './core/pipeline/jobs.ts';
import { runJudge } from './core/craftai/judge.ts';
import { analyzePending } from './core/library/analyze.ts';
import { metaClient, syncAll } from './core/meta/marketing.ts';
import { openPlatform } from './core/platform.ts';

// Commands run from the project folder, wherever they were launched from.
process.chdir(join(import.meta.dirname, '..'));

const fake = process.env.AIADS_FAKE_AI === '1';
if (fake) {
  if (process.env.NODE_ENV === 'production') throw new Error('AIADS_FAKE_AI cannot be used in production.');
  console.warn('\n  AIADS_FAKE_AI=1: campaigns are filled with FAKE text by a stand-in model. Nothing is sent to any AI provider.\n');
}
const providers = providersFromEnv({ fake });
const problems = routingProblems(providers);
if (problems.length) {
  console.error(`aiads worker: the AI routing is not set up:\n  ${problems.join('\n  ')}\nSee .env.example.`);
  process.exit(1);
}
console.log(`aiads worker: AI routing\n${describeRouting(providers)}`);
try {
  const email = emailFromEnv();
  console.log(`aiads worker: email via ${email.name}${email.name === 'console' ? ' (printed here; set EMAIL_PROVIDER before going live)' : ''}`);
} catch (err) {
  // Not fatal for campaigns, but nobody can sign in and no plan reminder goes out until this is fixed.
  console.error(`aiads worker: email is not set up: ${err instanceof Error ? err.message : err}`);
}

const db = openDb();
await migrateAll(db);
const platform = openPlatform(db);
const gateway = createGateway(db, providers);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stopping = true; });

// Events: core sends its outbox and handles what others send it. In one-process mode billing runs here too.
// Every five minutes: check the SLOs and email the admins about any that are missed.
const loops = [startLoops({ service: 'core', db, bus: bus(), handlers: coreHandlers(db), timed: [{ name: 'SLO check', everyMs: 5 * 60_000, run: () => checkSlos(db) }, { name: 'usage tidy-up', everyMs: 24 * 60 * 60_000, run: () => pruneActivity(db) }, partitionUpkeep(db, 'ai_requests', AI_LOG_MONTHS)] })];
if (billingIsLocal()) loops.push(startLoops({ service: 'billing', db: localBillingDb(), bus: bus(), handlers: billingHandlers(localBillingDb()), timed: billingTimed(localBillingDb()) }));
// In one-process mode the media service runs here too: its events, its timed jobs and its own job queue.
if (mediaIsLocal()) {
  const { ensureBucket } = await import('./services/media/store.ts');
  await ensureBucket().then((on) => console.log(`aiads worker: media files ${on ? 'go to object storage' : 'stay in the database (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to use Supabase Storage)'}`))
    .catch((err) => console.error(`aiads worker: object storage: ${err.message}`));
}
await learningStore.ensureBucket().catch((err) => console.error(`aiads worker: the learning bucket: ${err.message}`));
const mediaWorker = mediaIsLocal() ? startMediaWorker(localMediaDb(), createGateway(localMediaDb(), providers)) : null;
if (mediaIsLocal()) loops.push(startLoops({ service: 'media', db: localMediaDb(), bus: bus(), handlers: mediaHandlers(localMediaDb()), timed: mediaTimed(localMediaDb()) }));
if (connectionsIsLocal()) loops.push(startLoops({ service: 'connections', db: localConnectionsDb(), bus: bus(), handlers: connectionHandlers(localConnectionsDb()), timed: connectionsTimed(localConnectionsDb()) }));
console.log(`aiads worker: media ${mediaIsLocal() ? 'runs in this process' : `is the service at ${process.env.MEDIA_URL}`}`);
console.log(`aiads worker: billing ${billingIsLocal() ? 'runs in this process' : `is the service at ${process.env.BILLING_URL}`}; events ${process.env.REDIS_URL ? 'through Redis' : 'in this process'}`);
console.log('aiads worker: waiting for jobs');
let lastSweep = 0;
let lastLearn = 0;
const DAY = 24 * 60 * 60_000;
/** Once a day: pull connected Meta ad accounts, then break down new ads so the memory learns from them. */
async function dailyLearning() {
  await pruneTokens(db).catch((err) => console.error('aiads worker: pruning app sign-ins failed:', err));
  // Owners' connected accounts sync in the connections service (in this process in one-process mode).
  if (process.env.META_MARKETING_TOKEN && !fake) {
    const r = await syncAll(learning(), metaClient());
    for (const d of r.done) console.log(`aiads worker: synced ${d.account}: ${d.resultRows} result rows, ${d.newAds} new ads`);
    for (const f of r.failed) console.error(`aiads worker: Meta sync failed for ${f.account}: ${f.error}`);
  }
  // Craft's own judge, in silent mode: it guesses, checks its earlier guesses, and learns. It runs here and calls no AI provider.
  await runJudge(learning()).then((j) => console.log(`aiads worker: craft judge: ${j.note} ${j.newGuesses} new guesses, ${j.settled} checked.`))
    .catch((err) => console.error('aiads worker: craft judge failed:', err));
  // The stand-in model would teach the memory fake patterns: real breakdowns only.
  if (fake) return;
  // Each breakdown costs AI money, so none run by themselves until a daily number is set.
  const perDay = Math.max(0, Math.floor(Number(process.env.AIADS_ADS_STUDIED_PER_DAY) || 0));
  if (perDay === 0) return;
  const a = await analyzePending(learning(), gateway, perDay);
  if (a.done || a.failed.length) console.log(`aiads worker: broke down ${a.done} library ads${a.failed.length ? `, ${a.failed.length} failed` : ''}`);
}
while (!stopping) {
  if (Date.now() - lastSweep > 60_000) {
    await requeueStale(db);
    lastSweep = Date.now();
  }
  if (Date.now() - lastLearn > DAY) {
    lastLearn = Date.now();
    await dailyLearning().catch((err) => console.error('aiads worker: daily learning failed:', err));
  }
  const worked = await runNextJob(platform, gateway).catch((err) => {
    console.error('aiads worker:', err);
    return false;
  });
  if (!worked) await new Promise((r) => setTimeout(r, 1000));
}
await Promise.all([...loops.map((l) => l.stop()), mediaWorker?.stop()]);
await learning().close();
await db.close();
// The Redis connections would keep the process alive.
await bus().close();
process.exit(0);
