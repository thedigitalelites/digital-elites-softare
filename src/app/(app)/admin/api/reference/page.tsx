import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { ALL_SCOPES, DEFAULT_PAGE, MAX_PAGE, rateLimitPerMinute } from "@/lib/api/tokens";
import { requireCan } from "@/lib/auth";
import { EVENT_TYPES, EVENT_TYPE_KEYS } from "@/lib/automation/catalog";
import { workspaceInfo } from "@/lib/automation/records";
import { MAX_DELIVERY_ATTEMPTS, RETRY_MINUTES, TOLERANCE_SECONDS } from "@/lib/webhooks/signature";

export const metadata: Metadata = { title: "API reference" };

const ENDPOINTS: { method: string; path: string; scope: string; does: string }[] = [
  { method: "GET", path: "/me", scope: "any", does: "The token, the role behind it, and what the two allow together." },
  { method: "GET", path: "/projects", scope: "projects:read", does: "Projects. Add ?archived=true to include archived ones." },
  { method: "GET", path: "/projects/{id}", scope: "projects:read", does: "One project. The agreed fee and rate are included only for roles that see money on clients." },
  { method: "GET", path: "/projects/{id}/tasks", scope: "projects:read", does: "Its tasks, subtasks included. Filters: ?done=true|false, ?assignee_id=." },
  { method: "POST", path: "/projects/{id}/tasks", scope: "projects:write", does: "Create a task: title, and optionally description, status, priority, start_date, due_date, assignee_ids." },
  { method: "GET", path: "/tasks/{id}", scope: "projects:read", does: "One task." },
  { method: "PATCH", path: "/tasks/{id}", scope: "projects:write", does: "Change the fields sent: title, description, status, priority, start_date, due_date, assignee_ids." },
  { method: "GET", path: "/clients", scope: "clients:read", does: "Clients. Prospects are included only for roles that see the pipeline." },
  { method: "GET", path: "/clients/{id}", scope: "clients:read", does: "One client, with its custom fields." },
  { method: "GET", path: "/contacts", scope: "sales:read", does: "Contacts. Search with ?q=." },
  { method: "GET", path: "/leads", scope: "sales:read", does: "Leads. Filter with ?status=new|working|converted|disqualified." },
  { method: "POST", path: "/leads", scope: "sales:write", does: "Create a lead: name, and optionally email, phone, company, source, message." },
  { method: "GET", path: "/deals", scope: "sales:read", does: "Deals. Filter with ?status=open|won|lost. The value is included only for roles that see deal values." },
  { method: "GET", path: "/deals/{id}", scope: "sales:read", does: "One deal." },
  { method: "GET", path: "/invoices", scope: "finance:read", does: "Invoices. Filter with ?status=draft|unpaid|overdue|paid|void." },
  { method: "GET", path: "/invoices/{id}", scope: "finance:read", does: "One invoice with its lines." },
  { method: "GET", path: "/people", scope: "people:read", does: "The team directory: names, email addresses, job titles." },
  { method: "GET", path: "/events", scope: "events:read", does: "What happened, oldest first. Pass the last sequence you saw as ?after=." },
];

