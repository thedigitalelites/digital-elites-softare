/**
 * Merge fields: {{client.name}}, {{task.due_date}}, {{today}}. Pure.
 *
 * A "bundle" holds the records a rule or template can read, one object per
 * namespace: { task: { title, due_date, … }, project: { … }, payload: { … } }.
 * Money is held in minor units and formatted here, and only for readers who
 * may see it.
 */
import { addDays, formatDate, isIsoDate } from "../format";
import { formatMoney } from "../money";
import type { Area } from "../permissions";
import { fieldInfo } from "./catalog";

export type Bundle = Record<string, Record<string, unknown> | undefined>;

export type RenderOptions = {
  today: string;
  currency: string;
  workspaceName: string;
  /** Says whether the reader may see money in an area. Leave out to show all money. */
  seesMoney?: (area: Area) => boolean;
  /** Keep dates as YYYY-MM-DD and money as plain numbers, for machines. */
  raw?: boolean;
};

const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const HIDDEN_MONEY = "(amount hidden)";

/** Reads "task.title" or "payload.contact.email" out of a bundle. Undefined when any step is missing. */
export function lookup(bundle: Bundle, path: string): unknown {
  const parts = path.split(".");
  let at: unknown = bundle;
  for (const part of parts) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}

/** {{today}}, {{today+3}} and {{today-7}} as a date. Null for anything else. */
export function relativeDay(token: string, today: string): string | null {
  const match = /^today\s*(?:([+-])\s*(\d{1,4}))?$/.exec(token.trim());
  if (!match) return null;
  const days = match[2] ? Number(match[2]) * (match[1] === "-" ? -1 : 1) : 0;
  return addDays(today, days);
}

function show(value: unknown, path: string, options: RenderOptions): string {
  if (value === null || value === undefined) return "";
  const info = fieldInfo(path);
  if (info?.kind === "money" && typeof value === "number") {
    if (info.money && options.seesMoney && !options.seesMoney(info.money)) return HIDDEN_MONEY;
    return options.raw ? (value / 100).toFixed(2) : formatMoney(value, options.currency);
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return value.map((v) => String(v)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  if (!options.raw && isIsoDate(text)) return formatDate(text);
  return text;
}

/** Replaces every merge field. Unknown fields become empty text, so a typo never leaks braces to a client. */
export function render(template: string, bundle: Bundle, options: RenderOptions): string {
  return template.replace(TOKEN, (_whole, token: string) => {
    const name = token.trim();
    const day = relativeDay(name, options.today);
    if (day) return options.raw ? day : formatDate(day);
    if (name === "workspace.name") return options.workspaceName;
    return show(lookup(bundle, name), name, options);
  });
}

/** The merge fields a text uses, in order of first use. */
export function fieldsIn(template: string): string[] {
  const seen = new Set<string>();
  for (const match of template.matchAll(TOKEN)) seen.add(match[1].trim());
  return [...seen];
}

/** The permission areas whose money a text would show. Used to decide who gets which wording. */
export function moneyAreasIn(template: string): Area[] {
  const areas = new Set<Area>();
  for (const name of fieldsIn(template)) {
    const info = fieldInfo(name);
    if (info?.kind === "money" && info.money) areas.add(info.money);
  }
  return [...areas];
}

/**
 * Merge fields in a text that will come out empty: a record the text cannot
 * read, or a field that record does not have. Incoming data and custom fields
 * cannot be known ahead of time, so they are never reported.
 */
export function unknownFields(template: string, namespaces: string[]): string[] {
  return fieldsIn(template).filter((name) => {
    if (name === "workspace.name" || /^today\s*([+-]\s*\d+)?$/.test(name)) return false;
    const [ns, ...rest] = name.split(".");
    if (!namespaces.includes(ns)) return true;
    const key = rest.join(".");
    if (ns === "payload" || key === "id" || key.startsWith("cf_")) return false;
    return fieldInfo(name) === null;
  });
}
