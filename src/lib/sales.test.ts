import { describe, expect, it } from "vitest";
import { parseCsv, readTable, toCsv } from "./csv";
import { formatMoney, moneyInputValue, parseMoney, weighted } from "./money";
import {
  bucketForecast,
  customFieldName,
  forecastMonths,
  parseOptions,
  readCustomValues,
  winRate,
  type CustomFieldDef,
} from "./sales";

describe("parseMoney", () => {
  it("reads plain, grouped and prefixed amounts as cents", () => {
    expect(parseMoney("12500")).toBe(1_250_000);
    expect(parseMoney("12,500.50")).toBe(1_250_050);
    expect(parseMoney("$1,200")).toBe(120_000);
    expect(parseMoney("PKR 4 500.5")).toBe(450_050);
    expect(parseMoney("0")).toBe(0);
  });

  it("does not lose a cent to floating point", () => {
    expect(parseMoney("0.07")).toBe(7);
    expect(parseMoney("1.15")).toBe(115);
    expect(parseMoney("19.99")).toBe(1999);
  });

  it("rejects empty, negative, malformed and absurd input", () => {
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("   ")).toBeNull();
    expect(parseMoney("-50")).toBeNull();
    expect(parseMoney("12.345")).toBeNull();
    expect(parseMoney("1e9")).toBeNull();
    expect(parseMoney("twelve")).toBeNull();
    expect(parseMoney("99999999999999")).toBeNull();
  });
});

describe("formatMoney", () => {
  it("drops the cents when there are none", () => {
    expect(formatMoney(1_250_000, "USD")).toBe("$12,500");
    expect(formatMoney(1_250_050, "USD")).toBe("$12,500.50");
    expect(formatMoney(0, "USD")).toBe("$0");
  });

  it("shortens large amounts when compact", () => {
    expect(formatMoney(1_250_000, "USD", { compact: true })).toBe("$12.5K");
  });

  it("falls back to the code for an unknown currency instead of throwing", () => {
    expect(formatMoney(150, "??")).toBe("?? 1.50");
  });
});

describe("moneyInputValue and weighted", () => {
  it("round-trips through parseMoney", () => {
    for (const minor of [0, 7, 1999, 1_250_000, 1_250_050]) {
      expect(parseMoney(moneyInputValue(minor))).toBe(minor);
    }
    expect(moneyInputValue(null)).toBe("");
  });

  it("weights by probability and rounds to a cent", () => {
    expect(weighted(1_000_000, 25)).toBe(250_000);
    expect(weighted(333, 50)).toBe(167);
    expect(weighted(500, 0)).toBe(0);
  });
});

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, commas and line breaks inside cells", () => {
    const text = 'name,note\r\n"Cole, Hannah","said ""hello""\nthen left"\r\nPlain,ok\r\n';
    expect(parseCsv(text)).toEqual([
      ["name", "note"],
      ["Cole, Hannah", 'said "hello"\nthen left'],
      ["Plain", "ok"],
    ]);
  });

  it("strips a byte-order mark, drops blank rows and reads a last row with no line ending", () => {
    expect(parseCsv("﻿a,b\n\n , \n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("uses semicolons when the header has them and no commas", () => {
    expect(parseCsv("name;email\nAda;ada@example.com")).toEqual([
      ["name", "email"],
      ["Ada", "ada@example.com"],
    ]);
  });
});

describe("toCsv", () => {
  it("quotes only where needed and survives a round trip", () => {
    const rows = [
      ["Name", "Note", "Value"],
      ["Cole, Hannah", 'said "hi"', 12.5],
      ["Line\nbreak", null, 0],
    ];
    const text = toCsv(rows);
    expect(text).toBe('Name,Note,Value\r\n"Cole, Hannah","said ""hi""",12.5\r\n"Line\nbreak",,0\r\n');
    expect(parseCsv(text)).toEqual([
      ["Name", "Note", "Value"],
      ["Cole, Hannah", 'said "hi"', "12.5"],
      ["Line\nbreak", "", "0"],
    ]);
  });

  it("defuses cells a spreadsheet would run as formulas", () => {
    expect(toCsv([["=HYPERLINK(\"http://x\")"], ["+SUM(A1)"], ["-2"], ["@cmd"]])).toBe(
      '"\'=HYPERLINK(""http://x"")"\r\n\'+SUM(A1)\r\n\'-2\r\n\'@cmd\r\n',
    );
    // Real numbers stay numbers, including negative ones.
    expect(toCsv([[-2, true, false]])).toBe("-2,Yes,No\r\n");
    // International phone numbers are kept as typed; anything else after a plus is not.
    expect(toCsv([["+92 300 1234567"], ["+1 (555) 010-0199"], ["+1+cmd|' /C calc'!A0"]])).toBe(
      "+92 300 1234567\r\n+1 (555) 010-0199\r\n'+1+cmd|' /C calc'!A0\r\n",
    );
  });
});

