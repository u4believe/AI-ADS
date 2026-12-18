import { z } from 'zod';
import { callsInLastHour, defineTool, Refusal } from '../gate.ts';
import { usageFor } from '../usage.ts';
import { checkPolicy } from '../content.ts';

export const accountTools = [
  defineTool({
    name: 'check_ad_policy',
    group: 'compliance_account',
    changes: false,
    description:
      'Checks ad text for claims the platforms are likely to reject (guaranteed results, health cures, income promises, speaking to personal attributes, before-and-after, TikTok-only rules such as "swipe up"…) and gives the reason and a fix for each. Give the platform to apply its own rules too. Run it on hooks and ad text before they are saved. A clean result means no known rule matched — it is not a guarantee the platform will approve the ad.',
    input: z.object({
      texts: z.array(z.string().trim().min(1).max(3000)).min(1).max(20).describe('The pieces of ad text to check.'),
      platform: z.enum(['facebook', 'instagram', 'tiktok', 'youtube']).optional().describe('Apply this platform\'s own rules as well as the general ones. Without it, every rule is checked.'),
    }),
    async run(_ctx, { texts, platform }) {
      const results = texts.map((text) => {
        const flags = checkPolicy(text, platform);
        return { text, verdict: flags.length ? 'likely_rejected' : 'no_known_issue', flags };
      });
      return { results };
    },
  }),

  defineTool({
    name: 'get_plan_and_usage',
    group: 'compliance_account',
    changes: false,
    description: 'Returns the business\'s plan, how much AI allowance is left, and how many calls it has made this hour. Use it when the owner asks about their plan or when a call was refused for usage.',
    input: z.object({}),
    async run(ctx) {
      const u = await usageFor(ctx.q, ctx.caller.clientId);
      const usd = (micro: number) => Math.round(micro / 10_000) / 100;
      return {
        plan: u.plan,
        plan_status: u.active ? 'active' : (u.status ?? 'no_plan'),
        renews_or_ends: u.period_end,
        ai_allowance_usd: usd(u.ai_cap_usd_micro),
        ai_used_usd: usd(u.ai_used_usd_micro),
        ai_left_usd: usd(u.ai_left_usd_micro),
        calls_this_hour: await callsInLastHour(ctx.q, ctx.caller.clientId),
        calls_per_hour_limit: ctx.callsPerHour,
      };
    },
  }),

  defineTool({
    name: 'get_ad_account_setup',
    group: 'compliance_account',
    changes: false,
    description: 'Returns which ad-account setup path the owner is on and how far they have got, with the next step. Use it before telling the owner how to publish. Payment methods are added by the owner on Meta\'s own pages — the platform cannot do it.',
    input: z.object({}),
    async run(ctx) {
      const row = await ctx.q.one<{ setup_path: string | null; ad_account_id: string | null; currency: string | null; payment_method_ticked: boolean; wizard_steps_done: string[]; connect_status: string }>(
        'SELECT setup_path, ad_account_id, currency, payment_method_ticked, wizard_steps_done, connect_status FROM ad_account_setup WHERE client_id = ?', [ctx.caller.clientId]);
      const path = row?.setup_path ?? null;
      const accountId = row?.ad_account_id ?? null;
      return {
        platform: 'meta',
        setup_path: path,
        wizard_steps_done: row?.wizard_steps_done ?? [],
        ad_account_id: accountId,
        currency: row?.currency ?? null,
        // A tick the owner made, not a check: the platform cannot see the ad account until Facebook connect is switched on.
        owner_says_payment_method_added: row?.payment_method_ticked ?? false,
        connect_status: row?.connect_status ?? 'not_connected',
        next_step: !path
          ? 'The owner has not yet said whether they already have an ad account. They choose in the app.'
          : !accountId
            ? (path === 'new_account' ? 'The owner is working through the new-account wizard, which ends with pasting the ad account ID.' : 'The owner needs to paste their ad account ID from Meta Ads Manager.')
            : !row?.payment_method_ticked
              ? 'The ad account ID is saved. The owner still needs to add a payment method on Meta\'s own pages — only they can do that.'
              : 'Setup is complete as far as the owner has reported. They can publish using the publish guide.',
      };
    },
  }),

  defineTool({
    name: 'save_ad_account_id',
    group: 'compliance_account',
    changes: true,
    description: 'Stores the Meta ad account ID the owner pasted. Use it only with an ID the owner gave you — it looks like "act_1234567890" or just the digits. This does not connect to or change the ad account.',
    input: z.object({ ad_account_id: z.string().trim().max(40).describe('e.g. act_1234567890 or 1234567890') }),
    async run(ctx, { ad_account_id }) {
      const digits = ad_account_id.replace(/^act_/i, '');
      if (!/^\d{6,20}$/.test(digits)) throw new Refusal('That does not look like a Meta ad account ID. It is a number, sometimes shown with "act_" in front, found in Ads Manager under Account Overview.');
      const normalised = `act_${digits}`;
      await ctx.q.run('INSERT INTO ad_account_setup (client_id, ad_account_id) VALUES (?,?) ' +
        'ON CONFLICT (client_id) DO UPDATE SET ad_account_id = excluded.ad_account_id, updated_at = now()', [ctx.caller.clientId, normalised]);
      return { ad_account_id: normalised };
    },
  }),
];
