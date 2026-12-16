/**
 * Fetching other people's websites safely. Craft fetches whatever site an owner pastes (and the exchanges that
 * site's ads.txt names), so every request is checked so it can never reach Craft's own network: only http(s) on
 * the standard ports, only public internet addresses — checked when the name is resolved, at every redirect, and
 * at the moment of connecting (so a name that changes address mid-request cannot slip through). Size and time capped.
 */
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';
import { config } from './config.ts';

export type FetchTextResult = {
  ok: boolean;
  status: number;
  url: string;
  finalUrl: string;
  text: string;
  truncated: boolean;
  error?: string;
};

export class BlockedAddress extends Error {}

// ---- Which addresses are public ---------------------------------------------------------------------------

const v4 = (ip: string) => ip.split('.').reduce((n, o) => (n << 8n) + BigInt(Number(o)), 0n);
const inV4 = (ip: string, cidr: string) => {
  const [base, bits] = cidr.split('/');
  const shift = 32n - BigInt(Number(bits));
  return (v4(ip) >> shift) === (v4(base) >> shift);
};
const PRIVATE_V4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'];

function expandV6(ip: string): bigint | null {
  let s = ip.toLowerCase().split('%')[0];
  const v4tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4tail) {
    const n = v4(v4tail[1]);
    s = s.slice(0, -v4tail[1].length) + `${(n >> 16n).toString(16)}:${(n & 0xffffn).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
  const groups = t === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8) return null;
  return groups.reduce((n, g) => (n << 16n) + BigInt(parseInt(g || '0', 16)), 0n);
}

/** True only for addresses on the public internet. */
export function isPublicAddress(ip: string): boolean {
  if (isIP(ip) === 4) return !PRIVATE_V4.some((c) => inV4(ip, c)) && ip !== '255.255.255.255';
  if (isIP(ip) !== 6) return false;
  const n = expandV6(ip);
  if (n === null) return false;
  const top = (bits: number) => n >> BigInt(128 - bits);
  if (n === 0n || n === 1n) return false;                         // :: and ::1
  if (top(96) === 0xffffn) {                                       // ::ffff:a.b.c.d — judge the IPv4 address
    const a = n & 0xffffffffn;
    return isPublicAddress([24n, 16n, 8n, 0n].map((s) => String((a >> s) & 255n)).join('.'));
  }
  if (top(96) === 0x0064ff9b0000000000000000n) return false;      // 64:ff9b::/96 (NAT64 to anywhere)
  if (top(7) === 0x7en || top(10) === 0x3fan || top(8) === 0xffn) return false; // fc00::/7, fe80::/10, ff00::/8
  if (top(32) === 0x20010db8n) return false;                      // 2001:db8::/32 documentation
  return true;
}

/** Resolves a name and refuses it if any of its addresses is not public. Used for the actual connection. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, family: (options as { family?: number }).family ?? 0 }, (err, addresses) => {
    if (err) return (callback as any)(err);
    const list = addresses as { address: string; family: number }[];
    const bad = list.find((a) => !isPublicAddress(a.address));
    if (!list.length || bad) return (callback as any)(new BlockedAddress(`${hostname} resolves to a non-public address; refusing to connect.`));
    if ((options as { all?: boolean }).all) return (callback as any)(null, list);
    (callback as any)(null, list[0].address, list[0].family);
  });
};

/** Checks a URL before any request: scheme, port, and (for a literal address) that it is public. */
export function checkUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BlockedAddress(`Not a usable web address: ${raw}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new BlockedAddress(`Only web addresses (http/https) can be fetched: ${raw}`);
  if (u.username || u.password) throw new BlockedAddress('Web addresses with a login in them are not fetched.');
  if (u.port && !['80', '443'].includes(u.port)) throw new BlockedAddress(`Only the standard web ports are fetched, not :${u.port}.`);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw new BlockedAddress(`${host} is not a public internet address.`);
  if (!isIP(host) && (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|intranet)$/i.test(host) || host === 'localhost')) {
    throw new BlockedAddress(`${host} is not a public website.`);
  }
  return u;
}

// ---- The fetcher -----------------------------------------------------------------------------------------

const MAX_REDIRECTS = 5;

/** One GET with redirects followed by hand, each hop checked. Never throws: failures come back as ok: false. */
async function safeFetchText(url: string, opts: { maxBytes?: number; accept?: string } = {}): Promise<FetchTextResult> {
  const maxBytes = opts.maxBytes ?? config.maxHtmlBytes;
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const u = checkUrl(current);
      const res = await getOnce(u, maxBytes, opts.accept);
      if (res.redirect) {
        current = new URL(res.redirect, u).toString();
        continue;
      }
      return { ok: res.status >= 200 && res.status < 300, status: res.status, url, finalUrl: current, text: res.text, truncated: res.truncated };
    }
    return { ok: false, status: 0, url, finalUrl: current, text: '', truncated: false, error: `More than ${MAX_REDIRECTS} redirects.` };
  } catch (err) {
    return { ok: false, status: 0, url, finalUrl: current, text: '', truncated: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function getOnce(u: URL, maxBytes: number, accept?: string): Promise<{ status: number; redirect?: string; text: string; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method: 'GET', lookup: safeLookup, timeout: config.fetchTimeoutMs,
      headers: {
        'user-agent': config.userAgent,
        accept: accept ?? 'text/html,text/plain,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'en-NG,en;q=0.9',
        'accept-encoding': 'gzip, deflate, br',
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ status, redirect: res.headers.location, text: '', truncated: false });
      }
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks: Buffer[] = [];
      let received = 0;
      let truncated = false;
      body.on('data', (c: Buffer) => {
        if (truncated) return;
        received += c.length;
        if (received > maxBytes) {
          chunks.push(c.subarray(0, c.length - (received - maxBytes)));
          truncated = true;
          req.destroy();
          resolve({ status, text: Buffer.concat(chunks).toString('utf8'), truncated: true });
          return;
        }
        chunks.push(c);
      });
      body.on('end', () => { if (!truncated) resolve({ status, text: Buffer.concat(chunks).toString('utf8'), truncated: false }); });
      body.on('error', (e: Error) => { if (!truncated) reject(e); });
    });
    // An overall deadline as well as the idle timeout, so a slow drip cannot hold the request open.
    const deadline = setTimeout(() => req.destroy(new Error(`Timed out after ${config.fetchTimeoutMs} ms`)), config.fetchTimeoutMs * 2);
    req.on('timeout', () => req.destroy(new Error(`Timed out after ${config.fetchTimeoutMs} ms`)));
    req.on('error', reject);
    req.on('close', () => clearTimeout(deadline));
    req.end();
  });
}

