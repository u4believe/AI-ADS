import { AGGRESSIVE_SELLERS, KNOWN_EXCHANGES } from "./data.ts";
import { TtlCache } from "./net.ts";
import { fetchText } from "./net.ts";

export type SellerLine = {
  sellerDomain: string;
  publisherId: string;
  relationship: "DIRECT" | "RESELLER" | "UNKNOWN";
  certificationAuthorityId?: string;
  recognisedExchange: boolean;
  aggressiveNetwork: boolean;
  raw: string;
};

export type AdsTxtResult = {
  present: boolean;
  url: string;
  status: number;
  /** ads.txt for web, app-ads.txt for apps. */
  kind: "ads.txt" | "app-ads.txt";
  sellers: SellerLine[];
  variables: Record<string, string>;
  counts: {
    total: number;
    direct: number;
    reseller: number;
    unknown: number;
    recognisedExchanges: number;
    aggressiveNetworks: number;
    distinctSellerDomains: number;
  };
  /** Pure-reseller arbitrage signature: resellers but no DIRECT line at all. */
  resellerArbitrageSignature: boolean;
  malformedLines: string[];
  notes: string[];
};

const cache = new TtlCache<AdsTxtResult>(10 * 60 * 1000);

function classify(rel: string): SellerLine["relationship"] {
  const up = rel.trim().toUpperCase();
  if (up === "DIRECT") return "DIRECT";
  if (up === "RESELLER") return "RESELLER";
  return "UNKNOWN";
}

export function parseAdsTxt(body: string): {
  sellers: SellerLine[];
  variables: Record<string, string>;
  malformed: string[];
} {
  const sellers: SellerLine[] = [];
  const variables: Record<string, string> = {};
  const malformed: string[] = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = (rawLine.split("#")[0] ?? "").trim();
    if (!line) continue;

    // Variable lines: CONTACT=, OWNERDOMAIN=, SUBDOMAIN=, MANAGERDOMAIN=, INVENTORYPARTNERDOMAIN=
    if (!line.includes(",") && line.includes("=")) {
      const idx = line.indexOf("=");
      const key = line.slice(0, idx).trim().toUpperCase();
      const value = line.slice(idx + 1).trim();
      if (key) variables[key] = value;
      continue;
    }

    const fields = line.split(",").map((f) => f.trim());
    if (fields.length < 3) {
      malformed.push(line);
      continue;
    }

    const sellerDomain = (fields[0] ?? "").toLowerCase().replace(/^www\./, "");
    const publisherId = fields[1] ?? "";
    const relationship = classify(fields[2] ?? "");
    const cert = fields[3];

    if (!sellerDomain || !sellerDomain.includes(".") || !publisherId) {
      malformed.push(line);
      continue;
    }

    sellers.push({
      sellerDomain,
      publisherId,
      relationship,
      ...(cert ? { certificationAuthorityId: cert } : {}),
      recognisedExchange: KNOWN_EXCHANGES.has(sellerDomain),
      aggressiveNetwork: AGGRESSIVE_SELLERS.has(sellerDomain),
      raw: line,
    });
  }

  return { sellers, variables, malformed };
}

export async function fetchAdsTxt(
  origin: string,
  kind: "ads.txt" | "app-ads.txt" = "ads.txt",
): Promise<AdsTxtResult> {
  const url = `${origin}/${kind}`;
  return cache.wrap(url, async () => {
    const res = await fetchText(url, { maxBytes: 600_000, accept: "text/plain,*/*;q=0.8" });
    const notes: string[] = [];

    // A site serving its HTML 200 page at /ads.txt is the same as not having one.
    const looksLikeHtml = /<\s*(html|!doctype|head|body)/i.test(res.text.slice(0, 400));
    const present = res.ok && res.text.trim().length > 0 && !looksLikeHtml;

    if (res.ok && looksLikeHtml) {
      notes.push(
        `${kind} returned HTML rather than a text file — treat as absent. Some hosts serve the 404 page with a 200 status.`,
      );
    }
    if (res.error) notes.push(`Fetch failed: ${res.error}`);

    if (!present) {
      return {
        present: false,
        url,
        status: res.status,
        kind,
        sellers: [],
        variables: {},
        counts: {
          total: 0, direct: 0, reseller: 0, unknown: 0,
          recognisedExchanges: 0, aggressiveNetworks: 0, distinctSellerDomains: 0,
        },
        resellerArbitrageSignature: false,
        malformedLines: [],
        notes: notes.length ? notes : [`No ${kind} published at ${url}`],
      };
    }

    const { sellers, variables, malformed } = parseAdsTxt(res.text);
    const direct = sellers.filter((s) => s.relationship === "DIRECT").length;
    const reseller = sellers.filter((s) => s.relationship === "RESELLER").length;
    const unknown = sellers.filter((s) => s.relationship === "UNKNOWN").length;
    const distinct = new Set(sellers.map((s) => s.sellerDomain)).size;
    const aggressive = sellers.filter((s) => s.aggressiveNetwork).length;

    const resellerArbitrage = reseller > 0 && direct === 0;
    if (resellerArbitrage) {
      notes.push(
        "No DIRECT lines, only RESELLER — signature of an arbitrage operation rather than a publisher selling its own inventory.",
      );
    }
    if (aggressive > 0) {
      notes.push(
        `${aggressive} seller line(s) belong to aggressive networks (popunder / interstitial / push demand).`,
      );
    }
    if (variables.OWNERDOMAIN) {
      notes.push(`Declares OWNERDOMAIN=${variables.OWNERDOMAIN} — the business that owns this inventory.`);
    }
    if (malformed.length) {
      notes.push(`${malformed.length} line(s) could not be parsed.`);
    }

    return {
      present: true,
      url,
      status: res.status,
      kind,
      sellers,
      variables,
      counts: {
        total: sellers.length,
        direct,
        reseller,
        unknown,
        recognisedExchanges: sellers.filter((s) => s.recognisedExchange).length,
        aggressiveNetworks: aggressive,
        distinctSellerDomains: distinct,
      },
      resellerArbitrageSignature: resellerArbitrage,
      malformedLines: malformed.slice(0, 20),
      notes,
    };
  }, (r) => r.status !== 0);
}

