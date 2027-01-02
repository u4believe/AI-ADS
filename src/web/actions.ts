'use server';
/**
 * Every server action checks the session itself: actions are reachable by direct POST.
 * The business always comes from the session, never from the form.
 */
import type { BannerDesign } from '../services/media/design.ts';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { AuthError, deleteAccount, logout, requestCode, verifyCode } from '../core/auth.ts';
import { billing, connections, media } from '../core/services.ts';
import { choosePath, setCurrency, setPaymentTick, tickStep } from '../core/adaccount.ts';
import { enqueue } from '../core/pipeline/jobs.ts';
import type { StageName } from '../core/pipeline/stages.ts';
import { campaignStartBlock, plansEnabled, usageFor } from '../core/usage.ts';
import { saveWork } from '../core/openweb/store.ts';
import { asOwner, db, learningDb, requireAdmin, requireOwner, SESSION_COOKIE } from './server.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, error: string): never => redirect(`${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(error)}`);

// ---- Login -----------------------------------------------------------------

export async function sendCodeAction(form: FormData) {
  const email = str(form, 'email');
  try {
    await requestCode(await db(), email);
  } catch (err) {
    if (err instanceof AuthError) back('/login', err.message);
    throw err;
  }
  redirect(`/login?email=${encodeURIComponent(email)}`);
}

export async function verifyCodeAction(form: FormData) {
  const email = str(form, 'email');
  let token: string;
  try {
    ({ token } = await verifyCode(await db(), email, str(form, 'code')));
  } catch (err) {
    if (err instanceof AuthError) back(`/login?email=${encodeURIComponent(email)}`, err.message);
    throw err;
  }
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
  redirect('/dashboard');
}

export async function logoutAction() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await logout(await db(), token);
  jar.delete(SESSION_COOKIE);
  redirect('/');
}

// ---- Plan and payment ------------------------------------------------------

export async function checkoutAction(form: FormData) {
  const s = await requireOwner();
  const planCode = str(form, 'plan');
  if (process.env.AIADS_DEV_FAKE_PAYMENTS === '1' && process.env.NODE_ENV !== 'production') {
    // Local only: billing simulates Paystack's checkout and webhooks so the flow can be tried without keys.
    let reference = '';
    try {
      ({ reference } = await billing().grantPlan(s.clientId, planCode, { simulatePayment: true }));
    } catch (err) {
      back('/plan', err instanceof Error ? err.message : 'Unknown plan.');
    }
    redirect('/plan/return?reference=' + reference);
  }
  if (!s.email) back('/plan', 'Your account has no email address for the receipt.');
  // Switching plans: stop the current renewal first, so the owner is never charged for two plans.
  const current = await billing().renewal(s.clientId);
  if (current?.renews) {
    try {
      await billing().cancelRenewal(s.clientId);
    } catch (err) {
      console.error(err);
      back('/plan', 'We could not stop your current plan\'s renewal, so we did not start a new one. Please try again in a minute.');
    }
  }
  const base = process.env.AIADS_PUBLIC_URL ?? 'http://localhost:3000';
  let url: string;
  try {
    ({ url } = await billing().startCheckout({ clientId: s.clientId, email: s.email!, planCode, callbackUrl: `${base}/plan/return` }));
  } catch (err) {
    console.error(err);
    back('/plan', 'We could not start the payment. Please try again in a minute.');
  }
  redirect(url!);
}

export async function cancelRenewalAction() {
  const s = await requireOwner();
  try {
    await billing().cancelRenewal(s.clientId);
  } catch (err) {
    console.error(err);
    back('/plan', err instanceof Error && /not sent/.test(err.message) ? err.message : 'We could not cancel the renewal just now. Nothing has changed; please try again in a minute.');
  }
  redirect('/plan?cancelled=1');
}

export async function resumeRenewalAction() {
  const s = await requireOwner();
  let ok = false;
  try {
    ok = await billing().resumeRenewal(s.clientId);
  } catch (err) {
    console.error(err);
  }
  if (!ok) back('/plan', 'We could not turn renewal back on. If your plan has ended, choose a plan below.');
  redirect('/plan?resumed=1');
}

export async function updateCardAction() {
  const s = await requireOwner();
  let link: string | null = null;
  try {
    link = await billing().updateCardLink(s.clientId);
  } catch (err) {
    console.error(err);
  }
  if (!link) back('/plan', 'We could not open the card page just now. Please try again in a minute.');
  redirect(link!);
}

// ---- Interview --------------------------------------------------------------

export async function saveAnswerAction(form: FormData) {
  const s = await requireOwner();
  const question = str(form, 'question');
  // Several boxes ticked (where customers buy) arrive as several values: saved together.
  const answer = form.getAll('answer').map((v) => String(v).trim()).filter(Boolean).join(',');
  if (!answer) back(`/interview?q=${question}`, 'Please answer before saving, or press Skip.');
  const out = await asOwner(s, 'save_interview_answer', { question, answer });
  if (!out.ok) back(`/interview?q=${question}`, out.message.replace(/^Invalid input for save_interview_answer — answer: /, ''));
  revalidatePath('/interview');
  // Only ever on to another interview page: never to an address supplied from outside the form.
  const next = str(form, 'next');
  redirect(/^\/interview(\?[\w=&%-]*)?$/.test(next) ? next : '/interview');
}

