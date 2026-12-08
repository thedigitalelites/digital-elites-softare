import { describe, expect, it } from "vitest";
import { canBuildAutomations, canSeeAutomation, canSeeAutomations, canSwitchAutomation, ledModules } from "./access";
import { eventArea, eventOut, namespaceOut, recordOut, type EventRow } from "./output";
import { builtInRole } from "../permissions";
import type { CustomFieldDef } from "../custom-fields";

const all = () => true;
const none = () => false;
const defs: CustomFieldDef[] = [
  { id: "f1", label: "Service", type: "select", options: ["Website", "SEO"] },
  { id: "f2", label: "Retainer", type: "money", options: [] },
];

describe("a record as it leaves the suite", () => {
  const deal = { id: "d1", title: "Website redesign", value: 1250050, stage: "Proposal", cf_f1: "SEO", cf_f2: "150000" };

  it("sends money as a decimal string to readers who may see it", () => {
    expect(namespaceOut("deal", deal, defs, all)).toEqual({ id: "d1", title: "Website redesign", value: "12500.50", stage: "Proposal", custom_fields: { Service: "SEO", Retainer: "1500.00" } });
  });

  it("leaves money keys out entirely for readers who may not, custom money fields included", () => {
    const out = namespaceOut("deal", deal, defs, none);
    expect(out).toEqual({ id: "d1", title: "Website redesign", stage: "Proposal", custom_fields: { Service: "SEO" } });
    expect("value" in out).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/12500|1500|Retainer/);
  });

  it("applies the rule area by area", () => {
    const bundle = { deal, invoice: { number: "INV-1", total: 480000 }, payload: { anything: 1 } };
    const out = recordOut(bundle, new Map([["deal", defs]]), (area) => area === "invoices");
    expect(out.invoice).toEqual({ number: "INV-1", total: "4800.00" });
    expect(out.deal).not.toHaveProperty("value");
    expect(out.payload).toEqual({ anything: 1 });
  });
});

describe("an event as it leaves the suite", () => {
  const base: EventRow = { id: "e1", seq: 7, type: "deal.updated", entityType: "deal", entityId: "d1", payload: { summary: "updated", changes: { stage: ["Lead", "Proposal"], value: [100000, 250000], cf_f2: ["1", "2"] } }, createdAt: new Date("2026-12-09T10:00:00Z") };

  it("shows changes, with money only for readers who may see it", () => {
    expect(eventOut(base, all)).toMatchObject({ id: "e1", sequence: 7, type: "deal.updated", record_type: "deal", record_id: "d1", changes: { stage: { from: "Lead", to: "Proposal" }, value: { from: "1000.00", to: "2500.00" } } });
    const hidden = eventOut(base, none);
    expect(hidden.changes).toEqual({ stage: { from: "Lead", to: "Proposal" } });
    expect(JSON.stringify(hidden)).not.toMatch(/2500|1000/);
  });

  it("never sends raw custom field changes, which could be money", () => {
    expect(JSON.stringify(eventOut(base, all))).not.toMatch(/cf_f2/);
  });

  it("sends a payment's amount only to readers who see invoice money", () => {
    const payment: EventRow = { ...base, type: "payment.received", entityType: "payment", payload: { summary: "paid", data: { amount: 480000, paid_on: "2026-12-09", method: "Bank transfer", reference: "R1" } } };
    expect(eventOut(payment, all).payment).toEqual({ amount: "4800.00", paid_on: "2026-12-09", method: "Bank transfer", reference: "R1" });
    expect(eventOut(payment, none).payment).toEqual({ paid_on: "2026-12-09", method: "Bank transfer", reference: "R1" });
  });

  it("says which permission area guards each kind of record", () => {
    expect(eventArea("task")).toBe("projects");
    expect(eventArea("payment")).toBe("invoices");
    expect(eventArea("lead")).toBe("contacts");
    expect(eventArea("webhook_source")).toBe("settings");
  });
});

describe("who may do what with automations", () => {
  const role = (key: string) => {
    const found = builtInRole(key);
    if (!found) throw new Error(`no role ${key}`);
    return { role: found.kind, permissions: found.permissions };
  };
  const owner = { role: "owner" as const };
  const admin = role("admin");
  const salesLead = role("sales_lead");
  const salesRep = role("sales_rep");
  const deliveryLead = role("delivery_lead");
  const deliveryMember = role("delivery_member");
  const readyMadeSales = { module: "sales", templateKey: "new_lead" };
  const ownSales = { module: "sales", templateKey: null };

  it("lets owners and admins build", () => {
    expect(canBuildAutomations(owner)).toBe(true);
    expect(canBuildAutomations(admin)).toBe(true);
    expect(canBuildAutomations(salesLead)).toBe(false);
  });

  it("names the modules a lead leads", () => {
    expect(ledModules(salesLead)).toContain("sales");
    expect(ledModules(deliveryLead)).toContain("projects");
    expect(ledModules(salesRep)).toEqual([]);
    expect(ledModules(deliveryMember)).toEqual([]);
  });

  it("lets a module lead switch that module's ready-made automations, and nothing else", () => {
    expect(canSwitchAutomation(salesLead, readyMadeSales)).toBe(true);
    expect(canSwitchAutomation(salesLead, ownSales)).toBe(false);
    expect(canSwitchAutomation(salesLead, { module: "projects", templateKey: "task_overdue" })).toBe(false);
    expect(canSwitchAutomation(deliveryLead, { module: "projects", templateKey: "task_overdue" })).toBe(true);
    expect(canSwitchAutomation(salesRep, readyMadeSales)).toBe(false);
    expect(canSwitchAutomation(admin, ownSales)).toBe(true);
  });

  it("shows a module lead only what they may switch", () => {
    expect(canSeeAutomations(salesLead)).toBe(true);
    expect(canSeeAutomations(salesRep)).toBe(false);
    expect(canSeeAutomation(salesLead, readyMadeSales)).toBe(true);
    expect(canSeeAutomation(salesLead, ownSales)).toBe(false);
    expect(canSeeAutomation(admin, ownSales)).toBe(true);
  });
});