// ---------------------------------------------------------------------------
// sellers.json — resolves who is actually behind a publisher ID
// ---------------------------------------------------------------------------

export type SellersJsonEntry = {
  seller_id: string;
  name?: string;
  domain?: string;
  seller_type?: string;
  is_confidential?: number;
  comment?: string;
};

export type SellersJsonLookup = {
  exchangeDomain: string;
  url: string;
  found: boolean;
  entry?: SellersJsonEntry;
  /** INTERMEDIARY means this ID resells other people's inventory. */
  intermediary: boolean;
  confidential: boolean;
  notes: string[];
};

const sellersCache = new TtlCache<SellersJsonLookup>(30 * 60 * 1000);

const SELLERS_JSON_AT: Record<string, string> = {
  'google.com': 'https://realtimebidding.google.com/sellers.json',
  'doubleclick.net': 'https://realtimebidding.google.com/sellers.json',
};

export async function lookupSellersJson(
  exchangeDomain: string,
  publisherId: string,
): Promise<SellersJsonLookup> {
  // Most exchanges publish sellers.json at their own domain; Google publishes it elsewhere.
  const url = SELLERS_JSON_AT[exchangeDomain] ?? `https://${exchangeDomain}/sellers.json`;
  return sellersCache.wrap(`${url}#${publisherId}`, async () => {
    const notes: string[] = [];
    const res = await fetchText(url, { maxBytes: 8_000_000, accept: "application/json" });

    if (!res.ok || !res.text) {
      return {
        exchangeDomain, url, found: false, intermediary: false, confidential: false,
        notes: [`Could not read ${url}${res.error ? ` (${res.error})` : ` (status ${res.status})`}`],
      };
    }

    let parsed: { sellers?: SellersJsonEntry[] };
    try {
      parsed = JSON.parse(res.text) as { sellers?: SellersJsonEntry[] };
    } catch {
      return {
        exchangeDomain, url, found: false, intermediary: false, confidential: false,
        notes: [
          res.truncated
            ? `${url} is larger than the 8 MB read limit, so this exchange cannot be resolved automatically.`
            : `${url} did not parse as JSON.`,
        ],
      };
    }

    const entry = parsed.sellers?.find((s) => String(s.seller_id) === String(publisherId));
    if (!entry) {
      notes.push(
        `Publisher ID ${publisherId} is not listed in ${exchangeDomain}'s sellers.json — the ads.txt claim is unconfirmed by the exchange.`,
      );
      return { exchangeDomain, url, found: false, intermediary: false, confidential: false, notes };
    }

    const type = (entry.seller_type ?? "").toUpperCase();
    const intermediary = type === "INTERMEDIARY" || type === "BOTH";
    const confidential = entry.is_confidential === 1;

    if (confidential) {
      notes.push("Seller is marked confidential — the exchange withholds the company name.");
    }
    if (intermediary) {
      notes.push(
        `Seller type is ${type}: this ID resells inventory rather than only selling its own.`,
      );
    }

    return { exchangeDomain, url, found: true, entry, intermediary, confidential, notes };
  }, (r) => r.found || !r.notes.some((n) => n.startsWith('Could not read')));
}
