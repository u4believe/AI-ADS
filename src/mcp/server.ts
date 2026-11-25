/**
 * The `platform` MCP server. It is a thin doorway: every tool call is handed to
 * the gate (src/gate.ts), which is where the rules are enforced.
 */
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { inputSchemaOf, isAllowed, runTool, type Caller, type Platform } from '../core/gate.ts';
import { TOOLS } from '../core/tools/index.ts';
import { policyRulesMarkdown, readContent } from '../core/content.ts';

const STATIC_RESOURCES = [
  { name: 'annotation-guidelines', uri: 'aiads://guidelines/annotation', title: 'Annotation guidelines', file: 'annotation-guidelines.md', description: 'The written definitions of each hook type, angle type, proof type and language style. Read before writing or scoring hooks.' },
  { name: 'business-type-profiles', uri: 'aiads://guidelines/business-types', title: 'Business type profiles', file: 'business-type-profiles.md', description: 'For each business type served: typical prices, typical cost per customer, how customers usually buy.' },
  { name: 'publish-guide', uri: 'aiads://guides/publish', title: 'Publish guide', file: 'publish-guide.md', description: 'Step-by-step guide to pasting a campaign package into Meta Ads Manager.' },
];

export function buildServer(platform: Platform, caller: Caller): McpServer {
  const server = new McpServer({ name: 'aiads-platform', version: '0.1.0' });

  // Tools: a caller only ever sees its own short list. The gate checks again on every call.
  for (const tool of TOOLS.values()) {
    if (!isAllowed(caller.role, tool.name)) continue;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: inputSchemaOf(tool),
        // Honest about what it does, so an AI app can warn its user before a changing call.
        annotations: { readOnlyHint: !tool.changes, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (args: unknown) => {
        const outcome = await runTool(platform, TOOLS, caller, tool.name, args);
        if (!outcome.ok) return { isError: true, content: [{ type: 'text' as const, text: outcome.message }] };
        return { content: [{ type: 'text' as const, text: JSON.stringify(outcome.result, null, 2) }] };
      },
    );
  }

  // Resources: read-only material, kept in /content so a definition is changed once.
  for (const r of STATIC_RESOURCES) {
    server.registerResource(r.name, r.uri, { title: r.title, description: r.description, mimeType: 'text/markdown' }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: readContent(r.file) }],
    }));
  }
  server.registerResource(
    'policy-rules',
    'aiads://guidelines/policy',
    { title: 'Policy rules', description: 'The claims and wording Meta rejects, with examples. The same rules check_ad_policy applies.', mimeType: 'text/markdown' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: policyRulesMarkdown() }] }),
  );
  if (isAllowed(caller.role, 'get_campaign_package')) {
    server.registerResource(
      'campaign-package',
      new ResourceTemplate('aiads://campaigns/{campaign_id}/package', { list: undefined }),
      { title: 'Campaign package', description: 'A finished campaign package, by campaign_id.', mimeType: 'application/json' },
      async (uri, variables) => {
        // Goes through the gate like any other read: same client filter, same log.
        const outcome = await runTool(platform, TOOLS, caller, 'get_campaign_package', { campaign_id: String(variables.campaign_id) });
        if (!outcome.ok) throw new Error(outcome.message);
        return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(outcome.result, null, 2) }] };
      },
    );
  }

  // Prompts: ready-made tasks for testing the pipeline from Claude.
  if (isAllowed(caller.role, 'start_campaign')) {
    server.registerPrompt(
      'start_a_campaign',
      {
        title: 'Start a campaign',
        description: 'Runs the full campaign pipeline for the business, stopping at each owner approval.',
        argsSchema: z.object({ goal: z.string().optional().describe('What the owner wants from this campaign.') }),
      },
      ({ goal }) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: START_CAMPAIGN(goal) } }] }),
    );
  }
  if (isAllowed(caller.role, 'save_critic_scores')) {
    server.registerPrompt(
      'review_these_hooks',
      {
        title: 'Review these hooks',
        description: "Runs the Critic's scoring on the hooks of a campaign.",
        argsSchema: z.object({ campaign_id: z.string().describe('The campaign whose hooks to score.') }),
      },
      ({ campaign_id }) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: REVIEW_HOOKS(campaign_id) } }] }),
    );
  }

  return server;
}

const START_CAMPAIGN = (goal?: string) => `Run the campaign pipeline for this business using the aiads-platform tools${goal ? `. The owner's goal: ${goal}` : ''}.

Work through the stages in order. After every step call get_campaign and follow its next_step.

1. Ground yourself: get_business_profile and get_margin_check. If required interview answers are missing, ask me for them and save each with save_interview_answer. Do not invent answers.
2. start_campaign.
3. Strategist — offers: search_patterns (stage "offer"), then save_offers with exactly three offers the margin can afford.
4. STOP. Show me the three offers and wait. Approval is the owner's alone: I will approve in the app (locally: npm run owner -- approve-offer <campaign_id> <offer_id>). Never try to approve yourself.
5. Strategist — angles: save_angles with exactly five angles for the approved offer.
6. STOP. Show me the angles and wait for me to approve three (locally: npm run owner -- approve-angles <campaign_id> <id> <id> <id>).
7. Copywriter — hooks: read the annotation guidelines and policy rules resources, use search_patterns/get_pattern (stage "hook"), draft hooks for each approved angle, run check_similarity and check_ad_policy on the drafts, then save_hooks. Patterns are structures to follow, never wording to copy.
8. Critic — score every hook with save_critic_scores, using get_saturation where a hook follows a pattern. Be a tough, separate judge of the hooks, not their author.
9. STOP. Show me the scored hooks and ask which I want to star. Record only the ones I name with record_selection.
10. Copywriter — save_copy_and_briefs for the starred hooks (run check_ad_policy on the text first), then save_tracking_plan matched to how this business's customers buy.
11. Finish with get_campaign_package and summarise it for me. Offer export_package_pdf.

If a tool refuses, read the reason and fix the cause — do not retry the same call unchanged. Use a fresh request_id for every new action.`;

const REVIEW_HOOKS = (campaignId: string) => `Act as the Critic for campaign ${campaignId}.

1. Read the annotation guidelines resource, then get_campaign for the hooks and the approved offer and angles.
2. For each unscored hook: judge whether it would stop the target customer in the first line or first three seconds, whether it is specific to this business, and whether it fits its tagged angle and language style. Use check_similarity, and get_saturation when the hook follows a pattern.
3. Score each from 0 to 10 with a one-or-two-sentence reason the owner can read, and save them all with save_critic_scores.
4. Show me the hooks ranked by score. Do not star any hook — that is the owner's choice.`;
