/** Writes docs/tool-list.md from the tool definitions, so the document never drifts from the code. */
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ALLOWED, inputSchemaOf, isAllowed, ROLES } from '../../core/gate.ts';
import { TOOLS } from '../../core/tools/index.ts';

// Commands run from the project folder, wherever they were launched from.
process.chdir(join(import.meta.dirname, '../../..'));

const GROUPS = { business: 'Business tools', campaign: 'Campaign tools', patterns: 'Pattern tools', compliance_account: 'Compliance and account tools' };

let md = '# `platform` server — tool list\n\nGenerated from the code by `npm run docs`. Do not edit by hand.\n\nNo tool takes a client ID: the business is taken from the login. Every tool that changes data also takes a `request_id`; the same ID sent twice does the work once.\n';
for (const [group, title] of Object.entries(GROUPS)) {
  md += `\n## ${title}\n`;
  for (const tool of TOOLS.values()) {
    if (tool.group !== group) continue;
    const schema = z.toJSONSchema(inputSchemaOf(tool)) as { properties?: Record<string, { type?: string; description?: string; enum?: string[] }>; required?: string[] };
    md += `\n### \`${tool.name}\` — ${tool.changes ? 'changes data' : 'read-only'}\n\n${tool.description}\n\n`;
    const props = Object.entries(schema.properties ?? {});
    md += props.length ? '| Input | Type | Required | Meaning |\n| --- | --- | --- | --- |\n' : 'No inputs.\n';
    for (const [name, p] of props) {
      const type = p.enum ? p.enum.join(' \\| ') : (p.type ?? 'object');
      md += `| \`${name}\` | ${type} | ${schema.required?.includes(name) ? 'yes' : 'no'} | ${(p.description ?? '').replace(/\|/g, '\\|')} |\n`;
    }
    md += `\nCallers: ${ROLES.filter((r) => isAllowed(r, tool.name)).join(', ')}\n`;
  }
}
md += '\n## Tools per caller\n\n| Caller | Count | Tools |\n| --- | --- | --- |\n';
for (const role of ROLES) md += `| ${role} | ${ALLOWED[role].length} | ${ALLOWED[role].join(', ')} |\n`;

const out = fileURLToPath(new URL('../../../docs/tool-list.md', import.meta.url));
mkdirSync(fileURLToPath(new URL('../../../docs/', import.meta.url)), { recursive: true });
writeFileSync(out, md);
console.log(`Wrote ${out} (${TOOLS.size} tools)`);
