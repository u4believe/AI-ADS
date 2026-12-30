/**
 * The ad library from the command line: reference imports from the official libraries, and AI breakdowns.
 *
 *   npm run library -- meta --terms "Lagos,Lekki,naira,Nigerian" [--countries GB,IE,NL] [--limit 200]
 *   npm run library -- tiktok --terms "Nigeria,Lagos" --countries GB,FR,DE [--since 2026-06-01] [--limit 100]
 *   npm run library -- google [--nigerian-advertisers] [--formats] [--removals] [--max-gb 25] [--limit 500]
 *   npm run library -- analyze [--limit 20]        # AI breakdown of saved ads that have words but no breakdown yet
 *   npm run library -- report
 *
 * Keys: META_AD_LIBRARY_TOKEN · TIKTOK_CLIENT_KEY + TIKTOK_CLIENT_SECRET · GOOGLE_SERVICE_ACCOUNT_JSON (or GOOGLE_BQ_ACCESS_TOKEN
 * + GOOGLE_CLOUD_PROJECT). The breakdown uses the worker's AI settings (OPENROUTER_API_KEY / ANTHROPIC_API_KEY, or AIADS_FAKE_AI=1).
 * Nigerian ads are saved by hand in the back office (Back office → Ad library): no official source has them.
 */
import { learning, migrateAll } from './core/services.ts';
import { join } from 'node:path';
import { createGateway, routingProblems } from './core/ai/gateway.ts';
import { providersFromEnv } from './core/ai/providers.ts';
import { migrate, openDb } from './core/db.ts';
import { LibraryError } from './core/library/ads.ts';
import { analyzePending } from './core/library/analyze.ts';
import { googleCredentials, importGoogleFormatStats, importGoogleNigerianAdvertisers, importGoogleRemovalReasons, importMetaAds, importTikTokAds } from './core/library/sources.ts';

process.chdir(join(import.meta.dirname, '..'));
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const list = (name: string, fallback: string[] = []) => flag(name)?.split(',').map((s) => s.trim()).filter(Boolean) ?? fallback;
const core = openDb();
await migrateAll(core);
const db = learning(); // the ads; the AI log stays in core

const printReport = (r: { source: string; saved: number; updated: number; note?: string }) =>
  console.log(`✔ ${r.source}: ${r.saved} new ads, ${r.updated} updated${r.note ? ` · ${r.note}` : ''}`);

try {
  switch (command) {
    case 'meta': {
      const terms = list('--terms');
      if (!terms.length) throw new LibraryError('Give search words: --terms "Lagos,Lekki,naira"');
      printReport(await importMetaAds(db, { token: process.env.META_AD_LIBRARY_TOKEN ?? '', terms, countries: list('--countries', ['GB', 'IE', 'NL', 'DE', 'FR']), limit: Number(flag('--limit') ?? 200) }));
      break;
    }
    case 'tiktok': {
      const terms = list('--terms');
      if (!terms.length) throw new LibraryError('Give search words: --terms "Nigeria,Lagos"');
      const since = flag('--since') ?? new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
      printReport(await importTikTokAds(db, { clientKey: process.env.TIKTOK_CLIENT_KEY ?? '', clientSecret: process.env.TIKTOK_CLIENT_SECRET ?? '', terms, countries: list('--countries', ['GB', 'FR', 'DE', 'NL', 'IE']), since, limit: Number(flag('--limit') ?? 100) }));
      break;
    }
    case 'google': {
      const creds = await googleCredentials({ serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON, accessToken: process.env.GOOGLE_BQ_ACCESS_TOKEN, projectId: process.env.GOOGLE_CLOUD_PROJECT });
      const maxGb = Number(flag('--max-gb') ?? 25);
      const all = !rest.some((a) => ['--nigerian-advertisers', '--formats', '--removals'].includes(a));
      if (all || rest.includes('--nigerian-advertisers')) printReport(await importGoogleNigerianAdvertisers(db, creds, { limit: Number(flag('--limit') ?? 500), maxGb }));
      if (all || rest.includes('--formats')) console.log(`✔ google_bq: ${await importGoogleFormatStats(db, creds, { maxGb })} rows of formats and run lengths by topic`);
      if (all || rest.includes('--removals')) console.log(`✔ google_bq: ${await importGoogleRemovalReasons(db, creds, { maxGb })} reasons ads were removed`);
      break;
    }
    case 'analyze': {
      const fake = process.env.AIADS_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
      const providers = providersFromEnv({ fake });
      const problems = routingProblems(providers);
      if (problems.length) throw new LibraryError(`The AI routing is not set up:\n  ${problems.join('\n  ')}`);
      const r = await analyzePending(db, createGateway(core, providers), Number(flag('--limit') ?? 20));
      console.log(`✔ ${r.done} ads broken down${fake ? ' (stand-in model)' : ''}`);
      for (const f of r.failed) console.log(`✖ ${f.id}: ${f.error}`);
      break;
    }
    case 'report': {
      const rows = await db.all(`SELECT source, market = 'NG' AS nigerian, COUNT(*)::int AS ads, COUNT(analysis)::int AS analysed,
                                   COUNT(*) FILTER (WHERE COALESCE(stopped_on, last_seen_running) - started_on >= 30)::int AS long_running
                                 FROM library_ads GROUP BY 1, 2 ORDER BY 1, 2`);
      for (const r of rows) console.log(`${r.source.padEnd(11)} ${r.nigerian ? 'Nigerian ' : 'reference'}  ${r.ads} ads · ${r.analysed} broken down · ${r.long_running} ran 30+ days`);
      const stats = await db.all("SELECT source, name, jsonb_array_length(data) AS n, to_char(fetched_at, 'YYYY-MM-DD') AS at FROM library_stats");
      for (const s of stats) console.log(`${s.source.padEnd(11)} ${s.name}: ${s.n} rows (${s.at})`);
      if (!rows.length && !stats.length) console.log('The ad library is empty. Save Nigerian ads in the back office, or run an import.');
      break;
    }
    default:
      console.log('Commands: meta · tiktok · google · analyze · report (see the top of src/library.ts)');
  }
} catch (err) {
  if (!(err instanceof LibraryError)) throw err;
  console.error(`✖ ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
  await core.close();
}
