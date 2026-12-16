import type { ToolDef } from '../gate.ts';
import { businessTools } from './business.ts';
import { campaignTools } from './campaign.ts';
import { patternTools } from './patterns.ts';
import { accountTools } from './account.ts';
import { openWebTools } from './openweb.ts';

/** Every tool on the `platform` server, by name. */
export const TOOLS: ReadonlyMap<string, ToolDef> = new Map(
  [...businessTools, ...campaignTools, ...patternTools, ...accountTools, ...openWebTools].map((t) => [t.name, t]),
);
