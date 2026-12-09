/**
 * Sales rules and labels that do not touch the database. Shared by server
 * code, client components and unit tests.
 */
import type {
  ActivityType,
  CustomFieldEntity,
  CustomFieldType,
  CustomValues,
  DealStatus,
  LeadStatus,
} from "@/db/schema";
import { isIsoDate } from "./format";
import { weighted } from "./money";

export const ACTIVITY_TYPES: ActivityType[] = ["note", "call", "email", "meeting", "todo"];
export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  note: "Note",
  call: "Call",
  email: "Email",
  meeting: "Meeting",
  todo: "To-do",
};

export const LEAD_STATUSES: LeadStatus[] = ["new", "working", "converted", "disqualified"];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New",
  working: "Working",
  converted: "Converted",
  disqualified: "Disqualified",
};

export const DEAL_STATUS_LABEL: Record<DealStatus, string> = { open: "Open", won: "Won", lost: "Lost" };

export const CUSTOM_FIELD_ENTITIES: CustomFieldEntity[] = ["deal", "contact", "lead"];
export const CUSTOM_FIELD_ENTITY_LABEL: Record<CustomFieldEntity, string> = {
  deal: "Deals",
  contact: "Contacts",
  lead: "Leads",
};
export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  select: "Choice list",
  checkbox: "Checkbox",
};

/** Suggestions offered in the source field. People can type anything else. */
export const LEAD_SOURCES = ["Website form", "Referral", "Upwork", "Social media", "Cold outreach", "Event"];
export const WEB_FORM_SOURCE = "Website form";

export const dealRef = (number: number) => `D-${number}`;

/** Won deals as a share of all closed deals, 0 to 100, or null when nothing has closed. */
export function winRate(won: number, lost: number): number | null {
  const closed = won + lost;
  return closed === 0 ? null : Math.round((won / closed) * 100);
}

/** The month of `iso` and the following ones, as "YYYY-MM". */
export function forecastMonths(iso: string, count = 6): string[] {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(year, month + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export type ForecastDeal = { amount: number; probability: number; expectedCloseDate: string | null };
export type ForecastBucket = { key: string; count: number; total: number; weighted: number };

/**
 * Groups open deals by the month they are expected to close. Deals expected
 * before the first month are "overdue", deals after the last are "later", and
 * deals with no date are "undated", so every open deal is counted once.
 */
export function bucketForecast(
  deals: ForecastDeal[],
  months: string[],
): { months: ForecastBucket[]; overdue: ForecastBucket; later: ForecastBucket; undated: ForecastBucket } {
  const empty = (key: string): ForecastBucket => ({ key, count: 0, total: 0, weighted: 0 });
  const byMonth = new Map(months.map((m) => [m, empty(m)]));
  const overdue = empty("overdue");
  const later = empty("later");
  const undated = empty("undated");
  const first = months[0] ?? "";
  for (const deal of deals) {
    const month = deal.expectedCloseDate?.slice(0, 7);
    const bucket = !month ? undated : (byMonth.get(month) ?? (month < first ? overdue : later));
    bucket.count += 1;
    bucket.total += deal.amount;
    bucket.weighted += weighted(deal.amount, deal.probability);
  }
  return { months: [...byMonth.values()], overdue, later, undated };
}

// Custom fields ----------------------------------------------------------------

export type CustomFieldDef = {
  id: string;
  label: string;
  type: CustomFieldType;
  options: string[];
};

export const customFieldName = (id: string) => `cf_${id}`;

/**
 * Validates the custom field inputs of a submitted form. `get` returns the
 * raw value posted for a field name. Empty values are left out of the result.
 */
export function readCustomValues(
  defs: CustomFieldDef[],
  get: (name: string) => string | undefined,
): { values: CustomValues } | { error: string } {
  const values: CustomValues = {};
  for (const def of defs) {
    const raw = (get(customFieldName(def.id)) ?? "").trim();
    if (def.type === "checkbox") {
      if (raw === "on" || raw === "true") values[def.id] = true;
      continue;
    }
    if (raw === "") continue;
    if (def.type === "text" && raw.length > 500) return { error: `${def.label} must be 500 characters or fewer.` };
    if (def.type === "number" && !/^-?\d+(\.\d+)?$/.test(raw)) return { error: `${def.label} must be a number.` };
    if (def.type === "date" && !isIsoDate(raw)) return { error: `${def.label} must be a valid date.` };
    if (def.type === "select" && !def.options.includes(raw)) return { error: `Choose one of the options for ${def.label}.` };
    values[def.id] = raw;
  }
  return { values };
}

/** A stored custom value as display text. */
export function customValueText(def: CustomFieldDef, value: string | boolean | undefined): string {
  if (def.type === "checkbox") return value === true ? "Yes" : "No";
  return typeof value === "string" ? value : "";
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
