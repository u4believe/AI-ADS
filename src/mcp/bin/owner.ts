/**
 * Stands in for the owner's screen and the admin panel until those are built.
 * This is the only way to approve an offer or angles, or to add a pattern —
 * a person runs it; no agent can reach it.
 *
 *   npm run seed
 *   npm run owner -- approve-offer <campaign_id> <offer_id>
 *   npm run owner -- approve-angles <campaign_id> <angle_id> <angle_id> <angle_id>
 *   npm run owner -- star <campaign_id> <hook_id>
 *   npm run owner -- add-pattern <file.json>
 *   npm run owner -- add-swipe-ad "<ad text>" [advertiser]
 *   npm run owner -- log [how_many]
 *   npm run owner -- make-admin <email>      # gives that login the back office
 *
 * The business is AIADS_CLIENT_ID (default: demo).
 */
import { learning, migrateAll } from '../../core/services.ts';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { migrate, openDb } from '../../core/db.ts';
import { runTool, type Caller } from '../../core/gate.ts';
import { seed } from '../../core/seed.ts';
import { openPlatform } from '../../core/platform.ts';
import { TOOLS } from '../../core/tools/index.ts';

// Commands run from the project folder, wherever they were launched from.
process.chdir(join(import.meta.dirname, '../../..'));

const db = openDb();
await migrateAll(db);
const platform = openPlatform(db);
const clientId = process.env.AIADS_CLIENT_ID ?? 'demo';
const owner: Caller = { clientId, role: 'owner_ui' };
const admin: Caller = { clientId, role: 'admin' };

async function call(caller: Caller, tool: string, input: Record<string, unknown>) {
  const outcome = await runTool(platform, TOOLS, caller, tool, { ...input, request_id: randomUUID() });
  if (!outcome.ok) {
    console.error(`Refused: ${outcome.message}`);
    process.exit(1);
  }
  console.log(JSON.stringify(outcome.result, null, 2));
}

{
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'seed':
      await seed(platform, clientId);
      console.log(`Seeded business "${clientId}" with a demo profile, starter patterns and one swipe-file ad.`);
      break;
    case 'approve-offer':
      await call(owner, 'approve_offer', { campaign_id: args[0], offer_id: args[1] });
      break;
    case 'approve-angles':
      await call(owner, 'approve_angles', { campaign_id: args[0], angle_ids: args.slice(1) });
      break;
    case 'star':
      await call(owner, 'record_selection', { campaign_id: args[0], hook_id: args[1], selected: true });
      break;
    case 'add-pattern':
      await call(admin, 'add_pattern', JSON.parse(readFileSync(args[0]!, 'utf8')));
      break;
    case 'add-swipe-ad':
      if (!args[0]) throw new Error('Give the ad text in quotes.');
      await learning().run('INSERT INTO swipe_ads (id, advertiser, text) VALUES (?,?,?)', [`swipe_${randomUUID().slice(0, 8)}`, args[1] ?? null, args[0]]);
      console.log('Added to the swipe file.');
      break;
    case 'make-admin': {
      const n = await db.run('UPDATE users SET is_admin = true WHERE email = ?', [String(args[0] ?? '').trim().toLowerCase()]);
      console.log(n ? `${args[0]} can now open the back office at /admin.` : `No user with email ${args[0]}. They need to log in once first.`);
      break;
    }
    case 'log': {
      const rows = await db.all('SELECT at, caller_role, client_id, tool, outcome, detail FROM call_log ORDER BY id DESC LIMIT ?::int', [Number(args[0] ?? 20)]);
      console.table(rows.reverse());
      break;
    }
    default:
      console.log('Commands: seed | approve-offer | approve-angles | star | add-pattern | add-swipe-ad | make-admin | log   (see the top of src/mcp/bin/owner.ts)');
  }
}
await db.close();
