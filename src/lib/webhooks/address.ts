/**
 * Which network addresses a webhook may be sent to. Pure.
 *
 * An admin types the URL, but the request leaves from the server, which can
 * reach things the admin's browser cannot: the database host, the cloud
 * metadata service, other containers. So private, loopback and link-local
 * addresses are refused, and the check is made on the address the name
 * resolves to at the moment of sending, not on the name.
 */

function ipv4Parts(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function privateV4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true; // protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  return a >= 224; // multicast and reserved
}

/** True for addresses that are not on the public internet. Anything unreadable counts as private. */
export function isPrivateAddress(address: string): boolean {
  const text = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = ipv4Parts(text);
  if (v4) return privateV4(v4);
  if (!text.includes(":")) return true;
  if (text === "::" || text === "::1") return true;
  // IPv4 written inside IPv6: ::ffff:10.0.0.1 or ::ffff:a00:1
  const mapped = /^::ffff:(.+)$/.exec(text);
  if (mapped) {
    const inner = ipv4Parts(mapped[1]);
    if (inner) return privateV4(inner);
    const hex = mapped[1].split(":");
    if (hex.length === 2 && hex.every((h) => /^[0-9a-f]{1,4}$/.test(h))) {
      const n = (parseInt(hex[0], 16) << 16) | parseInt(hex[1], 16);
      return privateV4([(n >>> 24) & 255, (n >>> 16) & 255]);
    }
    return true;
  }
  const first = parseInt(text.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; error: string };

/** Checks the shape of a webhook URL. `allowPrivate` is for development and tests, where the receiver is on this machine. */
export function checkWebhookUrl(raw: string, allowPrivate: boolean): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: "Enter a full web address, starting with https://." };
  }
  if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:")) return { ok: false, error: "The address must start with https://." };
  if (url.username || url.password) return { ok: false, error: "Leave the user name and password out of the address." };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate) {
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
      return { ok: false, error: "That address points inside the server's own network." };
    }
    if ((ipv4Parts(host) || host.includes(":")) && isPrivateAddress(host)) return { ok: false, error: "That address points inside the server's own network." };
  }
  return { ok: true, url };
}
