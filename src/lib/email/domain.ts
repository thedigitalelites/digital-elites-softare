/**
 * The sending domain: the DNS records it needs and whether they are in place.
 * SPF and DKIM records come from the email provider; DMARC is the domain
 * owner's own record. Checking does real DNS lookups, through a resolver that
 * tests replace.
 */
import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import type { DnsRecord } from "@/db/schema";

export type Resolver = {
  txt(host: string): Promise<string[]>;
  mx(host: string): Promise<{ exchange: string; priority: number }[]>;
  cname(host: string): Promise<string[]>;
};

const none = async <T>(lookup: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await lookup();
  } catch {
    // No such record (ENODATA, ENOTFOUND) and lookup failures both read as "missing".
    return [];
  }
};

export const dnsResolver: Resolver = {
  txt: (host) => none(async () => (await resolveTxt(host)).map((chunks) => chunks.join(""))),
  mx: (host) => none(() => resolveMx(host)),
  cname: (host) => none(() => resolveCname(host)),
};

export function isDomainName(value: string): boolean {
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(value);
}

const hostFor = (name: string, domain: string): string => {
  const clean = name.trim().toLowerCase().replace(/\.$/, "");
  if (!clean || clean === "@") return domain;
  return clean === domain || clean.endsWith(`.${domain}`) ? clean : `${clean}.${domain}`;
};

type ProviderRecord = { record?: string; name?: string; type?: string; value?: string; priority?: number };

/** The provider's records as full host names, plus the DMARC record every sending domain should publish. */
export function recordsFor(domain: string, providerRecords: ProviderRecord[]): DnsRecord[] {
  const out: DnsRecord[] = [];
  for (const r of providerRecords) {
    const type = (r.type ?? "").toUpperCase();
    if (!r.name || !r.value || (type !== "TXT" && type !== "MX" && type !== "CNAME")) continue;
    const label = (r.record ?? "").toUpperCase();
    const purpose: DnsRecord["purpose"] = label === "DKIM" ? "DKIM" : label === "SPF" ? (type === "MX" ? "Return path" : "SPF") : label === "TRACKING" ? "Tracking" : type === "MX" ? "Return path" : "SPF";
    out.push({ purpose, type, host: hostFor(r.name, domain), value: r.value, ...(typeof r.priority === "number" ? { priority: r.priority } : {}) });
  }
  out.push({ purpose: "DMARC", type: "TXT", host: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}` });
  return out;
}

const squash = (value: string): string => value.replace(/["\s]/g, "").toLowerCase();
const bare = (host: string): string => host.trim().toLowerCase().replace(/\.$/, "");

/** Whether what DNS returned satisfies the record. Exported for tests. */
export function recordMatches(record: DnsRecord, found: string[]): boolean {
  if (record.type === "MX" || record.type === "CNAME") return found.some((v) => bare(v) === bare(record.value));
  if (record.purpose === "DMARC") return found.some((v) => squash(v).startsWith("v=dmarc1"));
  if (record.purpose === "SPF") {
    // An existing SPF record is fine as long as it authorises the provider's servers.
    const include = /include:(\S+)/i.exec(record.value)?.[1]?.toLowerCase();
    return found.some((v) => squash(v) === squash(record.value) || (squash(v).startsWith("v=spf1") && include !== undefined && squash(v).includes(`include:${include}`)));
  }
  return found.some((v) => squash(v) === squash(record.value));
}

/** Looks every record up and marks it ok, missing or different. */
export async function checkRecords(records: DnsRecord[], resolver: Resolver = dnsResolver): Promise<DnsRecord[]> {
  return Promise.all(
    records.map(async (record) => {
      const found =
        record.type === "TXT" ? await resolver.txt(record.host) : record.type === "MX" ? (await resolver.mx(record.host)).map((m) => m.exchange) : await resolver.cname(record.host);
      // For DMARC and SPF only the records of that kind count as "what is there now".
      const relevant = record.purpose === "DMARC" ? found.filter((v) => squash(v).startsWith("v=dmarc1")) : record.purpose === "SPF" ? found.filter((v) => squash(v).startsWith("v=spf1")) : found;
      const status: DnsRecord["status"] = recordMatches(record, found) ? "ok" : relevant.length > 0 ? "different" : "missing";
      return { ...record, status, found: relevant[0]?.slice(0, 300) };
    }),
  );
}

/** True when SPF, DKIM and DMARC are all in place. Tracking is optional. */
export function domainReady(records: DnsRecord[]): boolean {
  const needed = records.filter((r) => r.purpose !== "Tracking");
  return needed.length > 0 && needed.some((r) => r.purpose === "DKIM") && needed.every((r) => r.status === "ok");
}

// Provider API -------------------------------------------------------------------

const RESEND_API = process.env.RESEND_API_URL ?? "https://api.resend.com";

async function resend<T>(apiKey: string, method: string, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  const response = await fetcher(`${RESEND_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(`The email provider answered ${response.status}: ${data.message ?? "no reason given"}`);
  return data;
}

type ProviderDomain = { id: string; name: string; status?: string; records?: ProviderRecord[] };

/** Registers the domain with the provider and returns its id and DNS records. */
export function registerDomain(apiKey: string, name: string, fetcher?: typeof fetch): Promise<ProviderDomain> {
  return resend<ProviderDomain>(apiKey, "POST", "/domains", { name }, fetcher);
}

export function getDomain(apiKey: string, id: string, fetcher?: typeof fetch): Promise<ProviderDomain> {
  return resend<ProviderDomain>(apiKey, "GET", `/domains/${encodeURIComponent(id)}`, undefined, fetcher);
}

/** Asks the provider to look at the DNS records again. It checks in the background. */
export function verifyDomain(apiKey: string, id: string, fetcher?: typeof fetch): Promise<{ id: string }> {
  return resend<{ id: string }>(apiKey, "POST", `/domains/${encodeURIComponent(id)}/verify`, undefined, fetcher);
}
