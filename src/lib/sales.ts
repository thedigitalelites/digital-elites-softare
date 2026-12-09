/**
 * Sales rules and labels that do not touch the database. Shared by server
 * code, client components and unit tests.
 */
import type { ActivityType, DealStatus, LeadStatus } from "@/db/schema";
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

export {
  CUSTOM_FIELD_ENTITY_LABEL,
  CUSTOM_FIELD_TYPE_LABEL,
  SALES_FIELD_ENTITIES as CUSTOM_FIELD_ENTITIES,
  customFieldName,
  customValueText,
  parseOptions,
  readCustomValues,
  type CustomFieldDef,
} from "./custom-fields";
