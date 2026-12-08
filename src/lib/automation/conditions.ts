/**
 * The "only if" part of a rule: field comparisons joined with AND or OR. Pure.
 */
import { isIsoDate } from "../format";
import { fieldInfo } from "./catalog";
import { lookup, relativeDay, type Bundle } from "./merge";

export const OPERATORS = {
  equals: { label: "is", needsValue: true },
  not_equals: { label: "is not", needsValue: true },
  contains: { label: "contains", needsValue: true },
  not_contains: { label: "does not contain", needsValue: true },
  greater_than: { label: "is greater than / after", needsValue: true },
  less_than: { label: "is less than / before", needsValue: true },
  is_empty: { label: "is empty", needsValue: false },
  is_not_empty: { label: "is not empty", needsValue: false },
} as const;

export type Operator = keyof typeof OPERATORS;
export const OPERATOR_KEYS = Object.keys(OPERATORS) as Operator[];
export const isOperator = (value: unknown): value is Operator => typeof value === "string" && Object.prototype.hasOwnProperty.call(OPERATORS, value);

export type Rule = { field: string; op: string; value?: string };
export type Conditions = { match: "all" | "any"; rules: Rule[] };

export const NO_CONDITIONS: Conditions = { match: "all", rules: [] };

const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || value === "" || value === false || (Array.isArray(value) && value.length === 0);

const asNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
};

const asText = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
};

const TRUE_WORDS = new Set(["yes", "true", "1", "on", "done"]);

/**
 * Compares two values the way a person would expect: numbers as numbers, dates
 * as dates, and text without regard to case. Returns null when they cannot be ordered.
 */
function order(actual: unknown, wanted: string, money: boolean): number | null {
  const a = asNumber(actual);
  const b = asNumber(wanted);
  if (a !== null && b !== null) {
    // Money is stored in minor units; people type major units.
    const left = money ? a / 100 : a;
    return left === b ? 0 : left < b ? -1 : 1;
  }
  const text = asText(actual);
  if (isIsoDate(text) && isIsoDate(wanted)) return text === wanted ? 0 : text < wanted ? -1 : 1;
  return null;
}

function same(actual: unknown, wanted: string, money: boolean): boolean {
  if (typeof actual === "boolean") return actual === TRUE_WORDS.has(wanted.trim().toLowerCase());
  if (Array.isArray(actual)) return actual.some((item) => asText(item).trim().toLowerCase() === wanted.trim().toLowerCase());
  const ordered = order(actual, wanted, money);
  if (ordered !== null) return ordered === 0;
  return asText(actual).trim().toLowerCase() === wanted.trim().toLowerCase();
}

/** One comparison. An unknown operator is never true, so a broken rule cannot let everything through. */
export function test(rule: Rule, bundle: Bundle, today: string): boolean {
  const actual = lookup(bundle, rule.field);
  const money = fieldInfo(rule.field)?.kind === "money";
  const raw = (rule.value ?? "").trim();
  const token = /^\{\{(.+)\}\}$/.exec(raw);
  const wanted = (token ? relativeDay(token[1], today) : null) ?? raw;
  switch (rule.op) {
    case "is_empty":
      return isBlank(actual);
    case "is_not_empty":
      return !isBlank(actual);
    case "equals":
      return same(actual, wanted, money);
    case "not_equals":
      return !same(actual, wanted, money);
    case "contains":
      return wanted !== "" && asText(actual).toLowerCase().includes(wanted.toLowerCase());
    case "not_contains":
      return wanted === "" || !asText(actual).toLowerCase().includes(wanted.toLowerCase());
    case "greater_than": {
      const ordered = order(actual, wanted, money);
      return ordered !== null && ordered > 0;
    }
    case "less_than": {
      const ordered = order(actual, wanted, money);
      return ordered !== null && ordered < 0;
    }
    default:
      return false;
  }
}

/** True when the conditions hold. No rules means "always". */
export function holds(conditions: Conditions | null | undefined, bundle: Bundle, today: string): boolean {
  const rules = conditions?.rules ?? [];
  if (rules.length === 0) return true;
  return conditions?.match === "any" ? rules.some((rule) => test(rule, bundle, today)) : rules.every((rule) => test(rule, bundle, today));
}

/** A rule in words, for the automation's summary and the run log. */
export function describeRule(rule: Rule, labelOf: (field: string) => string): string {
  const op = isOperator(rule.op) ? OPERATORS[rule.op] : null;
  if (!op) return "an unknown comparison";
  return op.needsValue ? `${labelOf(rule.field)} ${op.label} "${rule.value ?? ""}"` : `${labelOf(rule.field)} ${op.label}`;
}
