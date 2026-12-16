/**
 * Applies the ads creator's answers from the checklist page (campaign → business type, client code, price, cost;
 * custom conversion → what it counts). The page's answers are exported as a JSON list and imported here.
 * Answers are data typed by someone outside the company: values are checked, never trusted blindly.
 */
import type { Db } from '../db.ts';
import { BUSINESS_TYPES } from '../interview.ts';
import { matchMapping, nameConversion, setCampaignMapping, type Mapping } from './import.ts';

export interface CreatorAnswer {
  account: string;
  campaign?: string;
  type?: string;
  client?: string;
  price?: string;
  cost?: string;
  conversion_id?: string;
  counts?: string;
}

export interface AnswersReport {
  campaigns: number;
  conversions: number;
  skipped: string[];
  /** Answers that look wrong and should be checked with the ads creator. */
  check: string[];
}

const TYPES = new Set(BUSINESS_TYPES.map((t) => t.value));
const KINDS = new Set(['purchase', 'lead', 'message', 'checkout', 'booking', 'other']);
const money = (v: string | undefined) => {
  const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, '')));
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** "co1", "CO1" and "C01" are the same client; "MO1" is the creator's own account, M01. */
export const clientCode = (v: string | undefined) => {
  const c = String(v ?? '').trim().toUpperCase();
  return c ? c.replace(/^CO(\d)/, 'C0$1').replace(/^MO(\d)/, 'M0$1') : null;
};

export async function applyCreatorAnswers(db: Db, answers: CreatorAnswer[]): Promise<AnswersReport> {
  const report: AnswersReport = { campaigns: 0, conversions: 0, skipped: [], check: [] };
  const maps = await db.all<Mapping & { account: string }>('SELECT * FROM ad_campaign_map');
  for (const a of answers) {
    if (a.conversion_id) {
      if (!a.counts || !KINDS.has(a.counts)) { report.skipped.push(`conversion ${a.conversion_id}: ${a.counts === 'dont_know' ? 'he does not know what it counts' : 'no answer'}`); continue; }
      if (!/^\d{6,25}$/.test(a.conversion_id)) { report.skipped.push(`conversion "${a.conversion_id}": not a conversion id`); continue; }
      await nameConversion(db, { account: a.account, indicator: `actions:offsite_conversion.custom.${a.conversion_id}`, kind: a.counts, label: `${a.counts} (custom conversion, named by the ads creator)` });
      report.conversions++;
      continue;
    }
    if (!a.campaign) continue;
    const current = matchMapping(a.campaign, maps.filter((m) => m.account === a.account));
    const type = a.type && TYPES.has(a.type) ? a.type : current?.business_type ?? null;
    if (!type) { report.skipped.push(`${a.account} › ${a.campaign}: no type of business`); continue; }
    const price = money(a.price) ?? current?.product_price_ngn ?? null;
    const cost = money(a.cost) ?? current?.product_cost_ngn ?? null;
    if (price && cost && cost < price * 0.15) {
      report.check.push(`${a.account} › ${a.campaign}: cost per sale ₦${cost.toLocaleString('en-NG')} against a price of ₦${price.toLocaleString('en-NG')} — is that the full cost of one sale, or only delivery?`);
    }
    if (current && a.type && TYPES.has(a.type) && current.business_type && current.business_type !== a.type && current.source === 'key_sheet') {
      report.check.push(`${a.account} › ${a.campaign}: the key sheet says ${current.business_type}, the page says ${a.type}; the page's answer is used`);
    }
    await setCampaignMapping(db, { account: a.account, campaignName: a.campaign, businessType: type, clientCode: clientCode(a.client) ?? current?.client_code ?? null, priceNgn: price, costNgn: cost });
    report.campaigns++;
  }
  return report;
}
