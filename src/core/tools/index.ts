import type { ToolDef } from '../gate.ts';
import { businessTools } from './business.ts';
import { campaignTools } from './campaign.ts';
import { patternTools } from './patterns.ts';
import { accountTools } from './account.ts';

/** Every tool on the `platform` server, by name. */
export const TOOLS: ReadonlyMap<string, ToolDef> = new Map(
  [...businessTools, ...campaignTools, ...patternTools, ...accountTools].map((t) => [t.name, t]),
);
