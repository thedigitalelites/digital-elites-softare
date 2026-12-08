import "server-only";
import { connection } from "next/server";
import { can, type Action, type Area } from "../permissions";
import { authenticate, type ApiCaller } from "./auth";
import { decodeCursor, hasScope, pageSize, paginate, rateHeaders, scopeFor, type Scope } from "./tokens";

/** Thrown by a handler to answer with an error in the API's shape. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what = "That record") => new ApiError(404, "not_found", `${what} could not be found.`);
export const invalid = (message: string) => new ApiError(422, "invalid", message);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id from the path. Anything that is not an id is answered as "not found", not passed to a query. */
export function pathId(value: string | undefined, what = "That record"): string {
  if (!value || !UUID.test(value)) throw notFound(what);
  return value;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}

const errorBody = (code: string, message: string) => ({ error: { code, message } });

export type ApiContext = ApiCaller & { request: Request; url: URL; params: Record<string, string | undefined> };

/** What the caller must be allowed: an action in an area (checked against role and scopes together), or a scope alone. */
type Need = { area: Area; action?: Action } | { scope: Scope } | { any: true };

/**
 * Wraps a route handler: authenticates the token, applies the rate limit,
 * checks the permission, and turns the result and any error into JSON.
 * A handler returns the body to send (with status 200), or a `created` body.
 */
export function api(need: Need, handler: (ctx: ApiContext) => Promise<unknown>) {
  return async (request: Request, route: { params: Promise<Record<string, string | undefined>> }): Promise<Response> => {
    await connection();
    const caller = await authenticate(request);
    if ("status" in caller) {
      const headers: Record<string, string> = caller.rate ? { ...rateHeaders(caller.rate.limit, caller.rate.used, caller.rate.resetSeconds), "retry-after": String(caller.rate.resetSeconds) } : { "www-authenticate": "Bearer" };
      return json(caller.status, errorBody(caller.code, caller.message), headers);
    }
    const headers = rateHeaders(caller.rate.limit, caller.rate.used, caller.rate.resetSeconds);
    try {
      if ("any" in need) {
        // Any valid token.
      } else if ("scope" in need) {
        if (!hasScope(caller.token.scopes, need.scope)) throw new ApiError(403, "forbidden", `This token does not have the ${need.scope} scope.`);
      } else {
        const action = need.action ?? "view";
        const scope = scopeFor(need.area, action);
        if (!scope || !hasScope(caller.token.scopes, scope)) throw new ApiError(403, "forbidden", scope ? `This token does not have the ${scope} scope.` : "The API does not offer that.");
        if (!can(caller.user, need.area, action)) throw new ApiError(403, "forbidden", "The role behind this token does not allow that.");
      }
      const body = await handler({ ...caller, request, url: new URL(request.url), params: await route.params });
      if (body instanceof Created) return json(201, { data: body.data }, headers);
      return json(200, body, headers);
    } catch (caught) {
      if (caught instanceof ApiError) return json(caught.status, errorBody(caught.code, caught.message), headers);
      console.error("API error:", caught instanceof Error ? (caught.stack ?? caught.message) : caught);
      return json(500, errorBody("internal", "Something went wrong on our side. The request was not completed."), headers);
    }
  };
}

export class Created {
  constructor(public data: unknown) {}
}

/** A page of a list, in the API's envelope. */
export function page<T, R>(ctx: ApiContext, rows: T[], serialize: (row: T) => R): { data: R[]; next_cursor: string | null } {
  const limit = pageSize(ctx.url.searchParams.get("limit"));
  const slice = paginate(rows, decodeCursor(ctx.url.searchParams.get("cursor")), limit);
  return { data: slice.data.map(serialize), next_cursor: slice.next_cursor };
}

/** The JSON body of a request, as an object. Anything else is a 422. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    throw invalid("The request body must be JSON.");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw invalid("The request body must be a JSON object.");
  return body as Record<string, unknown>;
}
