/**
 * What leaves the suite: the shape of a record and of an event as sent to a
 * webhook or returned by the API. Pure. Money is included only when the
 * reader may see it, and then as a decimal string, never as minor units.
 */
import { customValuesOut, type CustomFieldDef } from "../custom-fields";
import type { Area } from "../permissions";
import { fieldInfo } from "./catalog";
import type { Bundle } from "./merge";

export type MoneyCheck = (area: Area) => boolean;
export type DefsByEntity = ReadonlyMap<string, CustomFieldDef[]>;

/** Area whose "see money" covers a custom money field, by namespace. Mirrors CUSTOM_MONEY_AREA. */
const CUSTOM_AREA: Record<string, Area> = { client: "clients", project: "clients", task: "clients", deal: "deals", contact: "deals", lead: "deals" };

/** One namespace of a bundle, ready to send: known fields, then custom fields by label. */
export function namespaceOut(ns: string, fields: Record<string, unknown>, defs: CustomFieldDef[], seesMoney: MoneyCheck): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const custom: Record<string, string | boolean | string[]> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith("cf_")) {
      custom[key.slice(3)] = value as string | boolean | string[];
      continue;
    }
    const info = fieldInfo(`${ns}.${key}`);
    if (info?.kind === "money") {
      if (info.money && !seesMoney(info.money)) continue;
      out[key] = typeof value === "number" ? (value / 100).toFixed(2) : null;
      continue;
    }
    out[key] = value ?? null;
  }
  const area = CUSTOM_AREA[ns];
  const labelled = customValuesOut(defs, custom, area ? seesMoney(area) : false);
  if (Object.keys(labelled).length > 0) out.custom_fields = labelled;
  return out;
}

/** A whole bundle, namespace by namespace. The free-form payload of a webhook or form is passed through. */
export function recordOut(bundle: Bundle, defs: DefsByEntity, seesMoney: MoneyCheck): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [ns, fields] of Object.entries(bundle)) {
    if (!fields) continue;
    out[ns] = ns === "payload" ? fields : namespaceOut(ns, fields, defs.get(ns) ?? [], seesMoney);
  }
  return out;
}

export type EventRow = {
  id: string;
  seq: number;
  type: string;
  entityType: string;
  entityId: string;
  payload: { summary?: string; changes?: Record<string, [unknown, unknown]>; data?: Record<string, unknown> };
  createdAt: Date;
};

const moneyValue = (value: unknown): unknown => (typeof value === "number" ? (value / 100).toFixed(2) : value);

/**
 * An event as outsiders see it. Changes to money fields, and the amount of a
 * payment, are left out for readers who may not see money in that area.
 */
export function eventOut(event: EventRow, seesMoney: MoneyCheck): Record<string, unknown> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [field, pair] of Object.entries(event.payload.changes ?? {})) {
    if (field.startsWith("cf_")) continue;
    const info = fieldInfo(`${event.entityType}.${field}`);
    if (info?.kind === "money") {
      if (info.money && !seesMoney(info.money)) continue;
      changes[field] = { from: moneyValue(pair[0]), to: moneyValue(pair[1]) };
      continue;
    }
    changes[field] = { from: pair[0] ?? null, to: pair[1] ?? null };
  }
  const out: Record<string, unknown> = {
    id: event.id,
    sequence: event.seq,
    type: event.type,
    record_type: event.entityType,
    record_id: event.entityId,
    summary: event.payload.summary ?? "",
    created_at: event.createdAt.toISOString(),
  };
  if (Object.keys(changes).length > 0) out.changes = changes;
  if (event.type === "payment.received" && event.payload.data) {
    const { amount, ...rest } = event.payload.data;
    out.payment = seesMoney("invoices") ? { ...rest, amount: moneyValue(amount) } : rest;
  }
  if (event.type === "webhook.received" && event.payload.data) out.payload = event.payload.data;
  return out;
}

/** The area whose "view" decides whether a reader may see an event at all. Null means nobody but admins. */
export function eventArea(entityType: string): Area | null {
  switch (entityType) {
    case "task":
    case "project":
      return "projects";
    case "client":
      return "clients";
    case "contact":
    case "lead":
      return "contacts";
    case "deal":
      return "deals";
    case "invoice":
    case "payment":
      return "invoices";
    case "expense":
      return "expenses";
    default:
      return "settings";
  }
}
