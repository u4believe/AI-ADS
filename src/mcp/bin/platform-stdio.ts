/**
 * Runs the `platform` server on your own machine (stdio), for Claude on your laptop.
 *
 * Locally there is no login, so the caller comes from the environment — set by
 * whoever launches the server, never by the model:
 *   AIADS_CLIENT_ID  which business this session works for (default: demo)
 *   AIADS_ROLE       developer | strategist | copywriter | critic | compliance (default: developer)
 *   DATABASE_URL     Postgres (default: the local docker-compose database)
 */
import { migrateAll } from '../../core/services.ts';
import { join } from 'node:path';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { migrate, openDb } from '../../core/db.ts';
import { MODEL_ROLES, type Role } from '../../core/gate.ts';
import { openPlatform } from '../../core/platform.ts';
import { buildServer } from '../server.ts';

// Commands run from the project folder, wherever they were launched from.
process.chdir(join(import.meta.dirname, '../../..'));

const role = (process.env.AIADS_ROLE ?? 'developer') as Role;
const clientId = process.env.AIADS_CLIENT_ID ?? 'demo';

// A model sits on the other end of this pipe, so owner and admin powers are never served here.
// Approvals happen in the app — locally, through `npm run owner`.
if (!MODEL_ROLES.includes(role)) {
  console.error(`AIADS_ROLE must be one of: ${MODEL_ROLES.join(', ')}. Got "${role}". Owner and admin actions are not available over MCP.`);
  process.exit(1);
}

const db = openDb();
await migrateAll(db);
const platform = openPlatform(db);
if (!(await db.one('SELECT 1 FROM businesses WHERE id = ?', [clientId]))) {
  console.error(`No business "${clientId}" in the database. Run "npm run seed" to create the demo business, or set AIADS_CLIENT_ID.`);
  process.exit(1);
}

// stdout carries the protocol; anything for humans goes to stderr.
console.error(`aiads-platform: serving business "${clientId}" as ${role}`);
serveStdio(() => buildServer(platform, { clientId, role }), { onerror: (e) => console.error('aiads-platform error:', e.message) });
