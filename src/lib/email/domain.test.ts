import { describe, expect, it } from "vitest";
import type { DnsRecord } from "@/db/schema";
import { checkRecords, domainReady, isDomainName, recordMatches, recordsFor, type Resolver } from "./domain";

const provider = [
  { record: "SPF", name: "send", type: "MX", value: "feedback-smtp.eu-west-1.amazonses.com", priority: 10 },
  { record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all" },
  { record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC" },
];

describe("domain names", () => {
  it("accepts ordinary domains and subdomains", () => {
    for (const ok of ["example.com", "mail.thedigitalelites.com", "a-b.example.co.uk"]) expect(isDomainName(ok)).toBe(true);
  });

  it("refuses addresses, paths, spaces and bare words", () => {
    for (const bad of ["", "localhost", "https://example.com", "example.com/path", "exa mple.com", "-bad.example.com", "user@example.com", "example.c", "EXAMPLE.COM"]) expect(isDomainName(bad)).toBe(false);
  });
});

describe("the records a sending domain needs", () => {
  const records = recordsFor("mail.example.com", provider);

  it("turns the provider's short names into full host names and adds DMARC", () => {
    expect(records.map((r) => [r.purpose, r.type, r.host])).toEqual([
      ["Return path", "MX", "send.mail.example.com"],
      ["SPF", "TXT", "send.mail.example.com"],
      ["DKIM", "TXT", "resend._domainkey.mail.example.com"],
      ["DMARC", "TXT", "_dmarc.mail.example.com"],
    ]);
    expect(records[0].priority).toBe(10);
    expect(records[3].value).toBe("v=DMARC1; p=none; rua=mailto:dmarc@mail.example.com");
  });

  it("keeps a host that is already complete, and reads @ as the domain itself", () => {
    const out = recordsFor("example.com", [
      { record: "DKIM", name: "resend._domainkey.example.com.", type: "TXT", value: "p=abc" },
      { record: "SPF", name: "@", type: "TXT", value: "v=spf1 include:amazonses.com ~all" },
    ]);
    expect(out[0].host).toBe("resend._domainkey.example.com");
    expect(out[1].host).toBe("example.com");
  });

  it("skips provider records it cannot use", () => {
    const out = recordsFor("example.com", [{ record: "DKIM", name: "x", type: "A", value: "1.2.3.4" }, { record: "DKIM", type: "TXT", value: "p=abc" }, { record: "DKIM", name: "x", type: "TXT" }]);
    expect(out.map((r) => r.purpose)).toEqual(["DMARC"]);
  });
});

describe("matching what DNS returns", () => {
  const [mx, spf, dkim, dmarc] = recordsFor("mail.example.com", provider);

  it("matches a mail server with or without the trailing dot, in any case", () => {
    expect(recordMatches(mx, ["Feedback-SMTP.eu-west-1.amazonses.com."])).toBe(true);
    expect(recordMatches(mx, ["mx.other.test"])).toBe(false);
  });

  it("matches a DKIM key regardless of quoting and spacing, and nothing else", () => {
    expect(recordMatches(dkim, ['"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC"'])).toBe(true);
    expect(recordMatches(dkim, ["p=MIGfMA0GCSqGSIb3 DQEBAQUAA4GNADCBiQKBgQC"])).toBe(true);
    expect(recordMatches(dkim, ["p=SOMEOTHERKEY"])).toBe(false);
    expect(recordMatches(dkim, [])).toBe(false);
  });

  it("accepts an existing SPF record that already includes the provider", () => {
    expect(recordMatches(spf, ["v=spf1 include:amazonses.com ~all"])).toBe(true);
    expect(recordMatches(spf, ["v=spf1 include:_spf.google.com include:amazonses.com -all"])).toBe(true);
    expect(recordMatches(spf, ["v=spf1 include:_spf.google.com -all"])).toBe(false);
    expect(recordMatches(spf, ["google-site-verification=abc"])).toBe(false);
  });

  it("accepts any valid DMARC record, so a stricter policy already in place is kept", () => {
    expect(recordMatches(dmarc, ["v=DMARC1; p=reject; rua=mailto:someone@example.com"])).toBe(true);
    expect(recordMatches(dmarc, ["v=spf1 -all"])).toBe(false);
  });
});

describe("checking a domain", () => {
  const records = recordsFor("mail.example.com", provider);
  const resolverWith = (txt: Record<string, string[]>, mx: Record<string, string[]> = {}): Resolver => ({
    txt: async (host) => txt[host] ?? [],
    mx: async (host) => (mx[host] ?? []).map((exchange) => ({ exchange, priority: 10 })),
    cname: async () => [],
  });

  it("marks every record in place when DNS has them all", async () => {
    const checked = await checkRecords(
      records,
      resolverWith(
        {
          "send.mail.example.com": ["v=spf1 include:amazonses.com ~all"],
          "resend._domainkey.mail.example.com": ["p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC"],
          "_dmarc.mail.example.com": ["v=DMARC1; p=quarantine"],
        },
        { "send.mail.example.com": ["feedback-smtp.eu-west-1.amazonses.com"] },
      ),
    );
    expect(checked.map((r) => r.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(domainReady(checked)).toBe(true);
  });

  it("tells missing records from ones with the wrong value", async () => {
    const checked = await checkRecords(records, resolverWith({ "send.mail.example.com": ["v=spf1 include:_spf.google.com -all"], "resend._domainkey.mail.example.com": ["p=WRONG"] }));
    const byPurpose = Object.fromEntries(checked.map((r) => [r.purpose, r]));
    expect(byPurpose["Return path"].status).toBe("missing");
    expect(byPurpose.SPF.status).toBe("different");
    expect(byPurpose.SPF.found).toBe("v=spf1 include:_spf.google.com -all");
    expect(byPurpose.DKIM.status).toBe("different");
    expect(byPurpose.DMARC.status).toBe("missing");
    expect(domainReady(checked)).toBe(false);
  });

  it("does not count unrelated TXT records as a wrong SPF or DMARC record", async () => {
    const checked = await checkRecords(records, resolverWith({ "send.mail.example.com": ["google-site-verification=abc"], "_dmarc.mail.example.com": ["something else"] }));
    expect(checked.find((r) => r.purpose === "SPF")?.status).toBe("missing");
    expect(checked.find((r) => r.purpose === "DMARC")?.status).toBe("missing");
  });
});

describe("whether the domain is ready", () => {
  const ok = (purpose: DnsRecord["purpose"]): DnsRecord => ({ purpose, type: "TXT", host: "h.example.com", value: "v", status: "ok" });

  it("needs DKIM, and every required record in place", () => {
    expect(domainReady([ok("SPF"), ok("DKIM"), ok("DMARC")])).toBe(true);
    expect(domainReady([ok("SPF"), ok("DMARC")])).toBe(false);
    expect(domainReady([ok("SPF"), ok("DKIM"), { ...ok("DMARC"), status: "missing" }])).toBe(false);
    expect(domainReady([ok("SPF"), ok("DKIM"), { ...ok("DMARC"), status: undefined }])).toBe(false);
    expect(domainReady([])).toBe(false);
  });

  it("does not need the optional tracking record", () => {
    expect(domainReady([ok("SPF"), ok("DKIM"), ok("DMARC"), { ...ok("Tracking"), status: "missing" }])).toBe(true);
  });
});