// ---- Campaigns ---------------------------------------------------------------

async function queue(clientId: string, campaignId: string, stage: StageName, requestedBy: 'owner' | 'admin' = 'owner') {
  await enqueue(await db(), { clientId, campaignId, stage, requestedBy });
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function startCampaignAction(form: FormData) {
  const s = await requireOwner();
  const blocked = await campaignStartBlock(await db(), s.clientId);
  if (blocked) back('/margin', blocked);
  const out = await asOwner(s, 'start_campaign', str(form, 'goal') ? { goal: str(form, 'goal') } : {});
  if (!out.ok) back('/margin', out.message);
  const { campaign_id } = (out as { result: { campaign_id: string } }).result;
  await queue(s.clientId, campaign_id, 'offers');
  redirect(`/campaigns/${campaign_id}`);
}

export async function retryStageAction(form: FormData) {
  const s = await requireOwner();
  const campaignId = str(form, 'campaign_id');
  // The campaign must belong to this business: get_campaign checks it.
  const out = await asOwner(s, 'get_campaign', { campaign_id: campaignId });
  if (!out.ok) back('/dashboard', out.message);
  await queue(s.clientId, campaignId, str(form, 'stage') as StageName);
  redirect(`/campaigns/${campaignId}`);
}

export async function approveOfferAction(form: FormData) {
  const s = await requireOwner();
  const campaignId = str(form, 'campaign_id');
  const edits: Record<string, unknown> = {};
  for (const k of ['title', 'what_customer_gets'] as const) if (str(form, k)) edits[k] = str(form, k);
  for (const k of ['price_ngn', 'extra_cost_ngn'] as const) {
    const v = str(form, k).replace(/[,₦\s]/g, '');
    if (v) edits[k] = Number(v);
  }
  const out = await asOwner(s, 'approve_offer', { campaign_id: campaignId, offer_id: str(form, 'offer_id'), ...(Object.keys(edits).length ? { edits } : {}) });
  if (!out.ok) back(`/campaigns/${campaignId}`, out.message);
  await queue(s.clientId, campaignId, 'angles');
  redirect(`/campaigns/${campaignId}`);
}

export async function approveAnglesAction(form: FormData) {
  const s = await requireOwner();
  const campaignId = str(form, 'campaign_id');
  const ids = form.getAll('angle_id').map(String);
  if (ids.length !== 3) back(`/campaigns/${campaignId}`, `Choose exactly three angles. You chose ${ids.length}.`);
  const out = await asOwner(s, 'approve_angles', { campaign_id: campaignId, angle_ids: ids });
  if (!out.ok) back(`/campaigns/${campaignId}`, out.message);
  await queue(s.clientId, campaignId, 'hooks');
  redirect(`/campaigns/${campaignId}`);
}

export async function starHookAction(form: FormData) {
  const s = await requireOwner();
  const campaignId = str(form, 'campaign_id');
  const out = await asOwner(s, 'record_selection', { campaign_id: campaignId, hook_id: str(form, 'hook_id'), selected: str(form, 'selected') === 'true' });
  if (!out.ok) back(`/campaigns/${campaignId}`, out.message);
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function writeAdsAction(form: FormData) {
  const s = await requireOwner();
  const campaignId = str(form, 'campaign_id');
  const out = await asOwner(s, 'get_campaign', { campaign_id: campaignId });
  if (!out.ok) back('/dashboard', out.message);
  if (!(out as any).result.hooks.some((h: any) => h.selected)) back(`/campaigns/${campaignId}`, 'Star at least one hook first.');
  await queue(s.clientId, campaignId, 'copy');
  redirect(`/campaigns/${campaignId}`);
}

// ---- Ad account --------------------------------------------------------------

export async function choosePathAction(form: FormData) {
  const s = await requireOwner();
  const path = str(form, 'path') === 'existing_account' ? 'existing_account' : 'new_account';
  await choosePath(await db(), s.clientId, path);
  redirect('/ad-account');
}

export async function tickStepAction(form: FormData) {
  const s = await requireOwner();
  const step = str(form, 'step');
  if (step === 'currency') await setCurrency(await db(), s.clientId, str(form, 'currency') === 'USD' ? 'USD' : 'NGN');
  await tickStep(await db(), s.clientId, step);
  redirect(`/ad-account?step=${Number(str(form, 'index')) + 1}`);
}

export async function saveAdAccountIdAction(form: FormData) {
  const s = await requireOwner();
  const out = await asOwner(s, 'save_ad_account_id', { ad_account_id: str(form, 'ad_account_id') });
  const returnTo = str(form, 'return_to') || '/ad-account';
  if (!out.ok) back(returnTo, out.message.replace(/^Invalid input for save_ad_account_id — /, ''));
  if (form.has('payment_ticked')) await setPaymentTick(await db(), s.clientId, str(form, 'payment_ticked') === 'on');
  if (str(form, 'step')) await tickStep(await db(), s.clientId, str(form, 'step'));
  redirect(str(form, 'next') || '/ad-account');
}

// ---- Settings ---------------------------------------------------------------

export async function deleteMyDataAction(form: FormData) {
  const s = await requireOwner();
  if (str(form, 'confirm') !== 'DELETE') back('/settings', 'Type DELETE in capitals to confirm.');
  // Stop the renewal first: deleting the account must never leave a card being charged.
  try {
    await billing().cancelRenewal(s.clientId);
  } catch (err) {
    console.error(err);
    back('/settings', 'We could not cancel your plan\'s renewal with Paystack, so nothing was deleted. Please try again in a minute.');
  }
  // Connected TikTok and Google Ads accounts: access revoked where the platform allows it, tokens deleted.
  const { CONN_PLATFORMS } = await import('../services/connections/connections.ts');
  for (const p of CONN_PLATFORMS) await connections().disconnect(s.clientId, p).catch(() => {});
  await deleteAccount(await db(), s.userId);
  (await cookies()).delete(SESSION_COOKIE);
  redirect('/?deleted=1');
}

// ---- Back office ---------------------------------------------------------------

export async function adminRunStageAction(form: FormData) {
  await requireAdmin();
  const d = await db();
  const campaignId = str(form, 'campaign_id');
  const c = await d.one<{ client_id: string }>('SELECT client_id FROM campaigns WHERE id = ?', [campaignId]);
  if (!c) back('/admin', 'No such campaign.');
  await queue(c!.client_id, campaignId, str(form, 'stage') as StageName, 'admin');
  revalidatePath('/admin');
  redirect('/admin?ok=queued');
}

export async function adminStartCampaignAction(form: FormData) {
  await requireAdmin();
  const d = await db();
  const clientId = str(form, 'client_id');
  const p = await (await import('./server.ts')).platform();
  const { runTool } = await import('../core/gate.ts');
  const { TOOLS } = await import('../core/tools/index.ts');
  // Run-on-behalf goes through the same gate, as the developer role: it can start and run stages, never approve.
  const out = await runTool(p, TOOLS, { clientId, role: 'developer' }, 'start_campaign', { request_id: crypto.randomUUID(), ...(str(form, 'goal') ? { goal: str(form, 'goal') } : {}) });
  if (!out.ok) back('/admin', out.message);
  const campaignId = (out as any).result.campaign_id as string;
  await enqueue(d, { clientId, campaignId, stage: 'offers', requestedBy: 'admin' });
  revalidatePath('/admin');
  redirect('/admin?ok=started');
}

// ---- Ad results (back office) ------------------------------------------------

const AD_RESULTS = '/admin/ad-results';

/** Pulls the ads creator's shared Drive folder and imports everything new in it. */
export async function adminImportDriveAction(form: FormData) {
  const s = await requireAdmin();
  const { importDriveFolder } = await import('../core/adresults/drive.ts');
  const { ImportError } = await import('../core/adresults/import.ts');
  const folder = str(form, 'folder') || process.env.AIADS_ADS_DRIVE_FOLDER || '';
  if (!folder) back(AD_RESULTS, 'Paste the Drive folder link.');
  let summary = '';
  try {
    const r = await importDriveFolder(await learningDb(), folder, { importedBy: s.email ?? s.userId });
    const fresh = r.imported.filter((i) => !i.alreadyImported);
    summary = `${fresh.length} new file${fresh.length === 1 ? '' : 's'} imported, ${r.imported.length - fresh.length} already up to date${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}`;
  } catch (err) {
    if (err instanceof ImportError) back(AD_RESULTS, err.message);
    throw err;
  }
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(summary)}`);
}

const BUSINESS_TYPE_VALUES = new Set(['gadgets_electronics', 'digital_products', 'real_estate', 'services', 'fashion_retail', 'food_delivery', 'skincare', 'other']);

/** Gives one imported campaign its business type (and client code, price and cost) by hand. */
export async function adminMapCampaignAction(form: FormData) {
  await requireAdmin();
  const { setCampaignMapping } = await import('../core/adresults/import.ts');
  const businessType = str(form, 'business_type');
  if (!BUSINESS_TYPE_VALUES.has(businessType)) back(AD_RESULTS, 'Choose a type of business.');
  const money = (k: string) => (str(form, k) ? Math.round(Number(str(form, k).replace(/[^\d.]/g, ''))) || null : null);
  await setCampaignMapping(await learningDb(), {
    account: str(form, 'account'), campaignName: str(form, 'campaign'), businessType,
    clientCode: str(form, 'client_code').toUpperCase() || null, priceNgn: money('price_ngn'), costNgn: money('cost_ngn'),
  });
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(`${str(form, 'campaign')} saved`)}#unmatched`);
}