describe("readTable", () => {
  it("maps headers by alias, ignoring case, spaces and punctuation", () => {
    const rows = parseCsv("Full Name,E-mail,Company\nAda Lovelace,ada@example.com,Analytical Ltd\nNo Email,,\n");
    const { records, found } = readTable(rows, {
      name: ["full name", "contact"],
      email: ["e-mail", "email address"],
      phone: ["telephone"],
      company: ["company name", "organisation"],
    });
    expect(records).toEqual([
      { name: "Ada Lovelace", email: "ada@example.com", phone: "", company: "Analytical Ltd" },
      { name: "No Email", email: "", phone: "", company: "" },
    ]);
    expect([...found].sort()).toEqual(["company", "email", "name"]);
  });

  it("returns no records for a header-only or empty file", () => {
    expect(readTable(parseCsv("name,email\n"), { name: [], email: [] }).records).toEqual([]);
    expect(readTable([], { name: [] }).records).toEqual([]);
  });
});

describe("winRate", () => {
  it("is the share of closed deals that were won", () => {
    expect(winRate(3, 1)).toBe(75);
    expect(winRate(0, 4)).toBe(0);
    expect(winRate(1, 2)).toBe(33);
  });

  it("is null when nothing has closed", () => {
    expect(winRate(0, 0)).toBeNull();
  });
});

describe("forecast", () => {
  it("lists months across a year boundary", () => {
    expect(forecastMonths("2026-11-20", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("counts every open deal exactly once", () => {
    const months = forecastMonths("2026-12-08", 3);
    const result = bucketForecast(
      [
        { amount: 100_000, probability: 50, expectedCloseDate: "2026-12-20" },
        { amount: 200_000, probability: 25, expectedCloseDate: "2027-01-05" },
        { amount: 300_000, probability: 10, expectedCloseDate: "2026-11-30" },
        { amount: 400_000, probability: 75, expectedCloseDate: "2027-06-01" },
        { amount: 500_000, probability: 10, expectedCloseDate: null },
      ],
      months,
    );
    expect(result.months).toEqual([
      { key: "2026-12", count: 1, total: 100_000, weighted: 50_000 },
      { key: "2027-01", count: 1, total: 200_000, weighted: 50_000 },
      { key: "2027-02", count: 0, total: 0, weighted: 0 },
    ]);
    expect(result.overdue).toEqual({ key: "overdue", count: 1, total: 300_000, weighted: 30_000 });
    expect(result.later).toEqual({ key: "later", count: 1, total: 400_000, weighted: 300_000 });
    expect(result.undated).toEqual({ key: "undated", count: 1, total: 500_000, weighted: 50_000 });
    const counted = [...result.months, result.overdue, result.later, result.undated].reduce((n, b) => n + b.count, 0);
    expect(counted).toBe(5);
  });
});

describe("custom fields", () => {
  const defs: CustomFieldDef[] = [
    { id: "a", label: "Service", type: "select", options: ["Website", "SEO"] },
    { id: "b", label: "Seats", type: "number", options: [] },
    { id: "c", label: "Kickoff", type: "date", options: [] },
    { id: "d", label: "NDA signed", type: "checkbox", options: [] },
    { id: "e", label: "Referred by", type: "text", options: [] },
  ];
  const from = (data: Record<string, string>) => (name: string) => data[name];

  it("keeps valid values and leaves out empty ones", () => {
    const result = readCustomValues(
      defs,
      from({ cf_a: "SEO", cf_b: " 12 ", cf_c: "2027-01-15", cf_d: "on", cf_e: "" }),
    );
    expect(result).toEqual({ values: { a: "SEO", b: "12", c: "2027-01-15", d: true } });
  });

  it("ignores inputs that are not defined fields", () => {
    expect(readCustomValues(defs, from({ cf_zzz: "x", role: "owner" }))).toEqual({ values: {} });
  });

  it("names the field that is wrong", () => {
    expect(readCustomValues(defs, from({ cf_a: "Print" }))).toEqual({ error: "Choose one of the options for Service." });
    expect(readCustomValues(defs, from({ cf_b: "a dozen" }))).toEqual({ error: "Seats must be a number." });
    expect(readCustomValues(defs, from({ cf_c: "2027-02-30" }))).toEqual({ error: "Kickoff must be a valid date." });
    expect(readCustomValues(defs, from({ cf_e: "x".repeat(501) }))).toEqual({
      error: "Referred by must be 500 characters or fewer.",
    });
  });

  it("builds input names and parses choice lists", () => {
    expect(customFieldName("abc")).toBe("cf_abc");
    expect(parseOptions("Website, SEO\nBranding, , SEO")).toEqual(["Website", "SEO", "Branding"]);
  });
});
