import { config } from "./config.ts";
import { TtlCache } from "./net.ts";
import { fetchText } from "./net.ts";

export type DomainAge = {
  available: boolean;
  domain: string;
  registeredAt: string | null;
  ageDays: number | null;
  ageMonths: number | null;
  registrar: string | null;
  source: string;
  notes: string[];
};

type RdapEvent = { eventAction?: string; eventDate?: string };
type RdapEntity = { roles?: string[]; vcardArray?: unknown };
type RdapResponse = { events?: RdapEvent[]; entities?: RdapEntity[] };

const cache = new TtlCache<DomainAge>(24 * 60 * 60 * 1000);

function registrarFrom(entities: RdapEntity[] | undefined): string | null {
  if (!entities) return null;
  for (const e of entities) {
    if (!e.roles?.includes("registrar")) continue;
    const vcard = e.vcardArray;
    if (!Array.isArray(vcard) || vcard.length < 2) continue;
    const props = vcard[1];
    if (!Array.isArray(props)) continue;
    for (const prop of props) {
      if (Array.isArray(prop) && prop[0] === "fn" && typeof prop[3] === "string") {
        return prop[3];
      }
    }
  }
  return null;
}

export async function domainAge(apexDomain: string): Promise<DomainAge> {
  return cache.wrap(apexDomain, async () => {
    const url = `${config.rdapBase}/${apexDomain}`;
    const res = await fetchText(url, { maxBytes: 500_000, accept: "application/rdap+json,application/json" });

    if (!res.ok || !res.text) {
      return {
        available: false,
        domain: apexDomain,
        registeredAt: null,
        ageDays: null,
        ageMonths: null,
        registrar: null,
        source: url,
        notes: [
          `RDAP lookup failed${res.error ? ` (${res.error})` : ` (status ${res.status})`}. Many ccTLD registries, including .ng, do not publish RDAP — check the registry WHOIS manually.`,
        ],
      };
    }

    let parsed: RdapResponse;
    try {
      parsed = JSON.parse(res.text) as RdapResponse;
    } catch {
      return {
        available: false, domain: apexDomain, registeredAt: null, ageDays: null,
        ageMonths: null, registrar: null, source: url,
        notes: ["RDAP response did not parse as JSON."],
      };
    }

    const reg = parsed.events?.find(
      (e) => (e.eventAction ?? "").toLowerCase() === "registration",
    )?.eventDate;

    if (!reg) {
      return {
        available: false, domain: apexDomain, registeredAt: null, ageDays: null,
        ageMonths: null, registrar: registrarFrom(parsed.entities), source: url,
        notes: ["RDAP record carries no registration event date."],
      };
    }

    const when = new Date(reg);
    if (Number.isNaN(when.getTime())) {
      return {
        available: false, domain: apexDomain, registeredAt: reg, ageDays: null,
        ageMonths: null, registrar: registrarFrom(parsed.entities), source: url,
        notes: [`Unparseable registration date: ${reg}`],
      };
    }

    const ageDays = Math.floor((Date.now() - when.getTime()) / 86_400_000);
    const notes: string[] = [];
    if (ageDays < 180) {
      notes.push("Domain is under six months old — on the kill list if paired with any traffic claim.");
    } else if (ageDays < 365) {
      notes.push("Domain is under twelve months old. Treat large traffic claims as fabricated.");
    }

    return {
      available: true,
      domain: apexDomain,
      registeredAt: when.toISOString().slice(0, 10),
      ageDays,
      ageMonths: Math.floor(ageDays / 30.44),
      registrar: registrarFrom(parsed.entities),
      source: url,
      notes,
    };
  }, (r) => r.available);
}