/** Says what a custom conversion counts (an order, a lead…), so its results join the benchmarks. */
export async function adminNameConversionAction(form: FormData) {
  await requireAdmin();
  const { nameConversion } = await import('../core/adresults/import.ts');
  const kind = str(form, 'kind');
  if (!['purchase', 'lead', 'message', 'checkout', 'booking', 'other'].includes(kind)) back(AD_RESULTS, 'Choose what the conversion counts.');
  if (!str(form, 'label')) back(AD_RESULTS, 'Give the conversion a name, e.g. "Partybox order".');
  await nameConversion(await learningDb(), { account: str(form, 'account'), indicator: str(form, 'indicator'), kind, label: str(form, 'label') });
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(`${str(form, 'label')} saved`)}#conversions`);
}

// ---- Ad library (back office) ------------------------------------------------

const LIBRARY = '/admin/ad-library';

/** Runs (or re-runs) the AI breakdown of one saved ad. */
export async function adminLibraryAnalyzeAction(form: FormData) {
  await requireAdmin();
  const { gatewayFromEnv, AiNotSetUp } = await import('../core/ai/providers.ts');
  const { CapReached } = await import('../core/ai/gateway.ts');
  const { analyzeLibraryAd } = await import('../core/library/analyze.ts');
  const { LibraryError } = await import('../core/library/ads.ts');
  const d = await learningDb();
  try {
    await analyzeLibraryAd(d, await gatewayFromEnv(await db()), str(form, 'id'));
  } catch (err) {
    if (err instanceof AiNotSetUp || err instanceof CapReached || err instanceof LibraryError) back(`${LIBRARY}?view=${str(form, 'view') || 'nigerian'}`, err.message);
    throw err;
  }
  revalidatePath(LIBRARY);
  redirect(`${LIBRARY}?view=${str(form, 'view') || 'nigerian'}&ok=${encodeURIComponent('Broken down')}#${str(form, 'id')}`);
}