type Fetcher = typeof safeFetchText;
let impl: Fetcher = safeFetchText;

/** Fetches a URL through the safe fetcher (or the stand-in installed by tests). */
export function fetchText(url: string, opts: { maxBytes?: number; accept?: string } = {}): Promise<FetchTextResult> {
  return impl(url, opts);
}
/** Tests swap in a stand-in web; production never calls this. */
export function setFetcherForTests(f: Fetcher | null): void {
  impl = f ?? safeFetchText;
  clearCaches();
}

// ---- Site names, robots.txt, caching ---------------------------------------------------------------------

/** Normalise whatever the user typed into an origin + hostname. Refuses anything that is not a public website. */
export function normaliseSite(input: string): { origin: string; hostname: string; apex: string } {
  const raw = input.trim();
  const u = checkUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (isIP(u.hostname.replace(/^\[|\]$/g, ''))) throw new BlockedAddress('Give the website’s name (e.g. example.com.ng), not a numeric address.');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return { origin: `${u.protocol}//${u.hostname}`, hostname: host, apex: apexOf(host) };
}

/** Good-enough public-suffix handling for the ccTLDs that matter here (com.ng, co.uk…). Not a full list. */
const TWO_LABEL_SUFFIXES = new Set([
  'com.ng', 'org.ng', 'net.ng', 'gov.ng', 'edu.ng', 'sch.ng', 'name.ng', 'mobi.ng',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'co.za', 'org.za', 'com.gh', 'com.ke', 'co.ke', 'com.au', 'com.br', 'co.in',
]);

export function apexOf(hostname: string): string {
  const parts = hostname.split('.').filter(Boolean);
  if (parts.length <= 2) return hostname;
  const lastTwo = parts.slice(-2).join('.');
  return TWO_LABEL_SUFFIXES.has(lastTwo) && parts.length >= 3 ? parts.slice(-3).join('.') : lastTwo;
}

/** robots.txt check for page fetches (ads.txt is a public disclosure file and is always read). Allow rules win when longer. */
export async function robotsAllows(origin: string, path: string): Promise<boolean> {
  if (!config.respectRobots) return true;
  const res = await fetchText(`${origin}/robots.txt`, { maxBytes: 200_000, accept: 'text/plain' });
  if (!res.ok || !res.text) return true;
  let applies = false;
  let sawRuleInGroup = false;
  const rules: { allow: boolean; prefix: string }[] = [];
  for (const line of res.text.split(/\r?\n/)) {
    const clean = line.split('#')[0]?.trim() ?? '';
    if (!clean) continue;
    const idx = clean.indexOf(':');
    if (idx < 0) continue;
    const key = clean.slice(0, idx).trim().toLowerCase();
    const value = clean.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (sawRuleInGroup) { applies = false; sawRuleInGroup = false; }
      applies = applies || value === '*' || config.userAgent.toLowerCase().includes(value.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && applies) {
      sawRuleInGroup = true;
      if (value) rules.push({ allow: key === 'allow', prefix: value });
    } else if (key === 'disallow' || key === 'allow') sawRuleInGroup = true;
  }
  const match = rules.filter((r) => path.startsWith(r.prefix)).sort((a, b) => b.prefix.length - a.prefix.length || Number(b.allow) - Number(a.allow))[0];
  return !match || match.allow;
}

const caches: TtlCache<unknown>[] = [];
export function clearCaches(): void { for (const c of caches) c.clear(); }

/** A small time-limited cache, so one report fetches each resource once. */
export class TtlCache<T> {
  private readonly map = new Map<string, { value: T; expires: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  constructor(ttlMs: number, maxEntries = 500) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    caches.push(this as TtlCache<unknown>);
  }
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) { this.map.delete(key); return undefined; }
    return hit.value;
  }
  set(key: string, value: T): void {
    if (this.map.size >= this.maxEntries) { const oldest = this.map.keys().next(); if (!oldest.done) this.map.delete(oldest.value); }
    this.map.set(key, { value, expires: Date.now() + this.ttlMs });
  }
  clear(): void { this.map.clear(); }
  /** Returns the cached value, or computes it. Values `keep` rejects (failed lookups) are not cached, so they are retried. */
  async wrap(key: string, fn: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = await fn();
    if (keep(value)) this.set(key, value);
    return value;
  }
}
