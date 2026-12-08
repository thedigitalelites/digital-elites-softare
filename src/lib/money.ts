/**
 * Money helpers. Amounts are stored as whole minor units (cents) in the
 * workspace currency, so sums never pick up floating-point drift.
 */

/** Ten billion in major units. Anything larger is a typing mistake. */
const MAX_MINOR = 1_000_000_000_000;

/**
 * Reads what a person typed into a money field: "12500", "12,500.50", "$1,200".
 * Returns minor units, or null when the text is empty, negative or not a number.
 */
export function parseMoney(input: string): number | null {
  const cleaned = input
    .trim()
    .replace(/[\s,]/g, "")
    .replace(/^[^\d.-]+/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return null;
  return minor;
}

/** "$12,500" or "$12,500.50". With compact, "$12.5K" for tight spaces such as board columns. */
export function formatMoney(minor: number, currency: string, opts: { compact?: boolean } = {}): string {
  const major = minor / 100;
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      notation: opts.compact ? "compact" : "standard",
      minimumFractionDigits: opts.compact || Number.isInteger(major) ? 0 : 2,
      maximumFractionDigits: opts.compact ? 1 : 2,
    }).format(major);
  } catch {
    // An unknown currency code: show the number rather than fail the page.
    return `${currency} ${major.toFixed(2)}`;
  }
}

/** The value to put back into a money input: "12500" or "12500.50". */
export function moneyInputValue(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return "";
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

/** Deal value multiplied by the chance of winning it, in minor units. */
export function weighted(amount: number, probability: number): number {
  return Math.round((amount * probability) / 100);
}

/** Like parseMoney, but a leading minus is allowed, for discount lines: "-150" is -15000. */
export function parseSignedMoney(input: string): number | null {
  const trimmed = input.trim();
  const negative = /^[-−]/.test(trimmed);
  const minor = parseMoney(negative ? trimmed.slice(1) : trimmed);
  if (minor === null) return null;
  return negative && minor !== 0 ? -minor : minor;
}
