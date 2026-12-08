/** Brand colour helpers. Pure, so safe to use on the server and in tests. */

export const DEFAULT_BRAND_COLOR = "#04EA86";

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

function channel(hex: string, start: number): number {
  const v = parseInt(hex.slice(start, start + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour to put on top of a brand-coloured fill: near-black or white, whichever reads better. */
export function readableOn(hex: string): "#111111" | "#FFFFFF" {
  return contrastRatio(hex, "#111111") >= contrastRatio(hex, "#FFFFFF") ? "#111111" : "#FFFFFF";
}

/**
 * CSS custom properties for a workspace's brand colour. Only a validated hex
 * value is ever written into the stylesheet.
 */
export function brandCss(color: string | null | undefined): string {
  const brand = isHexColor(color) ? color.toUpperCase() : DEFAULT_BRAND_COLOR;
  return `:root{--brand:${brand};--brand-fg:${readableOn(brand)};}`;
}

/** A stable colour for a person's avatar, derived from their id. */
const AVATAR_COLORS = ["#C8F8DE", "#FDE7B0", "#D9E4FF", "#F9D4E0", "#DDD6F8", "#CFEFF2", "#F5DCC8"];
export function avatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}
