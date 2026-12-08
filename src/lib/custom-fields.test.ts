import { describe, expect, it } from "vitest";
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_TYPES, CUSTOM_MONEY_AREA, customInputValue, customValueText, customValuesOut, parseOptions, readCustomValues, visibleDefs, type CustomFieldDef } from "./custom-fields";
import { looksLikeResendKey, keyLabel, INTEGRATIONS, integrationInfo } from "./integrations";
import { render } from "./automation/merge";
import { SAMPLE_NAMESPACES, sampleBundle, templateProblem, zTemplate } from "./templates";

const defs: CustomFieldDef[] = [
  { id: "t", label: "Notes", type: "text", options: [] },
  { id: "n", label: "Seats", type: "number", options: [] },
  { id: "m", label: "Retainer", type: "money", options: [] },
  { id: "d", label: "Renewal", type: "date", options: [] },
  { id: "s", label: "Service", type: "select", options: ["Website", "SEO"] },
  { id: "ms", label: "Channels", type: "multi_select", options: ["Email", "Social", "Search"] },
  { id: "p", label: "Account manager", type: "person", options: [] },
  { id: "c", label: "Priority client", type: "checkbox", options: [] },
  { id: "u", label: "Staging site", type: "url", options: [] },
  { id: "f", label: "Signed contract", type: "file", options: [] },
];
const from = (values: Record<string, string>) => (name: string) => values[name];
const people = new Set(["user-1"]);
const files = new Set(["contract.pdf"]);

