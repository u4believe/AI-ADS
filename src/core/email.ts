/**
 * Sending email: login codes and plan reminders. One provider, chosen in settings:
 *   EMAIL_PROVIDER=resend  (RESEND_API_KEY)  — https://resend.com/docs/api-reference/emails/send-email
 *   EMAIL_PROVIDER=brevo   (BREVO_API_KEY)   — https://developers.brevo.com/reference/sendtransacemail
 *   EMAIL_PROVIDER=smtp    (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD) — any SMTP server, e.g. Gmail with an
 *                          app password: fine for testing; Gmail limits sending and rewrites the sender to the account.
 * With keys for both Resend and Brevo, EMAIL_PROVIDER goes first and the other takes over for any email it does not
 * accept: its daily quota is used up, it is down, or it does not answer in time.
 * EMAIL_FROM is the sender, e.g. "Craft <hello@yourdomain.ng>"; its domain must be verified with each provider used.
 * With no provider, emails are printed on the server — on a developer's machine only; production refuses.
 */
import nodemailer from 'nodemailer';
import { log } from '../platform/observe.ts';
import type { Db } from './db.ts';

export interface EmailMessage { to: string; subject: string; text: string; html: string }
export interface SendResult { provider: string; id: string | null }
export interface EmailProvider { name: string; send(m: EmailMessage, idempotencyKey?: string): Promise<SendResult> }

/** Something the owner can be told plainly: email is not set up, or the provider would not take the message. */
export class EmailError extends Error {}

const APP = () => process.env.NEXT_PUBLIC_APP_NAME ?? 'Craft';

/** "Craft <hello@craft.ng>" → name and address. A bare address gets the app's name. */
export function parseFrom(raw: string | undefined): { name: string; email: string } {
  const s = (raw ?? '').trim();
  const m = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(s);
  if (m) return { name: m[1].replace(/^"|"$/g, '').trim() || APP(), email: m[2] };
  if (/^[^\s@]+@[^\s@]+$/.test(s)) return { name: APP(), email: s };
  throw new EmailError('EMAIL_FROM must be an address such as "Craft <hello@yourdomain.ng>".');
}

/** A provider that hangs must not keep an owner waiting for a sign-in code. */
const TIMEOUT_MS = 10_000;

async function failure(res: Response, provider: string): Promise<EmailError> {
  const body = await res.json().catch(() => ({})) as { message?: string; code?: string; name?: string };
  // Provider messages say what is wrong (unverified domain, bad address); they never contain the key.
  return new EmailError(`${provider} refused the email (${res.status}${body.code ? `, ${body.code}` : ''}): ${body.message ?? 'no reason given'}`);
}

export function resendProvider(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): EmailProvider {
  const sender = parseFrom(from);
  return {
    name: 'resend',
    async send(m, idempotencyKey) {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey.slice(0, 256) } : {}) },
        body: JSON.stringify({ from: `${sender.name} <${sender.email}>`, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
      });
      if (!res.ok) throw await failure(res, 'Resend');
      const body = await res.json().catch(() => ({})) as { id?: string };
      return { provider: 'resend', id: body.id ?? null };
    },
  };
}

export function brevoProvider(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): EmailProvider {
  const sender = parseFrom(from);
  return {
    name: 'brevo',
    async send(m) {
      const res = await fetchImpl('https://api.brevo.com/v3/smtp/email', {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: sender.name, email: sender.email }, to: [{ email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text }),
      });
      if (!res.ok) throw await failure(res, 'Brevo');
      const body = await res.json().catch(() => ({})) as { messageId?: string };
      return { provider: 'brevo', id: body.messageId ?? null };
    },
  };
}

/**
 * Tries each provider in turn until one takes the email. A provider that timed out may still have sent it, so a rare
 * email can arrive twice; that is better than an owner who cannot sign in.
 */
