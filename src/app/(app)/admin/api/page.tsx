import type { Metadata } from "next";
import Link from "next/link";
import { EndpointForm, HookSwitch, SourceForm, TokenForm } from "@/components/api-forms";
import { LinkToCopy } from "@/components/forms";
import { TokenTable } from "@/components/token-table";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { canAssignRole } from "@/lib/access";
import { listAllTokens, listEndpoints, listSources } from "@/lib/api-data";
import { rateLimitPerMinute } from "@/lib/api/tokens";
import { requireCan } from "@/lib/auth";
import { workspaceInfo } from "@/lib/automation/records";
import { relativeTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { listRoles } from "@/lib/role-data";

export const metadata: Metadata = { title: "API and webhooks" };

const DELIVERY_WORDS: Record<string, string> = { delivered: "Delivered", pending: "Trying", failed: "Failed" };

export default async function ApiPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const [tokens, endpoints, sources, roles, ws] = await Promise.all([listAllTokens(), listEndpoints(), listSources(), listRoles(), workspaceInfo()]);
  const service = tokens.filter((t) => t.kind === "service");
  const personal = tokens.filter((t) => t.kind === "personal");
  const now = new Date();

  return (
    <div>
      <PageHeader
        title="API and webhooks"
        description="How other tools connect: n8n, Zapier, or a script of your own. The API reads and writes records, outgoing webhooks tell another tool when something happens, and incoming webhooks let another tool hand data to an automation."
      >
        <Link href="/admin/api/reference" className="btn btn-secondary">
          API reference
        </Link>
      </PageHeader>
      {canEdit ? null : <ViewOnlyNote what="the API and webhook settings" />}

      <section className="mb-14" aria-labelledby="api-service">
        <h2 id="api-service" className="section-title">
          Service tokens
        </h2>
        <p className="hint mb-3 max-w-3xl">
          For a tool rather than a person. A service token acts as a role, so it keeps working when people join and leave. The API is at <span className="code">{ws.appUrl}/api/v1</span> and allows{" "}
          {rateLimitPerMinute()} requests a minute for each token.
        </p>
        {service.length > 0 ? <TokenTable rows={service} who="role" canRevoke={canEdit} label="Service tokens" /> : <p className="mb-4 text-muted">No service tokens yet.</p>}
        <Editable when={canEdit}>
          <div className="mt-5 max-w-4xl rounded-xl border border-line p-5">
            <h3 className="mb-3 font-bold text-ink">New service token</h3>
            <TokenForm kind="service" roles={roles.filter((r) => r.kind !== "client" && canAssignRole(user, r)).map((r) => ({ id: r.id, name: r.name }))} />
          </div>
        </Editable>
      </section>

      <section className="mb-14" aria-labelledby="api-personal">
        <h2 id="api-personal" className="section-title">
          Personal tokens
        </h2>
        <p className="hint mb-3 max-w-3xl">
          Each team member makes their own under their account, and a personal token can do only what its owner can. They are listed here so one can be revoked if a laptop is lost or someone leaves.{" "}
          <Link href="/account/api-tokens" className="link">
            Your own tokens
          </Link>
        </p>
        {personal.length > 0 ? <TokenTable rows={personal} who="owner" canRevoke={canEdit} label="Personal tokens" /> : <p className="text-muted">Nobody has made a personal token yet.</p>}
      </section>

      <section className="mb-14" aria-labelledby="api-out">
        <h2 id="api-out" className="section-title">
          Outgoing webhooks
        </h2>
        <p className="hint mb-3 max-w-3xl">
          Each event is sent to the address as signed JSON. If the other side is down, it is tried again over about nine hours, then marked failed, and can be sent again by hand. The signature scheme is in the{" "}
          <Link href="/admin/api/reference#webhooks" className="link">
            reference
          </Link>
          .
        </p>
        {endpoints.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="table min-w-[52rem]" aria-label="Webhook endpoints">
              <thead>
                <tr>
                  <th>Endpoint</th>
                  <th>Sends</th>
                  <th>Last delivery</th>
                  <th>Switch</th>
                </tr>
              </thead>
              <tbody>
                {endpoints.map((endpoint) => (
                  <tr key={endpoint.id} data-endpoint={endpoint.name}>
                    <td className="max-w-[26rem]">
                      <Link href={`/admin/api/endpoints/${endpoint.id}`} className="font-bold text-ink hover:underline">
                        {endpoint.name}
                      </Link>
                      <span className="block break-all text-[0.9rem] text-muted">{endpoint.url}</span>
                    </td>
                    <td>
                      {endpoint.events.length === 0 ? "Only what automations send" : `${endpoint.events.length} ${endpoint.events.length === 1 ? "event" : "events"}`}
                      <span className="block text-[0.9rem] text-muted">{endpoint.includeMoney ? "With amounts" : "Without amounts"}</span>
                    </td>
                    <td>
                      {endpoint.lastStatus && endpoint.lastAt ? (
                        <>
                          <span className={endpoint.lastStatus === "failed" ? "font-semibold text-danger" : "text-body"}>{DELIVERY_WORDS[endpoint.lastStatus] ?? endpoint.lastStatus}</span>
                          <span className="block text-[0.9rem] text-muted">{relativeTime(new Date(endpoint.lastAt), now)}</span>
                        </>
                      ) : (
                        <span className="text-muted">Nothing sent yet</span>
                      )}
                      {endpoint.failed > 0 ? <span className="block text-[0.9rem] text-danger">{endpoint.failed} failed</span> : null}
                    </td>
                    <td>
                      <Editable when={canEdit}>
                        <HookSwitch kind="endpoint" id={endpoint.id} name={endpoint.name} enabled={endpoint.enabled} />
                      </Editable>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mb-4 text-muted">No endpoints yet.</p>
        )}
        <Editable when={canEdit}>
          <div className="mt-5 max-w-5xl rounded-xl border border-line p-5">
            <h3 className="mb-3 font-bold text-ink">New endpoint</h3>
            <EndpointForm />
          </div>
        </Editable>
      </section>

      <section aria-labelledby="api-in">
        <h2 id="api-in" className="section-title">
          Incoming webhooks
        </h2>
        <p className="hint mb-3 max-w-3xl">
          Each source gets its own address. Whatever is posted there, as JSON or as a form, starts any automation whose trigger is that incoming webhook: for example, &quot;create a lead&quot; from a website form.
          Treat an address like a password.
        </p>
        {sources.length > 0 ? (
          <ul className="space-y-3">
            {sources.map((source) => (
              <li key={source.id} className="rounded-lg border border-line p-4" data-source={source.name}>
                <div className="flex flex-wrap items-center gap-3">
                  <Link href={`/admin/api/sources/${source.id}`} className="flex-1 font-bold text-ink hover:underline">
                    {source.name}
                  </Link>
                  <span className="text-[0.9rem] text-muted">
                    {source.signed ? "Signature required." : "No signature."} {source.lastReceivedAt ? `Last call ${relativeTime(source.lastReceivedAt, now)}.` : "No calls yet."}
                  </span>
                  <Editable when={canEdit}>
                    <HookSwitch kind="source" id={source.id} name={source.name} enabled={source.enabled} />
                  </Editable>
                </div>
                {source.address ? <LinkToCopy link={source.address} label={`Address of ${source.name}`} /> : <p className="mt-2 text-danger">The address can no longer be read. Give this source a new address on its page.</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-muted">No incoming webhooks yet.</p>
        )}
        <Editable when={canEdit}>
          <div className="mt-5 max-w-3xl rounded-xl border border-line p-5">
            <h3 className="mb-3 font-bold text-ink">New incoming webhook</h3>
            <SourceForm />
          </div>
        </Editable>
      </section>
    </div>
  );
}
