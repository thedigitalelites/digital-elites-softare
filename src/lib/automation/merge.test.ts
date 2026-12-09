import { describe, expect, it } from "vitest";
import { HIDDEN_MONEY, fieldsIn, lookup, moneyAreasIn, relativeDay, render, unknownFields, type Bundle } from "./merge";

const bundle: Bundle = {
  client: { name: "Maple Dental Studio" },
  task: { ref: "WEB-12", title: "Homepage copy", due_date: "2026-12-08", done: false, assignees: ["Aisha", "Tomas"] },
  deal: { value: 1250050 },
  invoice: { number: "INV-0042", balance: 480000 },
  payload: { email: "ada@example.com", plan: { name: "Pro" } },
};
const options = { today: "2026-12-09", currency: "USD", workspaceName: "The Digital Elites" };

describe("merge fields", () => {
  it("fills in fields from the records", () => {
    expect(render("{{task.ref}} {{ task.title }} for {{client.name}}", bundle, options)).toBe("WEB-12 Homepage copy for Maple Dental Studio");
  });

  it("writes dates for people and keeps them plain for machines", () => {
    expect(render("Due {{task.due_date}}", bundle, options)).toBe("Due Dec 8, 2026");
    expect(render("{{task.due_date}}", bundle, { ...options, raw: true })).toBe("2026-12-08");
  });

  it("knows today and days either side of it", () => {
    expect(render("{{today}}", bundle, { ...options, raw: true })).toBe("2026-12-09");
    expect(render("{{today+3}}", bundle, { ...options, raw: true })).toBe("2026-12-12");
    expect(render("{{ today - 9 }}", bundle, { ...options, raw: true })).toBe("2026-11-30");
    expect(relativeDay("tomorrow", "2026-12-09")).toBeNull();
  });

  it("formats money, and hides it from readers who may not see it", () => {
    expect(render("Worth {{deal.value}}", bundle, options)).toBe("Worth $12,500.50");
    expect(render("{{deal.value}}", bundle, { ...options, raw: true })).toBe("12500.50");
    const hidden = render("Worth {{deal.value}}, owed {{invoice.balance}}", bundle, { ...options, seesMoney: (area) => area === "invoices" });
    expect(hidden).toBe(`Worth ${HIDDEN_MONEY}, owed $4,800`);
  });

  it("writes yes and no, lists, and the company name", () => {
    expect(render("{{task.done}} / {{task.assignees}} / {{workspace.name}}", bundle, options)).toBe("no / Aisha, Tomas / The Digital Elites");
  });

  it("reads incoming data by path", () => {
    expect(render("{{payload.email}} on {{payload.plan.name}}", bundle, options)).toBe("ada@example.com on Pro");
    expect(lookup(bundle, "payload.plan.name")).toBe("Pro");
    expect(lookup(bundle, "payload.plan.name.first")).toBeUndefined();
  });

  it("leaves an unknown field empty, so braces never reach a client", () => {
    expect(render("Hello {{client.nickname}}!", bundle, options)).toBe("Hello !");
    expect(render("Hello {{nonsense}}", bundle, options)).toBe("Hello ");
  });

  it("does not let a value bring in more merge fields", () => {
    const sneaky: Bundle = { lead: { name: "{{deal.value}}" }, deal: { value: 100 } };
    expect(render("Lead: {{lead.name}}", sneaky, options)).toBe("Lead: {{deal.value}}");
  });

  it("lists the fields a text uses and the money areas it would show", () => {
    expect(fieldsIn("{{a.b}} and {{ a.b }} and {{c.d}}")).toEqual(["a.b", "c.d"]);
    expect(moneyAreasIn("{{deal.value}} {{invoice.total}} {{task.title}}").sort()).toEqual(["deals", "invoices"]);
    expect(moneyAreasIn("{{task.title}}")).toEqual([]);
  });

  it("reports fields that belong to no known record", () => {
    expect(unknownFields("{{client.name}} {{clinet.name}} {{today+1}} {{workspace.name}}", ["client", "task"])).toEqual(["clinet.name"]);
    expect(unknownFields("{{lead.name}} {{lead.nickname}} {{lead.cf_abc}} {{payload.anything}} {{payment.amount}} {{payment.tip}}", ["lead", "payload", "payment"])).toEqual(["lead.nickname", "payment.tip"]);
  });
});
