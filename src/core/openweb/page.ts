import { SIGNATURES, type AdTechTier } from "./data.ts";
import { TtlCache } from "./net.ts";
import { fetchText, robotsAllows } from "./net.ts";

export type DetectedAdTech = {
  id: string;
  label: string;
  tier: AdTechTier;
  impliesProgrammatic: boolean;
  matchedOn: string;
};

export type PageInspection = {
  fetched: boolean;
  url: string;
  finalUrl: string;
  status: number;
  robotsAllowed: boolean;
  truncated: boolean;
  title: string | null;
  detected: DetectedAdTech[];
  /** Heuristic slot count from markup patterns, not a rendered count. */
  slotSignals: {
    dataAdSlotAttributes: number;
    adNamedContainers: number;
    iframes: number;
    estimatedSlots: number;
    heuristic: true;
  };
  content: {
    wordCount: number;
    wordsPerEstimatedSlot: number | null;
    hasBylineSignal: boolean;
    hasAboutPageLink: boolean;
    hasContactPageLink: boolean;
  };
  commerce: {
    advertisePageUrl: string | null;
    mediaKitUrl: string | null;
  };
  consent: {
    tcfDetected: boolean;
    cmpDetected: boolean;
  };
  notes: string[];
};

const cache = new TtlCache<PageInspection>(10 * 60 * 1000);

function stripToText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function countMatches(haystack: string, re: RegExp): number {
  const m = haystack.match(re);
  return m ? m.length : 0;
}

function findLink(html: string, origin: string, patterns: RegExp[]): string | null {
  const anchors = html.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi);
  if (!anchors) return null;
  for (const anchor of anchors) {
    const hrefMatch = /href\s*=\s*["']([^"']+)["']/i.exec(anchor);
    const href = hrefMatch?.[1];
    if (!href) continue;
    const text = stripToText(anchor).toLowerCase();
    const haystack = `${href.toLowerCase()} ${text}`;
    if (patterns.some((p) => p.test(haystack))) {
      try {
        return new URL(href, origin).toString();
      } catch {
        continue;
      }
    }
  }
  return null;
}

export async function inspectPage(origin: string, path = "/"): Promise<PageInspection> {
  const url = `${origin}${path}`;
  return cache.wrap(url, async () => {
    const notes: string[] = [];
    const allowed = await robotsAllows(origin, path);

    if (!allowed) {
      notes.push(
        "robots.txt disallows fetching this path for our user-agent. Page inspection skipped; ads.txt analysis is unaffected.",
      );
      return {
        fetched: false, url, finalUrl: url, status: 0, robotsAllowed: false, truncated: false,
        title: null, detected: [],
        slotSignals: { dataAdSlotAttributes: 0, adNamedContainers: 0, iframes: 0, estimatedSlots: 0, heuristic: true },
        content: { wordCount: 0, wordsPerEstimatedSlot: null, hasBylineSignal: false, hasAboutPageLink: false, hasContactPageLink: false },
        commerce: { advertisePageUrl: null, mediaKitUrl: null },
        consent: { tcfDetected: false, cmpDetected: false },
        notes,
      };
    }

    const res = await fetchText(url);
    if (!res.ok || !res.text) {
      notes.push(`Could not fetch ${url}${res.error ? ` (${res.error})` : ` (status ${res.status})`}`);
      return {
        fetched: false, url, finalUrl: res.finalUrl, status: res.status, robotsAllowed: true,
        truncated: false, title: null, detected: [],
        slotSignals: { dataAdSlotAttributes: 0, adNamedContainers: 0, iframes: 0, estimatedSlots: 0, heuristic: true },
        content: { wordCount: 0, wordsPerEstimatedSlot: null, hasBylineSignal: false, hasAboutPageLink: false, hasContactPageLink: false },
        commerce: { advertisePageUrl: null, mediaKitUrl: null },
        consent: { tcfDetected: false, cmpDetected: false },
        notes,
      };
    }

    const html = res.text;
    const lower = html.toLowerCase();

    const detected: DetectedAdTech[] = [];
    for (const sig of SIGNATURES) {
      const hit = sig.needles.find((n) => lower.includes(n));
      if (hit) {
        detected.push({
          id: sig.id,
          label: sig.label,
          tier: sig.tier,
          impliesProgrammatic: sig.impliesProgrammatic,
          matchedOn: hit,
        });
      }
    }

    const dataAdSlot = countMatches(lower, /data-ad-slot|data-ad-client|data-ad-unit|data-google-query-id/g);
    const adContainers = countMatches(
      lower,
      /(?:id|class)\s*=\s*["'][^"']*(?:\bad[-_ ]?(?:slot|unit|wrap|wrapper|container|box|banner|holder|zone)\b|\bbanner[-_ ]?ad\b|\bgpt[-_ ]?ad\b|\badvertisement\b)[^"']*["']/g,
    );
    const iframes = countMatches(lower, /<iframe\b/g);

    // Conservative: take the strongest explicit signal rather than summing,
    // because one slot often matches several patterns at once.
    const estimatedSlots = Math.max(dataAdSlot, adContainers);

    const text = stripToText(html);
    const wordCount = text ? text.split(/\s+/).length : 0;

    const title = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html)?.[1]?.trim() ?? null;

    const advertisePageUrl = findLink(html, origin, [
      /advertis/, /media[-_ ]?kit/, /rate[-_ ]?card/, /sponsor/,
    ]);
    const mediaKitUrl = findLink(html, origin, [/media[-_ ]?kit/, /rate[-_ ]?card/]);

    const inspection: PageInspection = {
      fetched: true,
      url,
      finalUrl: res.finalUrl,
      status: res.status,
      robotsAllowed: true,
      truncated: res.truncated,
      title,
      detected,
      slotSignals: {
        dataAdSlotAttributes: dataAdSlot,
        adNamedContainers: adContainers,
        iframes,
        estimatedSlots,
        heuristic: true,
      },
      content: {
        wordCount,
        wordsPerEstimatedSlot: estimatedSlots > 0 ? Math.round(wordCount / estimatedSlots) : null,
        hasBylineSignal: /\b(by|author|written by)\b\s*[:<]|rel=["']author["']|itemprop=["']author["']/i.test(html),
        hasAboutPageLink: Boolean(findLink(html, origin, [/\/about/, />\s*about\s*</])),
        hasContactPageLink: Boolean(findLink(html, origin, [/\/contact/, />\s*contact\s*</])),
      },
      commerce: { advertisePageUrl, mediaKitUrl },
      consent: {
        tcfDetected: lower.includes("__tcfapi"),
        cmpDetected: /cookieconsent|onetrust|quantcast|sourcepoint|cookiebot|didomi/.test(lower),
      },
      notes,
    };

    if (res.truncated) {
      inspection.notes.push(
        "HTML was truncated at the byte limit; slot and content counts are lower bounds.",
      );
    }
    if (detected.length === 0) {
      inspection.notes.push(
        "No ad technology detected in the server-rendered HTML. The site may inject ads client-side, or may carry no display inventory at all.",
      );
    }
    if (estimatedSlots > 0 && wordCount > 0 && wordCount / estimatedSlots < 100) {
      inspection.notes.push(
        `Roughly ${Math.round(wordCount / estimatedSlots)} words per ad slot — made-for-advertising density.`,
      );
    }

    return inspection;
  }, (r) => r.fetched || !r.robotsAllowed);
}