/** Records that someone checked the ad today: still running, or stopped. */
export async function adminLibraryRunningAction(form: FormData) {
  await requireAdmin();
  const { markStillRunning } = await import('../core/library/ads.ts');
  await markStillRunning(await learningDb(), str(form, 'id'), str(form, 'running') === 'yes');
  revalidatePath(LIBRARY);
  redirect(`${LIBRARY}?view=${str(form, 'view') || 'nigerian'}#${str(form, 'id')}`);
}

/** The permission typed into a back-office form, or a message saying what is missing. */
async function permissionFrom(form: FormData, back: (m: string) => never) {
  const s = await requireAdmin();
  const { PERMISSIONS } = await import('../core/library/permission.ts');
  const permission = PERMISSIONS.find((x) => x === str(form, 'permission')) ?? back('Choose what Craft may do.');
  const note = str(form, 'note').slice(0, 500) || null;
  if ((permission === 'patterns' || permission === 'training') && !note) back('Say who agreed and how, e.g. "Client agreed on WhatsApp, 30 Dec".');
  return { permission, note, by: s.email ?? s.userId };
}

/** Records whether Craft may learn from one ad. */
export async function adminAdPermissionAction(form: FormData) {
  await requireAdmin();
  const view = `${LIBRARY}?view=${str(form, 'view') || 'nigerian'}`;
  const r = await permissionFrom(form, (m) => back(view, m));
  const { setAdPermission, PERMISSION_LABEL } = await import('../core/library/permission.ts');
  await setAdPermission(await learningDb(), str(form, 'id'), r);
  revalidatePath(LIBRARY);
  redirect(`${view}&ok=${encodeURIComponent(`Permission saved: ${PERMISSION_LABEL[r.permission]}`)}#${str(form, 'id')}`);
}

/** Records whether Craft may learn from a connected account's ads. */
export async function adminAccountPermissionAction(form: FormData) {
  await requireAdmin();
  const r = await permissionFrom(form, (m) => back(AD_RESULTS, m));
  const { setAccountPermission, PERMISSION_LABEL } = await import('../core/library/permission.ts');
  const n = await setAccountPermission(await learningDb(), str(form, 'id'), r);
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(`Permission saved for ${n} ads: ${PERMISSION_LABEL[r.permission]}`)}#meta`);
}

/** Client names to remove from ads, and wordings a person has checked. */
export async function adminClientDetailsAction(form: FormData) {
  const s = await requireAdmin();
  const { addClientDetails, markChecked, removeClientDetail } = await import('../core/library/client-details.ts');
  const d = await learningDb();
  const by = s.email ?? s.userId;
  if (str(form, 'remove')) await removeClientDetail(d, str(form, 'remove'));
  const names = str(form, 'names').split(/[,\n]/).filter((n) => n.trim());
  if (names.length) await addClientDetails(d, names, by);
  if (str(form, 'checked')) await markChecked(d, [str(form, 'checked')], by);
  revalidatePath('/admin/craft-ai');
  redirect('/admin/craft-ai#client-details');
}

// ---- Connected Meta ad accounts (back office) --------------------------------

/** Finds the ad accounts the Marketing API token can read. */
export async function adminMetaDiscoverAction() {
  await requireAdmin();
  const { discoverAccounts, metaClient, MetaApiError } = await import('../core/meta/marketing.ts');
  let n = 0;
  try {
    n = (await discoverAccounts(await learningDb(), metaClient())).length;
  } catch (err) {
    if (err instanceof MetaApiError) back(AD_RESULTS, err.message);
    throw err;
  }
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(`${n} ad account${n === 1 ? '' : 's'} found`)}#meta`);
}

/** Names an account's results (to match its Drive imports) and switches its daily sync on or off. */
export async function adminMetaLabelAction(form: FormData) {
  await requireAdmin();
  const { labelAccount } = await import('../core/meta/marketing.ts');
  if (!str(form, 'label')) back(AD_RESULTS, 'Give the account a name.');
  await labelAccount(await learningDb(), str(form, 'id'), str(form, 'label'), str(form, 'enabled') === 'on');
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent('Account saved')}#meta`);
}

