/**
 * Extra hosts a request may come from, for a preview behind a tunnel or a
 * GitHub Codespaces port. Those proxies can rewrite the Origin header, so the
 * usual "origin equals host" comparison fails there for a genuine request.
 *
 * Set ALLOWED_ORIGINS to a comma-separated list of hosts, written the way
 * Next.js writes them: "localhost:3000", "*.app.github.dev" (one label) or
 * "**.example.com" (one or more labels). Leave it unset in production.
 *
 * next.config.ts passes the same list to Server Actions; the two upload routes
 * use sameOrigin() below.
 */
export function allowedOrigins(value: string | undefined = process.env.ALLOWED_ORIGINS): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Whether a host ("app.example.com" or "localhost:3000") matches one entry. */
export function hostMatches(host: string, entry: string): boolean {
  const h = host.toLowerCase();
  if (entry.startsWith("**.")) {
    const rest = entry.slice(2);
    return h.endsWith(rest) && h.length > rest.length;
  }
  if (entry.startsWith("*.")) {
    const rest = entry.slice(1);
    if (!h.endsWith(rest)) return false;
    const label = h.slice(0, h.length - rest.length);
    return label.length > 0 && !label.includes(".");
  }
  return h === entry;
}

/**
 * True when a request's Origin is the app itself. A request without an Origin
 * header passes: browsers always send one on the cross-site posts this guards
 * against, and the session cookie is SameSite=Lax as the first lock.
 */
export function sameOrigin(headers: Headers, extra: string[] = allowedOrigins()): boolean {
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!origin || !host) return true;
  let from: string;
  try {
    from = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  if (from === host.toLowerCase()) return true;
  return extra.some((entry) => hostMatches(from, entry));
}