describe("custom field types", () => {
  it("covers every kind of record and every type in the specification", () => {
    expect(CUSTOM_FIELD_ENTITIES.sort()).toEqual(["client", "contact", "deal", "employee", "lead", "project", "task"]);
    expect(CUSTOM_FIELD_TYPES.sort()).toEqual(["checkbox", "date", "file", "money", "multi_select", "number", "person", "select", "text", "url"]);
    for (const entity of CUSTOM_FIELD_ENTITIES) expect(CUSTOM_MONEY_AREA[entity], entity).toBeTruthy();
  });

  it("reads every type from a form", () => {
    const read = readCustomValues(
      defs,
      from({ cf_t: " hello ", cf_n: "12.5", cf_m: "1,250.50", cf_d: "2027-01-31", cf_s: "SEO", cf_ms: "Search,Email", cf_p: "user-1", cf_c: "on", cf_u: "https://staging.example.com/x", cf_f: "contract.pdf" }),
      { people, files },
    );
    expect(read).toEqual({ values: { t: "hello", n: "12.5", m: "125050", d: "2027-01-31", s: "SEO", ms: ["Email", "Search"], p: "user-1", c: true, u: "https://staging.example.com/x", f: "contract.pdf" } });
  });

  it("leaves empty fields out", () => {
    expect(readCustomValues(defs, from({ cf_ms: "", cf_m: " " }), { people, files })).toEqual({ values: {} });
  });

  it("refuses values that do not fit the type", () => {
    const bad: [Record<string, string>, RegExp][] = [
      [{ cf_n: "twelve" }, /Seats must be a number/],
      [{ cf_m: "lots" }, /Retainer as an amount/],
      [{ cf_d: "31/01/2027" }, /Renewal must be a valid date/],
      [{ cf_s: "Print" }, /options for Service/],
      [{ cf_ms: "Email,Billboards" }, /options for Channels/],
      [{ cf_p: "user-2" }, /team member for Account manager/],
      [{ cf_u: "javascript:alert(1)" }, /web address/],
      [{ cf_u: "staging.example.com" }, /web address/],
      [{ cf_f: "other.pdf" }, /this record's files/],
      [{ cf_t: "x".repeat(501) }, /500 characters/],
    ];
    for (const [values, message] of bad) {
      const read = readCustomValues(defs, from(values), { people, files });
      expect("error" in read && read.error, JSON.stringify(values)).toMatch(message);
    }
  });

  it("shows stored values as text", () => {
    const context = { currency: "USD", people: new Map([["user-1", "Priya Raman"]]), files: new Map([["contract.pdf", "contract.pdf"]]) };
    const text = (id: string, value: string | boolean | string[] | undefined) => customValueText(defs.find((d) => d.id === id) as CustomFieldDef, value, context);
    expect(text("m", "125050")).toBe("$1,250.50");
    expect(text("ms", ["Email", "Search"])).toBe("Email, Search");
    expect(text("p", "user-1")).toBe("Priya Raman");
    expect(text("p", "gone")).toBe("");
    expect(text("c", true)).toBe("Yes");
    expect(text("c", undefined)).toBe("No");
    expect(text("t", undefined)).toBe("");
  });

  it("gives inputs a value they can show again", () => {
    expect(customInputValue(defs[2], "125050")).toBe("1250.50");
    expect(customInputValue(defs[5], ["Email", "Search"])).toBe("Email,Search");
    expect(customInputValue(defs[0], undefined)).toBe("");
  });
});

describe("money in custom fields", () => {
  const values = { t: "hello", m: "125050", ms: ["Email"] };

  it("drops money fields for viewers who may not see money", () => {
    expect(visibleDefs(defs, false).some((def) => def.type === "money")).toBe(false);
    expect(visibleDefs(defs, true)).toHaveLength(defs.length);
  });

  it("is sent out by label, as a decimal, only when allowed", () => {
    expect(customValuesOut(defs, values, true)).toEqual({ Notes: "hello", Retainer: "1250.50", Channels: ["Email"] });
    const without = customValuesOut(defs, values, false);
    expect(without).toEqual({ Notes: "hello", Channels: ["Email"] });
    expect(JSON.stringify(without)).not.toMatch(/1250|Retainer/);
  });

  it("follows pay for employee records and the client's record for projects and tasks", () => {
    expect(CUSTOM_MONEY_AREA.employee).toBe("pay");
    expect(CUSTOM_MONEY_AREA.task).toBe("clients");
    expect(CUSTOM_MONEY_AREA.deal).toBe("deals");
  });

  it("splits typed choices into a clean list", () => {
    expect(parseOptions("Website, SEO\nBranding, , SEO")).toEqual(["Website", "SEO", "Branding"]);
  });
});

describe("templates", () => {
  const base = { name: "Welcome", description: "", subject: "", body: "", lists: [], items: [], fields: [] };

  it("needs what each kind needs", () => {
    const check = (kind: Parameters<typeof templateProblem>[0], input: Record<string, unknown>) => templateProblem(kind, zTemplate.parse({ ...base, ...input }));
    expect(check("email", { subject: "Hi" })).toMatch(/subject and a message/);
    expect(check("email", { subject: "Hi", body: "Hello" })).toBeNull();
    expect(check("message", { body: "x".repeat(281) })).toMatch(/at most 280/);
    expect(check("message", { body: "" })).toMatch(/Write the message/);
    expect(check("task_list", { items: [{ title: "Kick-off" }] })).toBeNull();
    expect(check("project", { lists: ["Content"], items: [{ title: "Brief", list: "Design" }] })).toMatch(/not one of the template's lists/);
    expect(check("project", { lists: ["Content"], items: [{ title: "Brief", list: "content" }] })).toBeNull();
  });

  it("refuses rows without a name and unknown field kinds", () => {
    expect(zTemplate.safeParse({ ...base, items: [{ title: " " }] }).success).toBe(false);
    expect(zTemplate.safeParse({ ...base, fields: [{ label: "Budget", type: "slider" }] }).success).toBe(false);
    expect(zTemplate.safeParse({ ...base, fields: [{ label: "Budget", type: "number" }] }).success).toBe(true);
  });

  it("previews with sample records for every namespace it offers", () => {
    const sample = sampleBundle("2026-12-09");
    for (const ns of SAMPLE_NAMESPACES) expect(sample[ns], ns).toBeTruthy();
    const text = render("Hello {{client.contact_name}}, {{project.name}} is led by {{project.lead}}. {{invoice.number}}: {{invoice.balance}}.", sample, { today: "2026-12-09", currency: "USD", workspaceName: "TDE" });
    expect(text).toBe("Hello Hannah Cole, Website redesign is led by Priya Raman. INV-0042: $4,800.");
  });
});

describe("the integrations list", () => {
  it("has unique keys and says when each not-yet-built service arrives", () => {
    const keys = INTEGRATIONS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const info of INTEGRATIONS) {
      if (info.how === "later") expect(info.arrives, info.key).toBeTruthy();
    }
    expect(integrationInfo("resend")?.how).toBe("key");
    expect(integrationInfo("stripe")?.how).toBe("later");
    expect(integrationInfo("nope")).toBeUndefined();
  });

  it("shows only the ends of a key", () => {
    expect(keyLabel("re_abcdefghijklmnop")).toBe("re_…mnop");
    expect(keyLabel("short")).toBe("••••");
    expect(keyLabel("re_abcdefghijklmnop")).not.toContain("defghijkl");
  });

  it("recognises the shape of a Resend key", () => {
    expect(looksLikeResendKey("re_123456789abc")).toBe(true);
    expect(looksLikeResendKey(" re_123456789abc ")).toBe(true);
    for (const bad of ["", "sk_live_123456789", "re_", "re_short", "re_has spaces inside"]) expect(looksLikeResendKey(bad), bad).toBe(false);
  });
});
