import { ok, requireApiSession, route, tool } from '../../../../web/api.ts';

/** Profit per sale, the most to pay for one customer, a target, and what similar businesses paid. */
export const GET = route(async (req) => ok(await tool(await requireApiSession(req), 'get_margin_check')));