export function withBackup(providers: EmailProvider[]): EmailProvider {
  if (providers.length === 1) return providers[0];
  return {
    name: providers.map((p) => p.name).join(', then '),
    async send(m, idempotencyKey) {
      const reasons: string[] = [];
      for (const p of providers) {
        try {
          const sent = await p.send(m, idempotencyKey);
          if (reasons.length) log('warn', `email sent through the backup, ${p.name}`, { reason: hideAddresses(reasons.join(' | ')) });
          return sent;
        } catch (err) {
          reasons.push(err instanceof EmailError ? err.message : `${p.name} did not answer: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      throw new EmailError(reasons.join(' | '));
    },
  };
}
const hideAddresses = (s: string) => s.replace(/[^\s@<>(]+@[^\s@>)]+/g, '<address>').slice(0, 500);

export interface SmtpSettings { host: string; port: number; user: string; password: string }

/**
 * Any SMTP server. Port 465 uses TLS from the start; 587 (and others) must upgrade with STARTTLS, so the password is
 * never sent in the clear. Errors keep the server's reason (e.g. "Username and Password not accepted"), never the password.
 */
export function smtpProvider(settings: SmtpSettings, from: string, transport?: { sendMail(o: object): Promise<{ messageId?: string }> }): EmailProvider {
  const sender = parseFrom(from);
  const mailer = transport ?? nodemailer.createTransport({
    host: settings.host, port: settings.port, secure: settings.port === 465, requireTLS: settings.port !== 465,
    auth: { user: settings.user, pass: settings.password },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  return {
    name: 'smtp',
    async send(m) {
      try {
        const info = await mailer.sendMail({ from: { name: sender.name, address: sender.email }, to: m.to, subject: m.subject, text: m.text, html: m.html });
        return { provider: 'smtp', id: info.messageId ?? null };
      } catch (err) {
        const e = err as { message?: string; responseCode?: number };
        throw new EmailError(`The SMTP server refused the email${e.responseCode ? ` (${e.responseCode})` : ''}: ${String(e.message ?? err).split('\n')[0].slice(0, 300)}`);
      }
    },
  };
}

/** Prints the email on the server. For a developer's machine only. */
export const consoleProvider: EmailProvider = {
  name: 'console',
  async send(m) {
    console.log(`\n  Email to ${m.to}: ${m.subject}\n  ${m.text.split('\n').join('\n  ')}\n`);
    return { provider: 'console', id: null };
  },
};

/** The provider from settings. Production without one is refused, rather than silently printing codes to a log. */
export function emailFromEnv(fetchImpl: typeof fetch = fetch): EmailProvider {
  const choice = (process.env.EMAIL_PROVIDER ?? (process.env.RESEND_API_KEY ? 'resend' : process.env.BREVO_API_KEY ? 'brevo' : '')).toLowerCase();
  const from = process.env.EMAIL_FROM;
  if (choice === 'resend' || choice === 'brevo') {
    const key = choice === 'resend' ? process.env.RESEND_API_KEY : process.env.BREVO_API_KEY;
    if (!key) throw new EmailError(`EMAIL_PROVIDER is ${choice} but ${choice === 'resend' ? 'RESEND_API_KEY' : 'BREVO_API_KEY'} is not set.`);
    if (!from) throw new EmailError('Set EMAIL_FROM, e.g. "Craft <hello@yourdomain.ng>".');
    const make = (name: 'resend' | 'brevo', k: string) => (name === 'resend' ? resendProvider(k, from, fetchImpl) : brevoProvider(k, from, fetchImpl));
    const other = choice === 'resend' ? 'brevo' : 'resend';
    const otherKey = other === 'resend' ? process.env.RESEND_API_KEY : process.env.BREVO_API_KEY;
    return withBackup([make(choice, key), ...(otherKey ? [make(other, otherKey)] : [])]);
  }
  if (choice === 'smtp') {
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER?.trim();
    // Google shows app passwords in groups of four with spaces; the spaces are not part of it.
    const password = process.env.SMTP_PASSWORD?.replace(/\s+/g, '');
    const port = Number(process.env.SMTP_PORT ?? 465);
    const missing = [!host && 'SMTP_HOST', !user && 'SMTP_USER', !password && 'SMTP_PASSWORD'].filter(Boolean);
    if (missing.length) throw new EmailError(`EMAIL_PROVIDER is smtp but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not set.`);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EmailError('SMTP_PORT must be a port number, e.g. 465 or 587.');
    // Gmail only sends as the signed-in account (or its verified aliases), so the account is the default sender.
    return smtpProvider({ host: host!, port, user: user!, password: password! }, from || user!);
  }
  if (choice && choice !== 'console') throw new EmailError(`Unknown EMAIL_PROVIDER "${choice}". Use resend, brevo or smtp.`);
  if (process.env.NODE_ENV === 'production') throw new EmailError('Email is not set up on this server (EMAIL_PROVIDER), so login codes cannot be sent.');
  return consoleProvider;
}

/**
 * Sends one email and logs it. With a dedupe key, an email already sent for that key is not sent again (a plan
 * reminder once per period); the key also goes to the provider where it supports idempotency.
 */
export async function sendEmail(db: Db, m: EmailMessage, o: { kind: string; clientId?: string | null; dedupeKey?: string; provider?: EmailProvider }): Promise<'sent' | 'already_sent'> {
  if (o.dedupeKey && await db.one("SELECT 1 FROM email_log WHERE dedupe_key = ? AND status = 'sent'", [o.dedupeKey])) return 'already_sent';
  const provider = o.provider ?? emailFromEnv();
  try {
    const r = await provider.send(m, o.dedupeKey);
    await db.run(`INSERT INTO email_log (client_id, to_address, kind, dedupe_key, provider, provider_id, status) VALUES (?,?,?,?,?,?, 'sent')
                  ON CONFLICT (dedupe_key) WHERE status = 'sent' AND dedupe_key IS NOT NULL DO NOTHING`,
      [o.clientId ?? null, m.to, o.kind, o.dedupeKey ?? null, r.provider, r.id]);
    return 'sent';
  } catch (err) {
    await db.run("INSERT INTO email_log (client_id, to_address, kind, dedupe_key, provider, status, error) VALUES (?,?,?,?,?, 'failed', ?)",
      [o.clientId ?? null, m.to, o.kind, o.dedupeKey ?? null, provider.name, (err instanceof Error ? err.message : String(err)).slice(0, 1000)]);
    throw err instanceof EmailError ? err : new EmailError(`The email could not be sent: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---- The emails ----------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A plain, readable layout that survives every mail app: one column, no images, the important line large. */
function layout(title: string, lines: string[], big?: string, button?: { label: string; url: string }): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Helvetica,Arial,sans-serif;color:#18181b">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px">
<div style="font-weight:800;font-size:18px">${esc(APP())}</div>
<h1 style="font-size:20px;margin:20px 0 8px">${esc(title)}</h1>
${big ? `<div style="font-size:34px;font-weight:800;letter-spacing:8px;margin:18px 0;color:#db2777">${esc(big)}</div>` : ''}
${lines.map((l) => `<p style="font-size:15px;line-height:1.55;margin:10px 0">${esc(l)}</p>`).join('')}
${button ? `<p style="margin:22px 0 8px"><a href="${esc(button.url)}" style="background:#18181b;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:600;display:inline-block">${esc(button.label)}</a></p>` : ''}
</div></body></html>`;
}

export function loginCodeEmail(to: string, code: string, minutes: number): EmailMessage {
  const lines = [`Your ${APP()} sign-in code is ${code}. It works for ${minutes} minutes.`, 'If you did not ask for it, ignore this email: nobody can sign in without the code.'];
  return { to, subject: `${code} is your ${APP()} sign-in code`, text: lines.join('\n\n'), html: layout('Your sign-in code', [`It works for ${minutes} minutes.`, lines[1]], code) };
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

export function planEndingEmail(to: string, a: { planName: string; periodEnd: string; daysLeft: number; payUrl: string }): EmailMessage {
  const when = a.daysLeft <= 1 ? 'tomorrow' : `in ${a.daysLeft} days`;
  const lines = [
    `Your ${a.planName} plan ends ${when}, on ${day(a.periodEnd)}.`,
    'It will not renew, so nothing more is charged. To keep writing campaigns, choose a plan before then.',
  ];
  return { to, subject: `Your ${APP()} plan ends ${when}`, text: `${lines.join('\n\n')}\n\nPay here: ${a.payUrl}`, html: layout(`Your plan ends ${when}`, lines, undefined, { label: 'Keep my plan', url: a.payUrl }) };
}

export function planEndedEmail(to: string, a: { planName: string; periodEnd: string; payUrl: string }): EmailMessage {
  const lines = [
    `Your ${a.planName} plan ended on ${day(a.periodEnd)}. Your campaigns and packages are still there.`,
    'To write new campaigns, choose a plan again. If a renewal payment failed, check your card.',
  ];
  return { to, subject: `Your ${APP()} plan has ended`, text: `${lines.join('\n\n')}\n\nPay here: ${a.payUrl}`, html: layout('Your plan has ended', lines, undefined, { label: 'Choose a plan', url: a.payUrl }) };
}
