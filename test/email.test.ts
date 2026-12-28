import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteAccount, requestCode, AuthError, verifyCode } from '../src/core/auth.ts';
import { brevoProvider, emailFromEnv, EmailError, parseFrom, resendProvider, sendEmail, smtpProvider, type EmailMessage, type EmailProvider } from '../src/core/email.ts';
import { queuePlanReminders } from '../src/services/billing/reminders.ts';
import { setup } from './helpers.ts';

const p = await setup();
/** Billing queues the reminders; core emails them. */
const sendPlanReminders = async (_db: unknown, o: { provider: EmailProvider; now?: Date }) => {
  await queuePlanReminders(p.billingDb, { now: o.now });
  await p.pump({ provider: o.provider, now: o.now ? () => o.now! : undefined });
};

/** A stand-in provider that records what it was asked to send. */
function recorder(fail?: (m: EmailMessage) => Error | undefined): EmailProvider & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return { name: 'test', sent, async send(m) { const e = fail?.(m); if (e) throw e; sent.push(m); return { provider: 'test', id: `msg_${sent.length}` }; } };
}

/** A stand-in fetch that records the request and answers with the given status and body. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  return { f, calls };
}
const message: EmailMessage = { to: 'ada@example.com', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' };

test('Resend and Brevo get the request their docs describe; their refusals are reported plainly', async () => {
  const r = fakeFetch(200, { id: 'abc' });
  assert.deepEqual(await resendProvider('re_key', 'Craft <hello@craft.ng>', r.f).send(message, 'login:1'), { provider: 'resend', id: 'abc' });
  assert.equal(r.calls[0].url, 'https://api.resend.com/emails');
  const rh = r.calls[0].init.headers as Record<string, string>;
  assert.equal(rh.Authorization, 'Bearer re_key');
  assert.equal(rh['Idempotency-Key'], 'login:1');
  assert.deepEqual(JSON.parse(String(r.calls[0].init.body)), { from: 'Craft <hello@craft.ng>', to: ['ada@example.com'], subject: 'Hi', html: '<p>Hello</p>', text: 'Hello' });

  const b = fakeFetch(201, { messageId: '<m1@relay>' });
  assert.deepEqual(await brevoProvider('xkeysib', 'hello@craft.ng', b.f).send(message), { provider: 'brevo', id: '<m1@relay>' });
  assert.equal(b.calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal((b.calls[0].init.headers as Record<string, string>)['api-key'], 'xkeysib');
  assert.deepEqual(JSON.parse(String(b.calls[0].init.body)), { sender: { name: 'Craft', email: 'hello@craft.ng' }, to: [{ email: 'ada@example.com' }], subject: 'Hi', htmlContent: '<p>Hello</p>', textContent: 'Hello' });

  const refused = fakeFetch(400, { code: 'invalid_parameter', message: 'DNS records not properly configured' });
  await assert.rejects(brevoProvider('k', 'hello@craft.ng', refused.f).send(message), (e: unknown) => e instanceof EmailError && /Brevo refused.*400.*DNS records/.test(e.message));
  assert.throws(() => parseFrom('not an address'), EmailError);
  assert.deepEqual(parseFrom('"Craft Team" <team@craft.ng>'), { name: 'Craft Team', email: 'team@craft.ng' });
});

test('settings: a provider needs its key and a sender; production without one refuses instead of printing codes', () => {
  const keep = { ...process.env };
  try {
    for (const k of ['EMAIL_PROVIDER', 'RESEND_API_KEY', 'BREVO_API_KEY', 'EMAIL_FROM']) delete process.env[k];
    assert.equal(emailFromEnv().name, 'console');
    process.env.EMAIL_PROVIDER = 'resend';
    assert.throws(() => emailFromEnv(), /RESEND_API_KEY/);
    process.env.RESEND_API_KEY = 're_x';
    assert.throws(() => emailFromEnv(), /EMAIL_FROM/);
    process.env.EMAIL_FROM = 'Craft <hello@craft.ng>';
    assert.equal(emailFromEnv().name, 'resend');
    delete process.env.EMAIL_PROVIDER;
    assert.equal(emailFromEnv().name, 'resend', 'a key alone picks its provider');
    delete process.env.RESEND_API_KEY;
    (process.env as Record<string, string>).NODE_ENV = 'production';
    assert.throws(() => emailFromEnv(), /not set up/);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
  }
});

test('login codes are emailed; a failed send is not counted and the owner is told plainly', async () => {
  const mail = recorder();
  let code = '';
  await requestCode(p.db, 'new.owner@example.com', async (to, c) => {
    code = c;
    await sendEmail(p.db, { to, subject: `${c} is your code`, text: c, html: c }, { kind: 'login_code', provider: mail });
  });
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].subject, new RegExp(code));
  assert.ok((await verifyCode(p.db, 'new.owner@example.com', code)).token);

  // The provider is down: the owner sees a plain message, and the undelivered code is gone.
  const down = recorder(() => new Error('connect ECONNREFUSED'));
  await assert.rejects(
    requestCode(p.db, 'unlucky@example.com', async (to, c) => { await sendEmail(p.db, { to, subject: c, text: c, html: c }, { kind: 'login_code', provider: down }); }),
    (e: unknown) => e instanceof AuthError && /could not send your code/.test(e.message));
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM login_codes WHERE identifier = 'unlucky@example.com'"))!.n, 0);
  assert.equal((await p.db.one<{ status: string }>("SELECT status FROM email_log WHERE to_address = 'unlucky@example.com'"))!.status, 'failed');
});

test('plan reminders: 3 days before the end and once after, never twice for the same period', async () => {
  const { userId } = await verifyAfterCode('renewer@example.com');
  const client = (await p.db.one<{ id: string }>('SELECT id FROM businesses WHERE user_id = ?', [userId]))!.id;
  const now = new Date('2026-12-16T09:00:00Z');
  const setEnd = (iso: string) => p.billingDb.run(
    `INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end) VALUES (?, 'starter', 'active', ?::timestamptz - interval '30 days', ?)
     ON CONFLICT (client_id) DO UPDATE SET period_end = EXCLUDED.period_end`, [client, iso, iso]);
  const mail = recorder();
  const mine = () => mail.sent.filter((m) => m.to === 'renewer@example.com');

  await setEnd('2026-12-25T09:00:00Z');                    // 9 days left: nothing yet
  await sendPlanReminders(p.db, { provider: mail, now });
  assert.equal(mine().length, 0);

  await setEnd('2026-12-18T09:00:00Z');                    // 2 days left: one reminder, even if the job runs again
  await sendPlanReminders(p.db, { provider: mail, now });
  await sendPlanReminders(p.db, { provider: mail, now });
  assert.equal(mine().length, 1);
  assert.match(mine()[0].subject, /ends in 2 days/);
  assert.match(mine()[0].text, /\/plan/);

  await sendPlanReminders(p.db, { provider: mail, now: new Date('2026-12-19T09:00:00Z') });   // ended yesterday
  assert.equal(mine().length, 2);
  assert.match(mine()[1].subject, /has ended/);

  await setEnd('2027-01-17T09:00:00Z');                    // paid again: the new period gets its own reminders
  await sendPlanReminders(p.db, { provider: mail, now: new Date('2027-01-15T09:00:00Z') });
  assert.equal(mine().length, 3);

  // Deleting the account removes every email record for that address.
  await deleteAccount(p.db, userId);
  assert.equal((await p.db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM email_log WHERE to_address = 'renewer@example.com'"))!.n, 0);
});

async function verifyAfterCode(email: string) {
  let code = '';
  await requestCode(p.db, email, async (_to, c) => { code = c; });
  return verifyCode(p.db, email, code);
}

test('SMTP (e.g. Gmail): sends from the account by default; a refused login is reported without the password', async () => {
  const sent: any[] = [];
  const ok = smtpProvider({ host: 'smtp.gmail.com', port: 465, user: 'me@gmail.com', password: 'x' }, 'Craft <me@gmail.com>',
    { async sendMail(o: object) { sent.push(o); return { messageId: '<abc@gmail.com>' }; } });
  assert.deepEqual(await ok.send(message), { provider: 'smtp', id: '<abc@gmail.com>' });
  assert.deepEqual(sent[0], { from: { name: 'Craft', address: 'me@gmail.com' }, to: 'ada@example.com', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' });

  const refused = smtpProvider({ host: 'smtp.gmail.com', port: 465, user: 'me@gmail.com', password: 'secretpass' }, 'me@gmail.com',
    { async sendMail() { throw Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted.\nLearn more'), { responseCode: 535 }); } });
  await assert.rejects(refused.send(message), (e: unknown) => e instanceof EmailError && /\(535\).*Username and Password not accepted/.test(e.message) && !e.message.includes('secretpass'));

  const keep = { ...process.env };
  try {
    for (const k of ['EMAIL_PROVIDER', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_PORT', 'EMAIL_FROM', 'RESEND_API_KEY', 'BREVO_API_KEY']) delete process.env[k];
    process.env.EMAIL_PROVIDER = 'smtp';
    assert.throws(() => emailFromEnv(), /SMTP_HOST, SMTP_USER, SMTP_PASSWORD are not set/);
    Object.assign(process.env, { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'me@gmail.com', SMTP_PASSWORD: 'abcd efgh ijkl mnop' });
    assert.equal(emailFromEnv().name, 'smtp', 'no EMAIL_FROM needed: the account is the sender');
    process.env.SMTP_PORT = 'abc';
    assert.throws(() => emailFromEnv(), /SMTP_PORT/);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
  }
});