/** Pulls every connected account now, instead of waiting for the worker's daily run. */
export async function adminMetaSyncAction() {
  await requireAdmin();
  const { metaClient, syncAll, MetaApiError } = await import('../core/meta/marketing.ts');
  let summary = '';
  try {
    const r = await syncAll(await learningDb(), metaClient());
    summary = [...r.done.map((d) => `${d.account}: ${d.resultRows} result rows, ${d.newAds} new ads`), ...r.failed.map((f) => `${f.account} failed: ${f.error}`)].join(' · ') || 'No accounts switched on';
  } catch (err) {
    if (err instanceof MetaApiError) back(AD_RESULTS, err.message);
    throw err;
  }
  revalidatePath(AD_RESULTS);
  redirect(`${AD_RESULTS}?ok=${encodeURIComponent(summary)}#meta`);
}

// ---- Websites (buying ads on open websites) ----------------------------------

const WEBSITES = '/websites';

/** Checks a website the owner pasted, and shows the saved report. */
export async function websiteReportAction(form: FormData) {
  const s = await requireOwner();
  const visits = Number(str(form, 'claimed_monthly_visits').replace(/[^\d]/g, ''));
  const out = await asOwner(s, 'site_full_report', { site: str(form, 'site'), ...(visits > 0 ? { claimed_monthly_visits: visits } : {}) });
  if (!out.ok) back(WEBSITES, out.message);
  redirect(`${WEBSITES}?report=${(out as { result: { report_id: number } }).result.report_id}`);
}

/** Records what the owner found out about a site, then re-checks the site so the report reflects it. */
export async function websiteChecksAction(form: FormData) {
  const s = await requireOwner();
  const site = str(form, 'site');
  const yesNo = (k: string) => (str(form, k) === 'yes' ? true : str(form, k) === 'no' ? false : undefined);
  const n = (k: string) => (str(form, k) ? Number(str(form, k).replace(/[^\d]/g, '')) : undefined);
  const input = Object.fromEntries(Object.entries({
    site, claimed_monthly_visits: n('claimed_monthly_visits'), observed_monthly_visits: n('observed_monthly_visits'),
    analytics_access: str(form, 'analytics_access') || undefined, cac_verified: yesNo('cac_verified'), account_name_matches: yesNo('account_name_matches'),
    rc_number: str(form, 'rc_number') || undefined, accepts_third_party_ad_tag: yesNo('accepts_third_party_ad_tag'), makegood_clause_agreed: yesNo('makegood_clause_agreed'),
    live_placement_sighted_on: str(form, 'live_placement_sighted_on') || undefined, note: str(form, 'note') || undefined,
  }).filter(([, v]) => v !== undefined));
  const saved = await asOwner(s, 'site_record_manual_checks', input);
  if (!saved.ok) back(WEBSITES, saved.message);
  const out = await asOwner(s, 'site_full_report', { site });
  if (!out.ok) back(WEBSITES, out.message);
  redirect(`${WEBSITES}?report=${(out as { result: { report_id: number } }).result.report_id}&ok=1`);
}

// ---- Websites: plan, brief, tracking, booking, weekly check ----------------------------------------------------

/** A naira or count typed with commas or spaces; undefined when left empty. */
const amount = (f: FormData, k: string) => { const v = str(f, k).replace(/[^\d.]/g, ''); return v ? Number(v) : undefined; };
const defined = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;

export async function websitePlanAction(form: FormData) {
  const s = await requireOwner();
  const input = defined({ budget_ngn: amount(form, 'budget_ngn'), objective: str(form, 'objective'), duration_days: amount(form, 'duration_days') });
  const out = await asOwner(s, 'media_plan_build', input);
  if (!out.ok) back('/websites/plan', out.message);
  const id = await saveWork(await db(), s.clientId, 'media_plan', input, (out as { result: unknown }).result);
  redirect(`/websites/plan?id=${id}`);
}

export async function websiteCreativeAction(form: FormData) {
  const s = await requireOwner();
  const kind = str(form, 'destination_kind') || 'whatsapp';
  const input = defined({
    offer: str(form, 'offer'), price_ngn: amount(form, 'price_ngn'), tone: str(form, 'tone') || undefined, campaign_id: str(form, 'campaign_id') || undefined,
    destination: defined({ kind, whatsapp_number: kind === 'whatsapp' ? str(form, 'whatsapp_number') || undefined : undefined,
      phone_number: kind === 'call' ? str(form, 'phone_number') || undefined : undefined,
      url: kind === 'whatsapp' || kind === 'call' ? undefined : str(form, 'url') || undefined,
      prefilled_message: kind === 'whatsapp' ? str(form, 'prefilled_message') || undefined : undefined }),
  });
  const out = await asOwner(s, 'creative_brief_build', input);
  if (!out.ok) back('/websites/creative', out.message);
  const id = await saveWork(await db(), s.clientId, 'creative_brief', input, (out as { result: unknown }).result);
  redirect(`/websites/creative?id=${id}`);
}

