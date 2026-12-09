import type { Metadata } from "next";
import Link from "next/link";
import { checkIntegrationAction, disconnectIntegrationAction } from "@/actions/integrations";
import { ResultButton } from "@/components/forms";
import { KeyConnectForm } from "@/components/integration-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { listConnections, recentIntegrationLogs } from "@/lib/integration-store";
import { INTEGRATIONS, INTEGRATION_GROUPS, type IntegrationInfo } from "@/lib/integrations";
import { can } from "@/lib/permissions";
import { backupStore, fileStore } from "@/lib/storage";

export const metadata: Metadata = { title: "Integrations" };

const chip = (label: string, className: string) => <span className={`chip ${className}`}>{label}</span>;

export default async function IntegrationsPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const connections = new Map((await listConnections()).map((c) => [c.provider, c]));
  const resendLogs = await recentIntegrationLogs("resend", 10);
  const files = fileStore();
  const backups = backupStore();
  const envEmail = (process.env.EMAIL_PROVIDER ?? "").toLowerCase();
  const envKey = Boolean(process.env.RESEND_API_KEY);
  const now = new Date();
  const all: readonly IntegrationInfo[] = INTEGRATIONS;

  const status = (info: IntegrationInfo) => {
    const connection = connections.get(info.key);
    if (info.how === "later") return chip("Not built yet", "bg-canvas text-muted");
    if (info.how === "api") return chip("Ready to use", "bg-brand-soft text-ink");
    if (info.how === "server") return files.ready && backups.ready ? chip("Set up on the server", "bg-brand-soft text-ink") : chip("Needs attention", "bg-danger-soft text-danger");
    if (connection) return connection.status === "error" ? chip("Connected, with an error", "bg-danger-soft text-danger") : chip("Connected", "bg-brand-soft text-ink");
    if (info.key === "resend" && envEmail === "file") return chip("Test mode on the server", "bg-warn-soft text-warn");
    if (info.key === "resend" && envKey) return chip("Set up on the server", "bg-brand-soft text-ink");
    return chip("Not connected", "bg-canvas text-body");
  };

  return (
    <div>
      <PageHeader
        title="Integrations"
        description="The outside services the suite works with, in one place: which are connected, when each was last used, and what went wrong. Keys are stored encrypted and are never shown again after they are saved."
      />
      {canEdit ? null : <ViewOnlyNote what="integrations" />}

      {INTEGRATION_GROUPS.map((group) => {
        const items = all.filter((i) => i.group === group);
        return (
          <section key={group} className="mb-12" aria-labelledby={`int-${group}`}>
            <h2 id={`int-${group}`} className="section-title mb-3">
              {group}
            </h2>
            <ul className="divide-y divide-line border-y border-line">
              {items.map((info) => {
                const connection = connections.get(info.key);
                return (
                  <li key={info.key} className="py-4" data-integration={info.key}>
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-ink">{info.name}</h3>
                        <p className="max-w-3xl text-body">{info.does}</p>
                        <p className="text-[0.9rem] text-muted">
                          Connects by: {info.method}
                          {info.arrives ? `. Arrives with: ${info.arrives}` : ""}.
                        </p>
                      </div>
                      {status(info)}
                    </div>

                    {info.key === "resend" ? (
                      <div className="mt-3 space-y-3">
                        {connection ? (
                          <p className="text-body" data-connection-status={connection.status}>
                            Key <span className="code">{connection.label}</span>, connected {relativeTime(connection.connectedAt, now)}.{" "}
                            {connection.lastSyncAt ? `Last worked ${relativeTime(connection.lastSyncAt, now)}.` : "Not used yet."}
                            {connection.lastError ? <span className="block text-danger">Last error: {connection.lastError}</span> : null}
                          </p>
                        ) : envEmail === "file" ? (
                          <p className="text-body">
                            The server is set to write emails to a folder instead of sending them (EMAIL_PROVIDER=file). That is for trying things out; a key connected here is stored but not used until that
                            setting is removed.
                          </p>
                        ) : envKey ? (
                          <p className="text-body">A key is set on the server (RESEND_API_KEY). Connecting one here replaces it without a restart.</p>
                        ) : (
                          <p className="text-body">No key yet, so no email is sent. Emails wait in the queue until one is connected.</p>
                        )}
                        <Editable when={canEdit}>
                          <div className="flex flex-wrap items-start gap-3">
                            {connection ? (
                              <>
                                <ResultButton action={checkIntegrationAction.bind(null, "resend")}>Check the connection</ResultButton>
                                <ResultButton action={disconnectIntegrationAction.bind(null, "resend")} confirmLabel="Confirm disconnect" className="btn btn-danger btn-sm">
                                  Disconnect
                                </ResultButton>
                              </>
                            ) : null}
                          </div>
                          <div className="mt-3">
                            <KeyConnectForm provider="resend" name="Resend" replace={Boolean(connection)} />
                          </div>
                        </Editable>
                        <p className="hint">
                          The sender addresses, the sending domain&apos;s DNS records and the email log are on the{" "}
                          <Link href="/admin/email" className="link">
                            Email page
                          </Link>
                          .
                        </p>
                        {resendLogs.length > 0 ? (
                          <details className="rounded-lg border border-line">
                            <summary className="cursor-pointer px-4 py-2.5 font-semibold text-ink">Connection log</summary>
                            <ul className="space-y-1 border-t border-line px-4 py-3" data-integration-log>
                              {resendLogs.map((entry) => (
                                <li key={entry.id} className="flex flex-wrap gap-x-3 text-[0.93rem]">
                                  <span className="w-24 shrink-0 text-muted">{relativeTime(entry.createdAt, now)}</span>
                                  <span className={entry.level === "error" ? "text-danger" : "text-body"}>{entry.message}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </div>
                    ) : null}

                    {info.key === "storage" ? (
                      <div className="mt-3 space-y-1 text-body">
                        <p>{files.ready ? `Files: ${files.store.where}.` : `Files: ${files.reason}`}</p>
                        <p>{backups.ready ? `Backups: ${backups.store.where}.` : `Backups: ${backups.reason}`}</p>
                        <p className="hint">
                          Storage keys are set on the server, not here, because the backup of the database must not depend on the database. Status, last backup and limits are on the{" "}
                          <Link href="/admin/system" className="link">
                            Files and backups page
                          </Link>
                          .
                        </p>
                      </div>
                    ) : null}

                    {info.key === "suite_api" ? (
                      <p className="mt-3 text-body">
                        Make a service token, add an outgoing webhook for the events the other tool should hear about, and an incoming webhook for what it sends back:{" "}
                        <Link href="/admin/api" className="link">
                          API and webhooks
                        </Link>
                        . The calls and the signature scheme are in the{" "}
                        <Link href="/admin/api/reference" className="link">
                          API reference
                        </Link>
                        .
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
