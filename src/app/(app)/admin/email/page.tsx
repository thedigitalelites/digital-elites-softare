import { desc } from "drizzle-orm";
import type { Metadata } from "next";
import { checkSendingDomainAction, removeSuppressionAction, retryEmailAction, sendTestEmailAction } from "@/actions/email";
import { ConfirmButton, ResultButton } from "@/components/forms";
import { EmailSettingsForm, SendingDomainForm, SuppressionForm } from "@/components/system-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { db } from "@/db/client";
import { emailMessages, emailSuppressions } from "@/db/schema";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { domainReady } from "@/lib/email/domain";
import { emailReady } from "@/lib/email/outbox";
import { emailSetup } from "@/lib/email/provider";
import { relativeTime } from "@/lib/format";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Email" };

const TEMPLATE_LABEL: Record<string, string> = { invite: "Invitation", password_reset: "Password reset", notification: "Notification", digest: "Daily digest", test: "Test" };
const STATUS_STYLE: Record<string, string> = {
  queued: "bg-canvas text-body",
  sent: "bg-brand-soft text-ink",
  delivered: "bg-brand-soft text-ink",
  failed: "bg-danger-soft text-danger",
  bounced: "bg-danger-soft text-danger",
  complained: "bg-danger-soft text-danger",
  suppressed: "bg-warn-soft text-warn",
};
const PROVIDER_NAME: Record<string, string> = { resend: "Resend" };
const RECORD_STYLE = { ok: "bg-brand-soft text-ink", missing: "bg-danger-soft text-danger", different: "bg-warn-soft text-warn" } as const;
const RECORD_LABEL = { ok: "In place", missing: "Missing", different: "Different" } as const;

