/**
 * API tokens and scopes. Pure.
 *
 * A token looks like tde_pat_<43 characters> (personal) or tde_svc_<…>
 * (service). Only its SHA-256 is stored. What a token may do is the overlap
 * of two things: what its role allows (read on every request, so a role
 * change applies at once) and the scopes ticked when it was made.
 */
import { createHash, randomBytes } from "node:crypto";
import { AREA, AREAS, type Action, type Area, type Permissions } from "../permissions";

export const TOKEN_KINDS = ["personal", "service"] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

const PREFIX: Record<TokenKind, string> = { personal: "tde_pat_", service: "tde_svc_" };
const TOKEN_SHAPE = /^tde_(pat|svc)_[A-Za-z0-9_-]{43}$/;

export const SCOPE_MODULES = {
  projects: { label: "Projects and tasks", areas: ["projects"] },
  sales: { label: "Sales: leads, deals and contacts", areas: ["deals", "contacts"] },
  clients: { label: "Clients", areas: ["clients"] },
  finance: { label: "Finance: invoices", areas: ["invoices"] },
  people: { label: "People directory", areas: [] },
  events: { label: "Event feed", areas: [] },
} as const satisfies Record<string, { label: string; areas: readonly Area[] }>;

export type ScopeModule = keyof typeof SCOPE_MODULES;
export const SCOPE_MODULE_KEYS = Object.keys(SCOPE_MODULES) as ScopeModule[];
export type Scope = `${ScopeModule}:${"read" | "write"}`;

/** Modules where the API can change things. The rest are read-only for now. */
export const WRITABLE: ScopeModule[] = ["projects", "sales"];

export const ALL_SCOPES: Scope[] = SCOPE_MODULE_KEYS.flatMap((m) => (WRITABLE.includes(m) ? [`${m}:read` as Scope, `${m}:write` as Scope] : [`${m}:read` as Scope]));

export const isScope = (value: unknown): value is Scope => typeof value === "string" && (ALL_SCOPES as string[]).includes(value);

/** Keeps the scopes that exist, dropping repeats. Write implies read for the same module. */
export function cleanScopes(input: unknown): Scope[] {
  const picked = new Set<Scope>(Array.isArray(input) ? input.filter(isScope) : []);
  for (const scope of [...picked]) {
    if (scope.endsWith(":write")) picked.add(scope.replace(":write", ":read") as Scope);
  }
  return ALL_SCOPES.filter((scope) => picked.has(scope));
}

export const hasScope = (scopes: readonly string[], needed: Scope): boolean => scopes.includes(needed);

/** The scope a permission check falls under. Areas the API does not cover have none, so tokens can never reach them. */
export function scopeFor(area: Area, action: Action): Scope | null {
  const module_ = SCOPE_MODULE_KEYS.find((m) => (SCOPE_MODULES[m].areas as readonly Area[]).includes(area));
  if (!module_) return null;
  if (action === "view" || action === "export") return `${module_}:read`;
  return WRITABLE.includes(module_) ? `${module_}:write` : null;
}

/**
 * What a token may do: the grants of its role, cut down to the areas and
 * actions its scopes cover. The result is used with a non-owner kind of
 * role, so that even an owner's token is held to its scopes: nothing here is
 * granted by rank alone. Areas the API does not cover (settings, the audit
 * log, pay, expenses, quotes, leave, finance reports) never appear.
 */
export function effectivePermissions(role: { kind: "owner" | "admin" | "member" | "client"; permissions: Permissions }, scopes: readonly string[]): Permissions {
  const out: Permissions = {};
  if (role.kind === "client") return out;
  for (const area of AREAS) {
    const all = AREA[area].actions;
    const granted = role.kind === "owner" ? all : (role.permissions[area]?.actions ?? []);
    const actions = granted.filter((action) => {
      const scope = scopeFor(area, action);
      return scope !== null && hasScope(scopes, scope);
    });
    if (!actions.includes("view")) continue;
    const money = role.kind === "owner" ? AREA[area].money !== "none" : role.permissions[area]?.money === true;
    out[area] = money ? { actions, money: true } : { actions };
  }
  return out;
}

export function newToken(kind: TokenKind): { token: string; hash: string; hint: string } {
  const token = PREFIX[kind] + randomBytes(32).toString("base64url");
  return { token, hash: hashApiToken(token), hint: `${token.slice(0, 12)}…${token.slice(-4)}` };
}

export const hashApiToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** The token from an Authorization header, or null when the header is not a well-formed bearer token of ours. */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return match && TOKEN_SHAPE.test(match[1]) ? match[1] : null;
}

export const kindOfToken = (token: string): TokenKind => (token.startsWith(PREFIX.service) ? "service" : "personal");

// Rate limiting ----------------------------------------------------------------------

export const DEFAULT_RATE_PER_MINUTE = 120;

export function rateLimitPerMinute(env: string | undefined = process.env.API_RATE_LIMIT_PER_MINUTE): number {
  const n = Number(env);
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : DEFAULT_RATE_PER_MINUTE;
}

/** The fixed one-minute window an instant falls in, and when it ends. */
export function rateWindow(now: Date): { start: Date; resetSeconds: number } {
  const startMs = Math.floor(now.getTime() / 60_000) * 60_000;
  return { start: new Date(startMs), resetSeconds: Math.max(1, Math.ceil((startMs + 60_000 - now.getTime()) / 1000)) };
}

export function rateHeaders(limit: number, used: number, resetSeconds: number): Record<string, string> {
  return { "X-RateLimit-Limit": String(limit), "X-RateLimit-Remaining": String(Math.max(0, limit - used)), "X-RateLimit-Reset": String(resetSeconds) };
}

// Pagination ------------------------------------------------------------------------

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;

export function pageSize(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_PAGE) : DEFAULT_PAGE;
}

/** Cursors are opaque to callers: the offset, base64url-encoded. */
export const encodeCursor = (offset: number): string => Buffer.from(String(offset)).toString("base64url");
export function decodeCursor(raw: string | null): number {
  if (!raw) return 0;
  const n = Number(Buffer.from(raw, "base64url").toString("utf8"));
  return Number.isInteger(n) && n >= 0 && n < 10_000_000 ? n : 0;
}

/** One page out of a full list, with the cursor for the next page when there is one. */
export function paginate<T>(rows: T[], offset: number, limit: number): { data: T[]; next_cursor: string | null } {
  const data = rows.slice(offset, offset + limit);
  return { data, next_cursor: offset + limit < rows.length ? encodeCursor(offset + limit) : null };
}
