import "server-only";
import { headers } from "next/headers";
import { configuredAppUrl } from "./email/provider";

/**
 * The address people reach the app at, for links in emails. APP_URL wins when
 * it is set; otherwise the address of the current request is used.
 */
export async function appOrigin(): Promise<string> {
  const configured = configuredAppUrl();
  if (configured) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
