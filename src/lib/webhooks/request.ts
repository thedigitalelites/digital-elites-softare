/**
 * Sends a webhook. Used by the worker, so it imports nothing from Next.js.
 *
 * The name is resolved by a lookup that refuses private addresses, and the
 * connection is made to exactly the address that passed, so a name cannot
 * answer "public" for the check and "private" for the connection. Redirects
 * are not followed. The response is read only far enough to log a snippet.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { checkWebhookUrl, isPrivateAddress } from "./address";

export const allowPrivateHosts = (): boolean => process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS === "true";

export type SendResult = { status: number | null; snippet: string; error: string; ms: number };

const TIMEOUT_MS = 10_000;
const SNIPPET_BYTES = 500;

const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const list = addresses as unknown as LookupAddress[];
    const allowed = list.filter((entry) => allowPrivateHosts() || !isPrivateAddress(entry.address));
    if (allowed.length === 0) {
      const refused = Object.assign(new Error("That address points inside the server's own network."), { code: "EPRIVATE" });
      return callback(refused, "", 0);
    }
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
};

/** POSTs a body and reports what came back. Never throws: a failure is a result with status null. */
export function postJson(rawUrl: string, body: string, headers: Record<string, string>): Promise<SendResult> {
  const started = Date.now();
  const done = (status: number | null, snippet: string, error: string): SendResult => ({ status, snippet, error, ms: Date.now() - started });
  const checked = checkWebhookUrl(rawUrl, allowPrivateHosts());
  if (!checked.ok) return Promise.resolve(done(null, "", checked.error));
  const { url } = checked;
  const client = url.protocol === "https:" ? https : http;

  return new Promise((resolve) => {
    const request = client.request(
      url,
      {
        method: "POST",
        lookup: guardedLookup,
        timeout: TIMEOUT_MS,
        headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "user-agent": "TDE-Suite-Webhooks/1", ...headers },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          if (size < SNIPPET_BYTES) chunks.push(chunk);
          size += chunk.length;
          // Enough to log; the rest of a large response is of no use here.
          if (size > 64_000) response.destroy();
        });
        const finish = () => resolve(done(response.statusCode ?? null, Buffer.concat(chunks).toString("utf8").slice(0, SNIPPET_BYTES), ""));
        response.on("end", finish);
        response.on("close", finish);
      },
    );
    request.on("timeout", () => request.destroy(new Error(`No answer within ${TIMEOUT_MS / 1000} seconds.`)));
    request.on("error", (error: NodeJS.ErrnoException) => {
      const message =
        error.code === "ENOTFOUND" ? "The address could not be found." : error.code === "ECONNREFUSED" ? "The connection was refused." : error.message || "The request failed.";
      resolve(done(null, "", message));
    });
    request.end(body);
  });
}
