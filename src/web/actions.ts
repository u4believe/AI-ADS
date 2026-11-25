'use server';
/**
 * Every server action checks the session itself: actions are reachable by direct POST.
 * The business always comes from the session, never from the form.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { AuthError, deleteAccount, logout, requestCode, verifyCode } from '../core/auth.ts';
import { handleWebhook, startCheckout } from '../core/billing.ts';
import { choosePath, setCurrency, setPaymentTick, tickStep } from '../core/adaccount.ts';
import { enqueue } from '../core/pipeline/jobs.ts';
import type { StageName } from '../core/pipeline/stages.ts';
import { usageFor } from '../core/usage.ts';
import { asOwner, db, requireAdmin, requireOwner, SESSION_COOKIE } from './server.ts';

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
    // Local only: simulates Paystack's checkout and webhook so the flow can be tried without keys.
    const d = await db();
    const plan = await d.one<{ price_kobo: number }>('SELECT price_kobo FROM plans WHERE code = ?', [planCode]);
    if (!plan) back('/plan', 'Unknown plan.');
    const reference = `dev_${Date.now()}`;
    await d.run("INSERT INTO payments (reference, client_id, plan_code, amount_kobo, status) VALUES (?,?,?,?, 'pending')", [reference, s.clientId, planCode, plan!.price_kobo]);
    await handleWebhook(d, { event: 'charge.success', data: { reference, amount: plan!.price_kobo, currency: 'NGN', customer: { customer_code: `dev_${s.clientId}` } } });
    redirect('/plan/return?reference=' + reference);
  }
  if (!s.email) back('/plan', 'Your account has no email address for the receipt.');
  const base = process.env.AIADS_PUBLIC_URL ?? 'http://localhost:3000';
  let url: string;
  try {
    ({ url } = await startCheckout(await db(), { clientId: s.clientId, email: s.email!, planCode, callbackUrl: `${base}/plan/return` }));
  } catch (err) {
    console.error(err);
    back('/plan', 'We could not start the payment. Please try again in a minute.');
  }
  redirect(url!);
}

// ---- Interview --------------------------------------------------------------

export async function saveAnswerAction(form: FormData) {
  const s = await requireOwner();
  const question = str(form, 'question');
  const out = await asOwner(s, 'save_interview_answer', { question, answer: str(form, 'answer') });
  if (!out.ok) back(`/interview?q=${question}`, out.message.replace(/^Invalid input for save_interview_answer — answer: /, ''));
  revalidatePath('/interview');
  redirect(str(form, 'next') || '/interview');
}

// ---- Campaigns ---------------------------------------------------------------

async function queue(clientId: string, campaignId: string, stage: StageName, requestedBy: 'owner' | 'admin' = 'owner') {
  await enqueue(await db(), { clientId, campaignId, stage, requestedBy });
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function startCampaignAction(form: FormData) {
  const s = await requireOwner();
  const d = await db();
  const usage = await usageFor(d, s.clientId);
  if (!usage.active) back('/margin', 'Choose a plan first — campaigns are written once your plan is active.');
  const limit = await d.one<{ allowed: number; used: number }>(
    `SELECT p.campaigns_per_period AS allowed, (SELECT COUNT(*)::int FROM campaigns c WHERE c.client_id = s.client_id AND c.created_at >= s.period_start) AS used
     FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.client_id = ?`, [s.clientId]);
  if (limit && limit.used >= limit.allowed) back('/margin', `Your plan includes ${limit.allowed} campaigns per month and you have used them all. Upgrade your plan to start another.`);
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
