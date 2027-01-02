/**
 * Where a tap on a banner takes people: a WhatsApp chat, a WhatsApp group or channel, Telegram, a web page, Instagram or a
 * phone call. Owners type what they have (a link, an @name, a number); this turns it into the link the banner uses.
 */
export const DESTINATIONS = ['whatsapp', 'whatsapp_group', 'telegram', 'landing_page', 'instagram', 'call'] as const;
export type DestinationKind = (typeof DESTINATIONS)[number];

export class DestinationError extends Error {}

const asUrl = (t: string): URL | null => { try { return new URL(/^[a-z][a-z\d+.-]*:/i.test(t) ? t : `https://${t}`); } catch { return null; } };
const host = (u: URL) => u.hostname.replace(/^www\./, '').toLowerCase();

/** The phone number for a wa.me or tel: link. A Nigerian number typed as 0803… gets its country code. */
export function phoneDigits(number: string): string {
  const d = number.replace(/\D/g, '');
  return /^0[789]\d{9}$/.test(d) ? `234${d.slice(1)}` : d.replace(/^00/, '');
}

/** What the owner typed, as the full https link for this kind of place. */
export function destinationUrl(kind: 'whatsapp_group' | 'telegram' | 'landing_page' | 'instagram', typed: string): string {
  const t = typed.trim();
  if (kind === 'telegram') {
    if (/^@?[a-z]\w{3,31}$/i.test(t)) return `https://t.me/${t.replace('@', '')}`;
    const u = asUrl(t);
    if (!u || u.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(host(u)) || u.pathname.length < 3) throw new DestinationError('Give your Telegram name (like @yourshop) or link (like https://t.me/yourshop).');
    return `https://t.me${u.pathname}${u.search}`;
  }
  if (kind === 'instagram') {
    if (/^@?[\w.]{1,30}$/.test(t) && !/^(www\.)?instagram\.com$/i.test(t)) return `https://instagram.com/${t.replace('@', '')}`;
    const u = asUrl(t);
    if (!u || u.protocol !== 'https:' || host(u) !== 'instagram.com' || u.pathname.length < 2) throw new DestinationError('Give your Instagram name (like @yourshop) or the link to your page.');
    return u.toString();
  }
  const u = asUrl(t);
  if (kind === 'whatsapp_group') {
    const ok = u?.protocol === 'https:' && ((host(u) === 'chat.whatsapp.com' && u.pathname.length > 10) || (host(u) === 'whatsapp.com' && u.pathname.startsWith('/channel/') && u.pathname.length > 12));
    if (!ok) throw new DestinationError('Paste the invite link of your WhatsApp group (https://chat.whatsapp.com/…) or channel (https://whatsapp.com/channel/…).');
    return u.toString();
  }
  if (!u || !/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new DestinationError('Give the address of your web page, like https://yourshop.com.');
  return u.toString();
}