export default async function ApiReferencePage() {
  await requireCan("settings");
  const ws = await workspaceInfo();
  const base = `${ws.appUrl}/api/v1`;
  const backoff = RETRY_MINUTES.map((m) => (m >= 60 ? `${m / 60} h` : `${m} min`)).join(", ");

  return (
    <div className="max-w-4xl">
      <p className="mb-2">
        <Link href="/admin/api" className="link">
          Back to API and webhooks
        </Link>
      </p>
      <PageHeader title="API reference" description="For whoever connects n8n, Zapier or a script. Everything here follows the same roles as the screens: a token never reads or changes more than its role allows." />

      <section className="mb-12" aria-labelledby="ref-auth">
        <h2 id="ref-auth" className="section-title mb-2">
          Calling the API
        </h2>
        <p className="mb-3 text-body">
          The API is at <span className="code">{base}</span>. Send a token in the Authorization header. Bodies and answers are JSON.
        </p>
        <pre className="code mb-3">{`curl ${base}/me \\
  -H "Authorization: Bearer tde_svc_…"`}</pre>
        <ul className="list-disc space-y-1.5 pl-5 text-body">
          <li>
            <strong className="text-ink">Tokens.</strong> A personal token (<span className="code">tde_pat_…</span>) acts as the person who made it. A service token (<span className="code">tde_svc_…</span>) acts as a
            role. Either is limited further by its scopes: {ALL_SCOPES.map((scope, i) => (
              <span key={scope}>
                {i > 0 ? ", " : ""}
                <span className="code">{scope}</span>
              </span>
            ))}
            .
          </li>
          <li>
            <strong className="text-ink">Money.</strong> Amounts are sent only when the role behind the token may see money in that area. When it may not, the keys are absent from the answer, not set to zero.
          </li>
          <li>
            <strong className="text-ink">Lists.</strong> A list answers with <span className="code">data</span> and <span className="code">next_cursor</span>. Pass <span className="code">?cursor=</span> to get the
            next page and <span className="code">?limit=</span> (default {DEFAULT_PAGE}, at most {MAX_PAGE}) to size it.
          </li>
          <li>
            <strong className="text-ink">Rate limit.</strong> {rateLimitPerMinute()} requests a minute for each token. Every answer carries <span className="code">X-RateLimit-Limit</span>,{" "}
            <span className="code">X-RateLimit-Remaining</span> and <span className="code">X-RateLimit-Reset</span>. Over the limit, the answer is 429 with <span className="code">Retry-After</span>.
          </li>
          <li>
            <strong className="text-ink">Errors.</strong> <span className="code">{'{"error":{"code":"…","message":"…"}}'}</span> with status 401 (no valid token), 403 (scope or role does not allow it), 404, 422 (the
            body is not valid) or 429.
          </li>
          <li>
            <strong className="text-ink">Dates and amounts.</strong> Dates are <span className="code">YYYY-MM-DD</span>, times are ISO 8601 in UTC, amounts are decimal strings such as{" "}
            <span className="code">&quot;1250.00&quot;</span>.
          </li>
        </ul>
      </section>

      <section className="mb-12" aria-labelledby="ref-endpoints">
        <h2 id="ref-endpoints" className="section-title mb-3">
          Endpoints
        </h2>
        <div className="overflow-x-auto">
          <table className="table min-w-[48rem]">
            <thead>
              <tr>
                <th>Call</th>
                <th>Scope</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              {ENDPOINTS.map((e) => (
                <tr key={`${e.method} ${e.path}`}>
                  <td className="whitespace-nowrap">
                    <span className="code">
                      {e.method} {e.path}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">{e.scope === "any" ? "Any token" : <span className="code">{e.scope}</span>}</td>
                  <td className="text-body">{e.does}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-12" aria-labelledby="webhooks">
        <h2 id="webhooks" className="section-title mb-2">
          Outgoing webhooks
        </h2>
        <p className="mb-3 text-body">
          Each event is POSTed as JSON with three headers: <span className="code">X-TDE-Event</span> (the type), <span className="code">X-TDE-Delivery</span> (an id that stays the same across retries, so a
          receiver can ignore repeats) and <span className="code">X-TDE-Signature</span>.
        </p>
        <pre className="code mb-3">{`X-TDE-Signature: t=1765000000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd

signed text  = "<t>.<the raw request body>"
v1           = hex( HMAC-SHA256( signing secret, signed text ) )`}</pre>
        <p className="mb-3 text-body">
          To verify: recompute <span className="code">v1</span> from the raw body exactly as received, compare in constant time, and refuse a timestamp more than {TOLERANCE_SECONDS / 60} minutes old. In Node:
        </p>
        <pre className="code mb-3">{`const crypto = require("node:crypto");

function verify(secret, rawBody, header) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > ${TOLERANCE_SECONDS}) return false;
  const expected = crypto.createHmac("sha256", secret).update(parts.t + "." + rawBody).digest("hex");
  return expected.length === parts.v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}`}</pre>
        <p className="mb-3 text-body">
          In n8n, use a Webhook node set to return the raw body, then a Code node with the function above. Answer with any 2xx status within 10 seconds. Anything else is tried again after {backoff}:{" "}
          {MAX_DELIVERY_ATTEMPTS} tries in all. A 4xx answer other than 408, 425 and 429 is not retried, because the same request would fail the same way.
        </p>
        <details className="rounded-lg border border-line">
          <summary className="cursor-pointer px-4 py-2.5 font-semibold text-ink">Event types</summary>
          <ul className="grid gap-x-6 gap-y-1 border-t border-line px-4 py-3 sm:grid-cols-2">
            {EVENT_TYPE_KEYS.map((type) => (
              <li key={type}>
                <span className="code">{type}</span> <span className="text-muted">{EVENT_TYPES[type].label}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="ref-incoming">
        <h2 id="ref-incoming" className="section-title mb-2">
          Incoming webhooks
        </h2>
        <p className="mb-3 text-body">
          Each source has its own address under <span className="code">{ws.appUrl}/api/hooks/</span>. POST a JSON object or a form to it. The answer is 202 when it was accepted. What was sent is then handed to
          every automation triggered by that source.
        </p>
        <pre className="code mb-3">{`curl -X POST ${ws.appUrl}/api/hooks/whk_… \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Ada Hart","email":"ada@example.com","message":"We need a new website"}'`}</pre>
        <p className="text-body">
          A source set to require a signature also needs <span className="code">X-Signature</span>: the hex HMAC-SHA256 of the raw body, keyed with the source&apos;s signing secret. A{" "}
          <span className="code">sha256=</span> prefix is accepted.
        </p>
      </section>
    </div>
  );
}
