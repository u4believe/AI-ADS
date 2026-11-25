/**
 * The ad account step (specification section 3). The app guides; the owner does each step on Meta.
 * Nothing here talks to Meta: until Facebook connect is approved, every tick is the owner's word.
 */
import type { Q } from './db.ts';

export const META_LINKS = {
  facebookPage: 'https://www.facebook.com/pages/create',
  businessPortfolio: 'https://business.facebook.com/overview',
  adAccountSettings: 'https://business.facebook.com/settings/ad-accounts',
  billing: 'https://business.facebook.com/billing_hub/payment_settings',
  adsManager: 'https://adsmanager.facebook.com/',
};

/** Path A: the owner has no ad account. One screen per step. */
export const NEW_ACCOUNT_STEPS = [
  { key: 'page', title: 'Check you have a Facebook profile and a Page for the business', body: 'Ads run from a Facebook Page. If your business has no Page yet, create one — it takes two minutes. Use your business name and logo.', link: META_LINKS.facebookPage, linkLabel: 'Create a Page' },
  { key: 'portfolio', title: 'Create a Business portfolio', body: 'A Business portfolio holds your Page and your ad account in one place, under your name. Go to Meta Business Suite and follow "Create a business portfolio". Use your real business name and an email you check.', link: META_LINKS.businessPortfolio, linkLabel: 'Open Meta Business Suite' },
  { key: 'ad_account', title: 'Create the ad account inside it', body: 'In Business settings, open Accounts → Ad accounts → Add → Create a new ad account. Name it after your business. Careful: the currency and time zone you choose here can never be changed later. Choose the Lagos time zone.', link: META_LINKS.adAccountSettings, linkLabel: 'Open ad account settings', warning: 'Currency and time zone cannot be changed later.' },
  { key: 'currency', title: 'Choose the currency', body: 'Naira billing is simplest: you pay with a Nigerian card or bank, but Meta adds 7.5% VAT. Dollar billing needs a dollar card, but avoids failed naira card payments. If you are not sure, choose naira.', currency: true },
  { key: 'payment', title: 'Add a payment method', body: 'Only you can do this, on Meta\'s own pages — no app can add a card for you, and we never see your card. Open Payment settings and add a card. If your naira card keeps failing on Meta, a dollar card usually works.', link: META_LINKS.billing, linkLabel: 'Open payment settings', referral: true },
  { key: 'paste_id', title: 'Copy your ad account ID and paste it here', body: 'In Ads Manager, the ad account ID is the number at the top left, under the account name (sometimes shown with "act_" in front). Paste it below.', link: META_LINKS.adsManager, linkLabel: 'Open Ads Manager', pasteId: true },
  { key: 'publish', title: 'Publish your ad', body: 'You are ready. Go back to your campaign package and follow the publish guide.', finish: true },
] as const;

export interface AdAccountState {
  setup_path: 'new_account' | 'existing_account' | null;
  ad_account_id: string | null;
  currency: string | null;
  payment_method_ticked: boolean;
  wizard_steps_done: string[];
  connect_status: string;
}

export async function getAdAccount(q: Q, clientId: string): Promise<AdAccountState> {
  const row = await q.one<AdAccountState>('SELECT setup_path, ad_account_id, currency, payment_method_ticked, wizard_steps_done, connect_status FROM ad_account_setup WHERE client_id = ?', [clientId]);
  return row ?? { setup_path: null, ad_account_id: null, currency: null, payment_method_ticked: false, wizard_steps_done: [], connect_status: 'not_connected' };
}

async function upsert(q: Q, clientId: string, set: string, params: unknown[]) {
  await q.run('INSERT INTO ad_account_setup (client_id) VALUES (?) ON CONFLICT DO NOTHING', [clientId]);
  await q.run(`UPDATE ad_account_setup SET ${set}, updated_at = now() WHERE client_id = ?`, [...params, clientId]);
}

export const choosePath = (q: Q, clientId: string, path: 'new_account' | 'existing_account') => upsert(q, clientId, 'setup_path = ?', [path]);

export async function tickStep(q: Q, clientId: string, step: string) {
  if (!NEW_ACCOUNT_STEPS.some((s) => s.key === step)) throw new Error('Unknown step');
  await upsert(q, clientId, "wizard_steps_done = (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(wizard_steps_done || to_jsonb(?::text)) x)", [step]);
  if (step === 'payment') await upsert(q, clientId, 'payment_method_ticked = true', []);
}

export const setCurrency = (q: Q, clientId: string, currency: 'NGN' | 'USD') => upsert(q, clientId, 'currency = ?', [currency]);
export const setPaymentTick = (q: Q, clientId: string, ticked: boolean) => upsert(q, clientId, 'payment_method_ticked = ?', [ticked]);

/** Facebook connect is built in later steps and stays off for the public until `ads_read` is approved. */
export const facebookConnectEnabled = () => process.env.AIADS_FACEBOOK_CONNECT === 'on';
export const dollarCardReferralUrl = () => process.env.AIADS_DOLLAR_CARD_REFERRAL_URL || null;