export default async function EmailSettingsPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const [ws, ready, log, suppressed] = await Promise.all([
    getWorkspace(),
    emailReady(),
    db.select().from(emailMessages).orderBy(desc(emailMessages.createdAt)).limit(40),
    db.select().from(emailSuppressions).orderBy(desc(emailSuppressions.createdAt)).limit(200),
  ]);
  const setup = emailSetup();
  const toFolder = setup.ready && setup.provider.name === "file";
  const records = ws?.emailDomainRecords ?? [];
  const now = new Date();

  return (
    <div className="max-w-5xl">
      <PageHeader title="Email" description="How the suite sends email: the provider, who it comes from, the sending domain, and a log of what went out." />
      {canEdit ? null : <ViewOnlyNote what="these settings" />}

      <p className={`alert mb-8 ${ready.ready && !toFolder ? "alert-ok" : "alert-error"}`} data-email-ready={ready.ready}>
        {!ready.ready
          ? `Email is not being sent yet. ${ready.reason} Until then, invitations and reset links are shown on screen for you to pass on yourself.`
          : toFolder
            ? "Email is being written to a folder on the server instead of being sent (EMAIL_PROVIDER is set to file). That is for development and testing: nobody receives anything."
            : `Email is being sent through ${setup.ready ? PROVIDER_NAME[setup.provider.name] ?? setup.provider.name : "the provider"}.`}
      </p>

      <Editable when={canEdit}>
        <section className="mb-12 max-w-3xl" aria-labelledby="em-sender">
          <h2 id="em-sender" className="section-title mb-3">
            Who email comes from
          </h2>
          <EmailSettingsForm
            settings={{ fromName: ws?.emailFromName ?? "", fromAddress: ws?.emailFromAddress ?? "", marketingAddress: ws?.emailMarketingAddress ?? "", replyTo: ws?.emailReplyTo ?? "" }}
          />
          <div className="mt-4">
            <ResultButton action={sendTestEmailAction}>Send me a test email</ResultButton>
          </div>
        </section>

        <section className="mb-12" aria-labelledby="em-domain-title">
          <h2 id="em-domain-title" className="section-title">
            Sending domain
          </h2>
          <p className="hint mb-3 max-w-3xl">
            Mail providers trust email only when the domain it comes from says the sender is allowed. That takes three kinds of DNS record: SPF and DKIM, which the
            email provider gives you, and DMARC, which tells receivers what to do with mail that fails them. Use a subdomain kept for the suite, so the main domain&apos;s
            own email is not affected.
          </p>
          <SendingDomainForm domain={ws?.emailDomain ?? ""} />
          {records.length > 0 ? (
            <>
              <div className="mt-5 overflow-x-auto">
                <table className="table min-w-[56rem]" data-dns-records>
                  <thead>
                    <tr>
                      <th>For</th>
                      <th>Type</th>
                      <th>Host</th>
                      <th>Value</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r) => (
                      <tr key={`${r.purpose}-${r.type}-${r.host}`}>
                        <td className="font-semibold text-ink">{r.purpose}</td>
                        <td>
                          {r.type}
                          {r.priority !== undefined ? <span className="text-muted">, priority {r.priority}</span> : null}
                        </td>
                        <td className="tabular break-all">{r.host}</td>
                        <td className="tabular max-w-[24rem] break-all text-[0.9rem]">{r.value}</td>
                        <td>
                          {r.status ? <span className={`chip ${RECORD_STYLE[r.status]}`}>{RECORD_LABEL[r.status]}</span> : <span className="text-muted">Not checked</span>}
                          {r.status === "different" && r.found ? <span className="mt-0.5 block break-all text-[0.86rem] text-muted">Found: {r.found}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <ResultButton action={checkSendingDomainAction} className="btn btn-primary btn-sm">
                  Check records
                </ResultButton>
                <span className="text-muted">
                  {ws?.emailDomainCheckedAt ? `Last checked ${relativeTime(ws.emailDomainCheckedAt, now)}. ${domainReady(records) ? "The domain is ready." : "Not ready yet."}` : "Not checked yet."}
                </span>
              </div>
              <p className="hint mt-2 max-w-3xl">
                The DMARC value shown is a safe starting point that only reports. If the domain already has a DMARC record, keep it: any valid one counts as in place.
              </p>
            </>
          ) : null}
        </section>

        <section className="mb-12" aria-labelledby="em-log">
          <h2 id="em-log" className="section-title">
            Recent email
          </h2>
          <p className="hint mb-3">The last 40 messages. The text of an email is kept only until it is sent; the provider reports delivery and bounces back here.</p>
          {log.length === 0 ? (
            <p className="text-muted">Nothing has been sent yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table min-w-[52rem]" data-email-log>
                <thead>
                  <tr>
                    <th>To</th>
                    <th>Subject</th>
                    <th>Kind</th>
                    <th>Status</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {log.map((m) => (
                    <tr key={m.id}>
                      <td className="break-all">{m.toAddress}</td>
                      <td>{m.subject}</td>
                      <td>
                        {TEMPLATE_LABEL[m.template] ?? m.template}
                        {m.stream === "marketing" ? <span className="chip ml-2">Marketing</span> : null}
                      </td>
                      <td>
                        <span className={`chip ${STATUS_STYLE[m.status] ?? "bg-canvas text-body"}`}>{m.status === "queued" && m.attempts > 0 ? "retrying" : m.status}</span>
                        {m.lastError && m.status !== "sent" && m.status !== "delivered" ? <span className="mt-0.5 block max-w-[18rem] text-[0.86rem] text-muted">{m.lastError}</span> : null}
                        {m.status === "failed" && m.html ? (
                          <span className="mt-1 block">
                            <ResultButton action={retryEmailAction.bind(null, m.id)}>Send again</ResultButton>
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap text-muted">{relativeTime(m.sentAt ?? m.createdAt, now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="em-suppressed">
          <h2 id="em-suppressed" className="section-title">
            Do-not-email list
          </h2>
          <p className="hint mb-3 max-w-3xl">
            An address lands here by itself when an email to it bounces or the person marks one as spam. Nothing is sent to these addresses, because sending to them
            again damages the domain&apos;s reputation.
          </p>
          {suppressed.length > 0 ? (
            <ul className="mb-4 max-w-3xl divide-y divide-line border-y border-line">
              {suppressed.map((s) => (
                <li key={s.address} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                  <span className="break-all font-semibold text-ink">{s.address}</span>
                  <span className="text-muted">
                    {s.reason === "bounce" ? "Bounced" : s.reason === "complaint" ? "Marked as spam" : "Added by hand"}, {relativeTime(s.createdAt, now)}
                  </span>
                  <span className="ml-auto">
                    <ConfirmButton action={removeSuppressionAction.bind(null, s.address)} label="Allow again" confirmLabel="Confirm" className="btn btn-ghost btn-sm" />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-muted">No addresses are blocked.</p>
          )}
          <SuppressionForm />
        </section>
      </Editable>
    </div>
  );
}