export async function websiteTrackingAction(form: FormData) {
  const s = await requireOwner();
  const sites = form.getAll('sites').map(String).filter(Boolean).slice(0, 20);
  const sizes = form.getAll('sizes').map(String).filter(Boolean).slice(0, 10);
  if (!sites.length || !sizes.length) back('/websites/tracking', 'Pick at least one site and one banner size.');
  const input = defined({
    campaign_name: str(form, 'campaign_name'), destination_url: str(form, 'destination_url'), ga4_measurement_id: str(form, 'ga4_measurement_id').toUpperCase() || undefined,
    placements: sites.flatMap((site) => sizes.map((size) => ({ site, size }))).slice(0, 100),
  });
  const out = await asOwner(s, 'tracking_plan_build', input);
  if (!out.ok) back('/websites/tracking', out.message);
  const id = await saveWork(await db(), s.clientId, 'tracking_plan', input, (out as { result: unknown }).result);
  redirect(`/websites/tracking?id=${id}`);
}

export async function websiteBookAction(form: FormData) {
  const s = await requireOwner();
  const [site, route] = str(form, 'deal').split('|');
  const out = await asOwner(s, 'payment_intent_create', defined({
    site, route_id: route, amount_ngn: amount(form, 'amount_ngn'), term_days: amount(form, 'term_days'),
    flight_start: str(form, 'flight_start'), committed_impressions: amount(form, 'committed_impressions'), description: str(form, 'description') || undefined,
  }));
  if (!out.ok) back('/websites/bookings', out.message);
  redirect(`/websites/bookings?booking=${encodeURIComponent((out as { result: { id: string } }).result.id)}`);
}

export async function websiteAuditAction(form: FormData) {
  const s = await requireOwner();
  const hours = str(form, 'clicks_by_hour') ? str(form, 'clicks_by_hour').split(/[\s,]+/).filter(Boolean).map(Number) : undefined;
  if (hours && (hours.length !== 24 || hours.some((h) => !Number.isFinite(h) || h < 0))) back('/websites/audit', 'Clicks by hour needs 24 numbers, one for each hour of the day.');
  const out = await asOwner(s, 'campaign_audit', defined({
    site: str(form, 'site'), format: str(form, 'format'), booking_id: str(form, 'booking_id') || undefined, size: str(form, 'size') || undefined,
    ad_server_impressions: amount(form, 'ad_server_impressions'), ad_server_clicks: amount(form, 'ad_server_clicks'), ga4_sessions: amount(form, 'ga4_sessions'),
    conversions: amount(form, 'conversions'), publisher_reported_impressions: amount(form, 'publisher_reported_impressions'), viewable_impressions: amount(form, 'viewable_impressions'),
    second_pageview_sessions: amount(form, 'second_pageview_sessions'), avg_session_seconds: amount(form, 'avg_session_seconds'), distinct_device_combos: amount(form, 'distinct_device_combos'),
    spend_ngn: amount(form, 'spend_ngn'), flight_days: amount(form, 'flight_days'), clicks_by_hour: hours,
  }));
  if (!out.ok) back('/websites/audit', out.message);
  redirect(`/websites/audit?audit=${(out as { result: { audit_id: number } }).result.audit_id}`);
}

// ---- Back office: direct bookings (moving held money) ---------------------------------------------------------

/** Runs a money tool as the back office, for the business that owns the booking (looked up, never taken from the form). */
async function asAdminFor(bookingId: string, tool: string, input: Record<string, unknown>) {
  await requireAdmin();
  const d = await db();
  const b = await d.one<{ client_id: string }>('SELECT client_id FROM open_web_bookings WHERE id = ?', [bookingId]);
  if (!b) back('/admin/bookings', 'No such booking.');
  const p = await (await import('./server.ts')).platform();
  const { runTool } = await import('../core/gate.ts');
  const { TOOLS } = await import('../core/tools/index.ts');
  return runTool(p, TOOLS, { clientId: b!.client_id, role: 'admin' }, tool, { request_id: crypto.randomUUID(), booking_id: bookingId, ...input });
}

export async function adminBookingFundAction(form: FormData) {
  const id = str(form, 'booking_id');
  const out = await asAdminFor(id, 'payment_mark_funded', { provider_ref: str(form, 'provider_ref') });
  if (!out.ok) back(`/admin/bookings?booking=${encodeURIComponent(id)}`, out.message);
  redirect(`/admin/bookings?booking=${encodeURIComponent(id)}&ok=funded`);
}

export async function adminBookingReleaseAction(form: FormData) {
  const id = str(form, 'booking_id');
  const out = await asAdminFor(id, 'payment_release_milestone', {
    milestone_id: str(form, 'milestone_id'),
    evidence: defined({ ad_server_impressions: amount(form, 'ad_server_impressions'), first_impression_on: str(form, 'first_impression_on') || undefined,
      audit_id: amount(form, 'audit_id'), note: str(form, 'note') }),
  });
  if (!out.ok) back(`/admin/bookings?booking=${encodeURIComponent(id)}`, out.message);
  redirect(`/admin/bookings?booking=${encodeURIComponent(id)}&ok=released`);
}

