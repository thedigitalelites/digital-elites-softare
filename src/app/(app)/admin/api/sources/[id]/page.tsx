import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteSourceAction, rollSourceAddressAction, setSourceSecretAction } from "@/actions/webhooks";
import { HookSwitch } from "@/components/api-forms";
import { ConfirmButton, LinkToCopy, ResultButton } from "@/components/forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { getSource, LOG_PAGE } from "@/lib/api-data";
import { requireCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { isUuid } from "@/lib/urls";
import { INCOMING_PER_MINUTE, MAX_INCOMING_BYTES } from "@/lib/webhooks/sources";

export const metadata: Metadata = { title: "Incoming webhook" };

export default async function SourcePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getSource(id);
  if (!found) notFound();
  const { source, receipts } = found;
  const now = new Date();

  return (
    <div className="max-w-5xl">
      <p className="mb-2">
        <Link href="/admin/api" className="link">
          Back to API and webhooks
        </Link>
      </p>
      <PageHeader title={source.name} description="An address that another tool posts data to.">
        <Editable when={canEdit}>
          <HookSwitch kind="source" id={source.id} name={source.name} enabled={source.enabled} />
        </Editable>
      </PageHeader>
      {canEdit ? null : <ViewOnlyNote what="this incoming webhook" />}

      <section className="mb-12" aria-labelledby="src-address">
        <h2 id="src-address" className="section-title">
          Address
        </h2>
        <p className="hint mb-1 max-w-3xl">
          Post JSON, or a form, to this address. Up to {MAX_INCOMING_BYTES / 1024} KB a call and {INCOMING_PER_MINUTE} calls a minute. The answer is 202 when the data was accepted.
        </p>
        {source.address ? <LinkToCopy link={source.address} label="Webhook address" /> : <p className="text-danger">The address can no longer be read. Make a new one.</p>}
        <p className="hint mt-3 max-w-3xl">
          To act on what arrives, build an automation whose trigger is &quot;An incoming webhook arrives&quot; and choose this source. Its steps read what was posted as incoming data: a field sent as{" "}
          <span className="code">email</span> is <span className="code">{"{{payload.email}}"}</span>.{" "}
          <Link href="/admin/automations/new" className="link">
            New automation
          </Link>
        </p>
        <Editable when={canEdit}>
          <div className="mt-4 flex flex-wrap items-start gap-3">
            <ResultButton action={rollSourceAddressAction.bind(null, source.id)} confirmLabel="Confirm: the old address stops working">
              Make a new address
            </ResultButton>
          </div>
        </Editable>
      </section>

      <section className="mb-12" aria-labelledby="src-sign">
        <h2 id="src-sign" className="section-title">
          Signature
        </h2>
        <p className="hint mb-3 max-w-3xl">
          {source.signed
            ? "Calls must carry an X-Signature header: the hex HMAC-SHA256 of the raw body, keyed with this source's signing secret. Calls without a valid signature are refused and logged."
            : "Calls need no signature: the long random address is the only key. Turn signing on if the sender can sign what it sends."}
        </p>
        <Editable when={canEdit}>
          <div className="flex flex-wrap items-start gap-3">
            <ResultButton action={setSourceSecretAction.bind(null, source.id, true)} confirmLabel={source.signed ? "Confirm: replace the secret" : undefined}>
              {source.signed ? "Make a new signing secret" : "Require a signature"}
            </ResultButton>
            {source.signed ? (
              <ResultButton action={setSourceSecretAction.bind(null, source.id, false)} confirmLabel="Confirm: stop requiring a signature">
                Stop requiring a signature
              </ResultButton>
            ) : null}
          </div>
        </Editable>
      </section>

      <section className="mb-12" aria-labelledby="src-log">
        <h2 id="src-log" className="section-title">
          Calls received
        </h2>
        <p className="hint mb-3">The latest {LOG_PAGE}, kept for 30 days. Long values are shortened here; automations get them whole.</p>
        {receipts.length === 0 ? (
          <p className="text-muted">Nothing has arrived yet.</p>
        ) : (
          <ul className="space-y-2" data-receipts>
            {receipts.map((receipt) => (
              <li key={receipt.id} className="rounded-lg border border-line px-4 py-3" data-receipt-status={receipt.status}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`chip ${receipt.status === "accepted" ? "bg-brand-soft text-ink" : "bg-danger-soft text-danger"}`}>{receipt.status === "accepted" ? "Accepted" : "Refused"}</span>
                  <span className="flex-1 text-body">{receipt.reason}</span>
                  <span className="text-[0.9rem] text-muted">{relativeTime(receipt.createdAt, now)}</span>
                </div>
                {Object.keys(receipt.payload).length > 0 ? <pre className="code mt-2">{JSON.stringify(receipt.payload, null, 2)}</pre> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit ? (
        <section className="border-t border-line pt-6" aria-labelledby="src-delete">
          <h2 id="src-delete" className="section-title mb-1">
            Delete
          </h2>
          <p className="hint mb-3">Removes the source and its log. Its address stops working, and automations triggered by it no longer run.</p>
          <ConfirmButton action={deleteSourceAction.bind(null, source.id)} label="Delete this incoming webhook" confirmLabel="Confirm delete" />
        </section>
      ) : null}
    </div>
  );
}
