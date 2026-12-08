/**
 * Custom fields: the extra fields an admin adds to a kind of record. Rules and
 * labels that do not touch the database, shared by server code, client
 * components and unit tests.
 */
import type { CustomFieldEntity, CustomFieldType, CustomValues } from "@/db/schema";
import { isIsoDate } from "./format";
import { formatMoney, parseMoney } from "./money";
import type { Area } from "./permissions";

/** In the order they are listed on the settings page. */
export const CUSTOM_FIELD_ENTITIES: CustomFieldEntity[] = ["client", "project", "task", "deal", "contact", "lead", "employee"];
export const SALES_FIELD_ENTITIES: CustomFieldEntity[] = ["deal", "contact", "lead"];
export const CUSTOM_FIELD_ENTITY_LABEL: Record<CustomFieldEntity, string> = {
  client: "Clients",
  project: "Projects",
  task: "Tasks",
  deal: "Deals",
  contact: "Contacts",
  lead: "Leads",
  employee: "Employees",
};
export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: "Text",
  number: "Number",
  money: "Money",
  date: "Date",
  select: "Dropdown",
  multi_select: "Multi-select",
  person: "Person",
  checkbox: "Checkbox",
  url: "Link",
  file: "File",
};
export const CUSTOM_FIELD_TYPES = Object.keys(CUSTOM_FIELD_TYPE_LABEL) as CustomFieldType[];

/** Kinds of record that have attachments, so a file field has something to point at. */
export const FILE_FIELD_ENTITIES: CustomFieldEntity[] = ["client", "project", "task", "deal", "employee"];
export const hasChoices = (type: CustomFieldType): boolean => type === "select" || type === "multi_select";
export const MAX_CUSTOM_FIELDS = 30;

/**
 * Whose "see money" decides who may read a money field on each kind of record.
 * Tasks and projects follow the client's record, like the agreed fee does;
 * employee money follows pay.
 */
export const CUSTOM_MONEY_AREA: Record<CustomFieldEntity, Area> = {
  client: "clients",
  project: "clients",
  task: "clients",
  deal: "deals",
  contact: "deals",
  lead: "deals",
  employee: "pay",
};

export type CustomFieldDef = {
  id: string;
  label: string;
  type: CustomFieldType;
  options: string[];
};

export const customFieldName = (id: string) => `cf_${id}`;

/** The fields a viewer may see: money fields are dropped for anyone who may not see money there. */
export function visibleDefs<T extends { type: CustomFieldType }>(defs: T[], seesMoney: boolean): T[] {
  return seesMoney ? defs : defs.filter((def) => def.type !== "money");
}

export type ValueContext = {
  /** Ids of the people who may be chosen in a person field. */
  people?: ReadonlySet<string>;
  /** Ids of the files attached to the record. */
  files?: ReadonlySet<string>;
};

/**
 * Validates the custom field inputs of a submitted form. `get` returns the
 * raw value posted for a field name; a multi-select posts its choices joined
 * with commas. Empty values are left out of the result.
 */
export function readCustomValues(
  defs: CustomFieldDef[],
  get: (name: string) => string | undefined,
  context: ValueContext = {},
): { values: CustomValues } | { error: string } {
  const values: CustomValues = {};
  for (const def of defs) {
    const raw = (get(customFieldName(def.id)) ?? "").trim();
    if (def.type === "checkbox") {
      if (raw === "on" || raw === "true" || raw === "yes") values[def.id] = true;
      continue;
    }
    if (raw === "") continue;
    switch (def.type) {
      case "text":
        if (raw.length > 500) return { error: `${def.label} must be 500 characters or fewer.` };
        values[def.id] = raw;
        break;
      case "number":
        if (!/^-?\d+(\.\d+)?$/.test(raw)) return { error: `${def.label} must be a number.` };
        values[def.id] = raw;
        break;
      case "money": {
        const minor = parseMoney(raw);
        if (minor === null) return { error: `Enter ${def.label} as an amount, for example 1,250.00.` };
        values[def.id] = String(minor);
        break;
      }
      case "date":
        if (!isIsoDate(raw)) return { error: `${def.label} must be a valid date.` };
        values[def.id] = raw;
        break;
      case "select":
        if (!def.options.includes(raw)) return { error: `Choose one of the options for ${def.label}.` };
        values[def.id] = raw;
        break;
      case "multi_select": {
        const picked = [...new Set(raw.split(",").map((part) => part.trim()).filter(Boolean))];
        if (picked.some((option) => !def.options.includes(option))) return { error: `Choose from the options for ${def.label}.` };
        if (picked.length > 0) values[def.id] = def.options.filter((option) => picked.includes(option));
        break;
      }
      case "person":
        if (context.people && !context.people.has(raw)) return { error: `Choose a team member for ${def.label}.` };
        values[def.id] = raw;
        break;
      case "url":
        if (raw.length > 500 || !/^https?:\/\/[^\s"'<>]+$/i.test(raw)) return { error: `${def.label} must be a web address starting with http:// or https://.` };
        values[def.id] = raw;
        break;
      case "file":
        if (context.files && !context.files.has(raw)) return { error: `Choose one of this record's files for ${def.label}.` };
        values[def.id] = raw;
        break;
    }
  }
  return { values };
}

export type DisplayContext = {
  currency?: string;
  /** Person id to name. */
  people?: ReadonlyMap<string, string>;
  /** File id to name. */
  files?: ReadonlyMap<string, string>;
};

/** A stored custom value as display text. */
export function customValueText(def: CustomFieldDef, value: CustomValues[string] | undefined, context: DisplayContext = {}): string {
  if (def.type === "checkbox") return value === true ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value !== "string" || value === "") return "";
  if (def.type === "money") {
    const minor = Number(value);
    return Number.isFinite(minor) ? formatMoney(minor, context.currency ?? "USD") : "";
  }
  if (def.type === "person") return context.people?.get(value) ?? "";
  if (def.type === "file") return context.files?.get(value) ?? "";
  return value;
}

/** What an input for the field should show when editing a stored value. */
export function customInputValue(def: CustomFieldDef, value: CustomValues[string] | undefined): string {
  if (Array.isArray(value)) return value.join(",");
  if (typeof value !== "string") return "";
  if (def.type === "money") {
    const minor = Number(value);
    return Number.isFinite(minor) ? (minor / 100).toFixed(2) : "";
  }
  return value;
}

/** "Brand refresh, Website, SEO" typed by an admin becomes the list of choices. */
export function parseOptions(input: string): string[] {
  const seen = new Set<string>();
  for (const part of input.split(/[\n,]/)) {
    const option = part.trim().slice(0, 80);
    if (option) seen.add(option);
  }
  return [...seen].slice(0, 50);
}

/**
 * Stored values as a plain object keyed by field label, for the API and for
 * webhooks. Money comes out as a decimal string and only when `seesMoney`.
 */
export function customValuesOut(defs: CustomFieldDef[], values: CustomValues | null | undefined, seesMoney: boolean): Record<string, string | boolean | string[]> {
  const out: Record<string, string | boolean | string[]> = {};
  for (const def of visibleDefs(defs, seesMoney)) {
    const value = values?.[def.id];
    if (value === undefined || value === "") continue;
    if (def.type === "money" && typeof value === "string") out[def.label] = (Number(value) / 100).toFixed(2);
    else out[def.label] = value;
  }
  return out;
}