export async function adminBookingRefundAction(form: FormData) {
  const id = str(form, 'booking_id');
  const out = await asAdminFor(id, 'payment_refund', { reason: str(form, 'reason') });
  if (!out.ok) back(`/admin/bookings?booking=${encodeURIComponent(id)}`, out.message);
  redirect(`/admin/bookings?booking=${encodeURIComponent(id)}&ok=refunded`);
}

// ---- Connected TikTok and Google Ads accounts ------------------------------------------------------------------

const connPlatform = async (form: FormData) => {
  const { CONN_PLATFORMS } = await import('../services/connections/connections.ts');
  const p = str(form, 'platform');
  if (!(CONN_PLATFORMS as string[]).includes(p)) back('/connections', 'Unknown platform.');
  return p as 'meta' | 'tiktok' | 'google_ads';
};

export async function chooseConnectionAccountAction(form: FormData) {
  const s = await requireOwner();

  const p = await connPlatform(form);
  try {
    await connections().choose(s.clientId, p, str(form, 'account_id'));
  } catch (err) {
    back('/connections', err instanceof Error ? err.message : 'Could not choose that account.');
  }
  // First results straight away; the worker keeps them up to date daily.
  await connections().sync(s.clientId, p).catch(() => {});
  // Meta: read the account's ads for suggested interview answers.
  if (p === 'meta') {
    const { requestMetaSuggestions } = await import('../core/prefill.ts');
    await requestMetaSuggestions(await db(), s.clientId);
  }
  redirect(str(form, 'return') === 'interview' ? `/interview?connected=${p}` : '/connections');
}

export async function syncConnectionAction(form: FormData) {
  const s = await requireOwner();
  const p = await connPlatform(form);
  const from = form.get('return') === 'results' ? '/results' : '/connections';
  try {
    await connections().sync(s.clientId, p);
  } catch (err) {
    back(from, err instanceof Error ? err.message : 'Could not get results just now.');
  }
  redirect(`${from}?synced=1`);
}

export async function disconnectAction(form: FormData) {
  const s = await requireOwner();
  await connections().disconnect(s.clientId, await connPlatform(form));
  redirect('/connections?disconnected=1');
}

// ---- AI follow-up questions in the interview -------------------------------------------------------------------

/** Saves (or skips) one follow-up answer, then goes on to the next follow-up, or on from the interview. */
export async function saveFollowupAction(form: FormData) {
  const s = await requireOwner();
  const { answerFollowup } = await import('../core/followups.ts');
  const id = Number(str(form, 'id'));
  const skip = str(form, 'skip') === '1';
  const answer = skip ? null : str(form, 'answer');
  if (!skip && !answer) back(`/interview?followup=${id}`, 'Please answer before saving, or press Skip.');
  try {
    await answerFollowup(await db(), s.clientId, id, answer);
  } catch {
    back('/interview?review=1', 'That question is no longer available.');
  }
  revalidatePath('/interview');
  redirect(str(form, 'from') === 'review' ? '/interview?review=1' : '/interview');
}

export async function skipFollowupsAction() {
  const s = await requireOwner();
  const { skipRemaining } = await import('../core/followups.ts');
  await skipRemaining(await db(), s.clientId);
  redirect('/interview');
}

export async function askMoreFollowupsAction() {
  const s = await requireOwner();
  const { requestFollowups } = await import('../core/followups.ts');
  if (!(await requestFollowups(await db(), s.clientId))) back('/interview?review=1', 'You have had all the extra questions we can ask for now.');
  redirect('/interview');
}

// ---- Creative studio: pictures and videos for the ads ------------------------------------------------------------

export async function makeImagesAction(form: FormData) {
  const s = await requireOwner();
  const { creativeContext } = await import('../core/studio.ts');
  const campaign = str(form, 'campaign_id');
  try {
    const [hookId, platform] = [str(form, 'hook_id'), str(form, 'platform')];
    await media().requestImages(s.clientId, { campaignId: campaign, hookId, platform, context: await creativeContext(await db(), s.clientId, campaign, hookId, platform) });
  } catch (err) {
    back(`/campaigns/${campaign}/studio`, err instanceof Error ? err.message : 'Could not start.');
  }
  redirect(`/campaigns/${campaign}/studio`);
}

export async function makeVideoAction(form: FormData) {
  const s = await requireOwner();
  const campaign = str(form, 'campaign_id');
  try {
    await media().requestVideo(s.clientId, Number(str(form, 'creative_id')), amount(form, 'seconds') || null);
  } catch (err) {
    back(`/campaigns/${campaign}/studio`, err instanceof Error ? err.message : 'Could not start.');
  }
  redirect(`/campaigns/${campaign}/studio`);
}

export async function decideCreativeAction(form: FormData) {
  const s = await requireOwner();
  const campaign = str(form, 'campaign_id');
  const decision = str(form, 'decision') === 'accepted' ? 'accepted' : 'rejected';
  try {
    await media().decide(s.clientId, Number(str(form, 'creative_id')), decision, str(form, 'reason') || null);
  } catch (err) {
    back(`/campaigns/${campaign}/studio`, err instanceof Error ? err.message : 'Could not save that.');
  }
  redirect(`/campaigns/${campaign}/studio`);
}

