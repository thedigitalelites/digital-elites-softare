/**
 * Signed, expiring links for the local storage driver. They do what a signed
 * link to a bucket does: name one file, work for a few minutes, and cannot be
 * altered without the app secret.
 */
import { safeEqual, sign } from "./secret";

export type LocalLink = { key: string; expires: number; name: string; type: string; inline: boolean };

const payload = (l: LocalLink): string => [l.key, l.expires, l.name, l.type, l.inline ? "1" : "0"].join("\n");

/** Query string for a link that works until `expires` (seconds since 1970) and for this key only. */
export function signLocalLink(link: LocalLink): string {
  const params = new URLSearchParams({ key: link.key, exp: String(link.expires), name: link.name, type: link.type, inline: link.inline ? "1" : "0" });
  params.set("sig", sign(payload(link), "files"));
  return params.toString();
}

/** The link's contents when the signature is right and it has not expired. */
export function verifyLocalLink(params: URLSearchParams, nowSeconds: number): LocalLink | null {
  const key = params.get("key") ?? "";
  const expires = Number(params.get("exp"));
  const link: LocalLink = { key, expires, name: params.get("name") ?? "", type: params.get("type") ?? "", inline: params.get("inline") === "1" };
  if (!key || key.includes("..") || key.startsWith("/") || !Number.isFinite(expires)) return null;
  if (!safeEqual(params.get("sig") ?? "", sign(payload(link), "files"))) return null;
  return expires >= nowSeconds ? link : null;
}
