/**
 * Connected Meta ad accounts (read-only Marketing API).
 *
 *   npm run meta -- accounts                         # the ad accounts the token can read (saved for the back office)
 *   npm run meta -- label act_123 "MY ACCONT"        # file an account's results under the same name as its Drive imports
 *   npm run meta -- off act_123                      # stop syncing an account
 *   npm run meta -- sync [--account act_123] [--since 2025-01-01]
 *
 * Needs META_MARKETING_TOKEN (see .env.example). The worker also syncs every connected account once a day by itself.
 */
import { learning, migrateAll } from './core/services.ts';
import { join } from 'node:path';
import { migrate, openDb } from './core/db.ts';
import { discoverAccounts, labelAccount, MetaApiError, metaClient, syncAccount, syncAll } from './core/meta/marketing.ts';

process.chdir(join(import.meta.dirname, '..'));
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const core = openDb();
await migrateAll(core);
const db = learning(); // everything here is in the learning store
const print = (r: { account: string; days: string; resultRows: number; ads: number; newAds: number; withWords: number }) =>
  console.log(`✔ ${r.account}: ${r.resultRows} days of ad results (${r.days}), ${r.ads} ads (${r.newAds} new, ${r.withWords} with words)`);

try {
  switch (command) {
    case 'accounts': {
      const list = await discoverAccounts(db, metaClient());
      if (!list.length) console.log('The token can read no ad accounts. Check the accounts were shared with the business and assigned to the system user.');
      for (const a of list) console.log(`${a.isNew ? 'new ' : '    '}${a.id}  ${a.name} (${a.currency})`);
      break;
    }
    case 'label': {
      const [id, label] = rest;
      if (!id || !label) throw new MetaApiError('Usage: npm run meta -- label act_123 "MY ACCONT"');
      await labelAccount(db, id, label);
      console.log(`✔ ${id} is filed as "${label}"`);
      break;
    }
    case 'off': {
      await db.run('UPDATE meta_ad_accounts SET enabled = false WHERE id = ?', [rest[0]]);
      console.log(`✔ ${rest[0]} will not be synced`);
      break;
    }
    case 'sync': {
      const client = metaClient();
      const account = flag('--account');
      if (account) print(await syncAccount(db, client, account, { since: flag('--since') }));
      else {
        const r = await syncAll(db, client);
        r.done.forEach(print);
        for (const f of r.failed) console.log(`✖ ${f.account}: ${f.error}`);
        if (!r.done.length && !r.failed.length) console.log('No connected accounts. Run: npm run meta -- accounts');
      }
      console.log('New ads with words are broken down by the AI with: npm run library -- analyze (the worker does it daily).');
      break;
    }
    default:
      console.log('Commands: accounts · label <id> <name> · off <id> · sync [--account <id>] [--since YYYY-MM-DD]');
  }
} catch (err) {
  if (!(err instanceof MetaApiError)) throw err;
  console.error(`✖ ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
  await core.close();
}