export async function deleteAssetAction(form: FormData) {
  const s = await requireOwner();
  await media().deleteAsset(s.clientId, Number(str(form, 'asset_id')) || 0);
  redirect(`/campaigns/${str(form, 'campaign_id')}/studio`);
}

// ---- Publishing to the owner's own ad account (always paused) -------------------------------------------------

export async function publishAction(form: FormData) {
  const s = await requireOwner();
  const { requestPublish } = await import('../core/publish.ts');
  const campaign = str(form, 'campaign_id');
  const platform = str(form, 'platform') as 'meta' | 'tiktok' | 'google_ads';
  const num = (k: string) => Number(str(form, k).replace(/[^\d.]/g, ''));
  // One choice per ad: field ad_<hook id> = the kept picture or video, or empty to skip that ad.
  const ads = [...form.entries()].filter(([k, v]) => k.startsWith('ad_') && String(v)).map(([k, v]) => ({ hook_id: k.slice(3), creative_id: Number(v) }));
  try {
    await requestPublish(await db(), s.clientId, campaign, platform, {
      daily_budget: num('daily_budget'), start_date: str(form, 'start_date'), age_min: num('age_min'), age_max: num('age_max'),
      destination: (str(form, 'destination') || 'whatsapp') as 'whatsapp', whatsapp_number: str(form, 'whatsapp_number') || undefined,
      website_url: str(form, 'website_url') || undefined, page_id: str(form, 'page_id') || undefined, housing: str(form, 'housing') === '1', ads,
    });
  } catch (err) {
    back(`/campaigns/${campaign}/publish?platform=${platform}`, err instanceof Error ? err.message : 'Could not publish.');
  }
  redirect(`/campaigns/${campaign}/publish?platform=${platform}&sent=1`);
}

// ---- Website ads: banners, Google Ads on chosen sites, and the weekly per-site check ------------------------------

export async function removeGraphicAction(id: number) {
  const s = await requireOwner();
  const a = (await media().assets(s.clientId)).find((x) => x.id === Number(id) && x.kind === 'graphic');
  if (a) await media().deleteAsset(s.clientId, a.id);
}

export async function makeBannersAction(form: FormData) {
  const s = await requireOwner();
  const { bannerContext } = await import('../core/studio.ts');
  try {
    const briefId = Number(str(form, 'brief_id')) || null;
    // The photo: an earlier picture the owner kept (kept:<id>), the photo of an earlier set (set:<id>), or a new one.
    const [from, n] = str(form, 'photo').split(':');
    await media().requestBanners(s.clientId, { briefId, sourceCreativeId: from === 'kept' ? Number(n) || null : null, sourceSetId: from === 'set' ? Number(n) || null : null,
      headline: str(form, 'headline'), cta: str(form, 'cta'),
      design: { style: str(form, 'style'), colour: str(form, 'colour'), font: str(form, 'font'), effect: str(form, 'effect'), focus: str(form, 'focus'), badge: str(form, 'badge'), graphics: form.getAll('graphics').map(String) } as Partial<BannerDesign>,
      context: await bannerContext(await db(), s.clientId, briefId) });
  } catch (err) {
    back(`/websites/creative?id=${Number(str(form, 'brief_id')) || ''}`, err instanceof Error ? err.message : 'Could not start.');
  }
  redirect(`/websites/creative?id=${Number(str(form, 'brief_id')) || ''}&banners=1#banners`);
}

export async function publishDisplayAction(form: FormData) {
  const s = await requireOwner();
  const { requestDisplay } = await import('../core/openweb/display.ts');
  try {
    await requestDisplay(await db(), s.clientId, {
      sites: form.getAll('sites').map(String).filter(Boolean).slice(0, 20), banner_set_id: Number(str(form, 'banner_set_id')),
      daily_budget: Number(str(form, 'daily_budget').replace(/[^\d.]/g, '')), start_date: str(form, 'start_date'),
      destination: str(form, 'destination') === 'website' ? 'website' : str(form, 'destination') === 'channel' ? 'channel' : 'whatsapp',
      whatsapp_number: str(form, 'whatsapp_number') || undefined, website_url: str(form, 'website_url') || undefined, channel_url: str(form, 'channel_url') || undefined,
    });
  } catch (err) {
    back('/websites/google', err instanceof Error ? err.message : 'Could not start.');
  }
  redirect('/websites/google?sent=1');
}

export async function pullSiteWeekAction(form: FormData) {
  const s = await requireOwner();
  const { pullWeek } = await import('../core/openweb/display.ts');
  try {
    await pullWeek(await db(), s.clientId, Number(str(form, 'web_campaign_id')));
  } catch (err) {
    back('/websites/audit', err instanceof Error ? err.message : 'Could not get the numbers from Google Ads.');
  }
  redirect('/websites/audit?pulled=1');
}

export async function recordSiteResultsAction(form: FormData) {
  const s = await requireOwner();
  const { recordResults } = await import('../core/openweb/display.ts');
  const id = Number(str(form, 'web_campaign_id'));
  for (const [k, v] of form.entries()) {
    if (!k.startsWith('results_') || String(v).trim() === '') continue;
    await recordResults(await db(), s.clientId, id, k.slice(8), Number(String(v).replace(/[^\d]/g, '')));
  }
  redirect('/websites/audit?counted=1');
}
