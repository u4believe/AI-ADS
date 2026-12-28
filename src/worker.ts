/** Runs pipeline jobs. Start with: npm run worker */
import { pruneTokens } from './core/apiauth.ts';
import { join } from 'node:path';
import { sendPlanReminders } from './core/reminders.ts';
import { syncAllConnections } from './core/connections.ts';
import { pollRenders } from './core/creative.ts';
import { emailFromEnv } from './core/email.ts';
import { createGateway, describeRouting, routingProblems } from './core/ai/gateway.ts';
import { providersFromEnv } from './core/ai/providers.ts';
import { migrate, openDb } from './core/db.ts';
import { requeueStale, runNextJob } from './core/pipeline/jobs.ts';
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
await migrate(db);
const platform = openPlatform(db);
const gateway = createGateway(db, providers);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stopping = true; });

console.log('aiads worker: waiting for jobs');
let lastSweep = 0;
let lastLearn = 0;
let lastReminders = 0;
const DAY = 24 * 60 * 60_000;
/** Once a day: pull connected Meta ad accounts, then break down new ads so the memory learns from them. */
async function dailyLearning() {
  await pruneTokens(db).catch((err) => console.error('aiads worker: pruning app sign-ins failed:', err));
  // Owners' connected TikTok and Google Ads accounts: yesterday's results per ad.
  const conns = await syncAllConnections(db).catch((err) => { console.error('aiads worker: connected accounts failed:', err); return null; });
  if (conns && (conns.done || conns.failed)) console.log(`aiads worker: connected accounts updated: ${conns.done}${conns.failed ? `, ${conns.failed} failed` : ''}`);
  if (process.env.META_MARKETING_TOKEN && !fake) {
    const r = await syncAll(db, metaClient());
    for (const d of r.done) console.log(`aiads worker: synced ${d.account}: ${d.resultRows} result rows, ${d.newAds} new ads`);
    for (const f of r.failed) console.error(`aiads worker: Meta sync failed for ${f.account}: ${f.error}`);
  }
  // The stand-in model would teach the memory fake patterns: real breakdowns only.
  if (fake) return;
  const a = await analyzePending(db, gateway, 50);
  if (a.done || a.failed.length) console.log(`aiads worker: broke down ${a.done} library ads${a.failed.length ? `, ${a.failed.length} failed` : ''}`);
}
while (!stopping) {
  if (Date.now() - lastSweep > 60_000) {
    await requeueStale(db);
    // Video clips render on the model's side; finished ones are collected here.
    await pollRenders(db).catch((err) => console.error('aiads worker: video renders:', err));
    lastSweep = Date.now();
  }
  if (Date.now() - lastReminders > 60 * 60_000) {
    lastReminders = Date.now();
    await sendPlanReminders(db)
      .then((r) => { if (r.sent || r.failed) console.log(`aiads worker: plan reminders: ${r.sent} sent${r.failed ? `, ${r.failed} failed (retried next hour)` : ''}`); })
      .catch((err) => console.error('aiads worker: plan reminders failed:', err instanceof Error ? err.message : err));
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
await db.close();
