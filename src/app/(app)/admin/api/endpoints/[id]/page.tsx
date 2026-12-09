import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteEndpointAction, resendDeliveryAction, rollEndpointSecretAction, sendTestEventAction } from "@/actions/webhooks";
import { EndpointForm, HookSwitch } from "@/components/api-forms";
import { ConfirmButton, ResultButton } from "@/components/forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { getEndpoint, LOG_PAGE } from "@/lib/api-data";
import { requireCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { isUuid } from "@/lib/urls";
import { MAX_DELIVERY_ATTEMPTS } from "@/lib/webhooks/signature";

export const metadata: Metadata = { title: "Webhook endpoint" };

const STATUS: Record<string, { label: string; className: string }> = {
  delivered: { label: "Delivered", className: "bg-brand-soft text-ink" },
  pending: { label: "Trying", className: "bg-warn-soft text-warn" },
  failed: { label: "Failed", className: "bg-danger-soft text-danger" },
};

export default async function EndpointPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getEndpoint(id);
  if (!found) notFound();
  const { endpoint, deliveries } = found;
  const now = new Date();

  return (
    <div className="max-w-5xl">
      <p className="mb-2">
        <Link href="/admin/api" className="link">
          Back to API and webhooks
        </Link>
      </p>
      <PageHeader title={endpoint.name} description="An address that events are sent to.">
        <Editable when={canEdit}>
          <HookSwitch kind="endpoint" id={endpoint.id} name={endpoint.name} enabled={endpoint.enabled} />
        </Editable>
      </PageHeader>
      {canEdit ? null : <ViewOnlyNote what="this endpoint" />}

      <Editable when={canEdit}>
        <section className="mb-12" aria-labelledby="ep-settings">
          <h2 id="ep-settings" className="section-title mb-3">
            Settings
          </h2>
          <EndpointForm endpoint={endpoint} />
        </section>

        <section className="mb-12" aria-labelledby="ep-secret">
          <h2 id="ep-secret" className="section-title">
            Signing secret and test
          </h2>
          <p className="hint mb-3 max-w-3xl">
            Every request carries a signature made with this endpoint&apos;s secret, so the receiver can tell it came from here and was not altered. The secret is shown once, when it is made. If it is lost or
            leaked, make a new one.
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <ResultButton action={sendTestEventAction.bind(null, endpoint.id)} className="btn btn-primary btn-sm">
              Send a test event
            </ResultButton>
            <ResultButton action={rollEndpointSecretAction.bind(null, endpoint.id)} confirmLabel="Confirm: replace the secret">
              Make a new secret
            </ResultButton>
          </div>
        </section>
      </Editable>

      <section className="mb-12" aria-labelledby="ep-log">
        <h2 id="ep-log" className="section-title">
          Deliveries
        </h2>
        <p className="hint mb-3">
          The latest {LOG_PAGE}, kept for 30 days. A delivery is tried up to {MAX_DELIVERY_ATTEMPTS} times.
        </p>
        {deliveries.length === 0 ? (
          <p className="text-muted">Nothing has been sent here yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[56rem]" data-deliveries>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Answer</th>
                  <th className="text-right">Tries</th>
                  <th>When</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((delivery) => {
                  const status = STATUS[delivery.status] ?? STATUS.pending;
                  return (
                    <tr key={delivery.id} data-delivery-status={delivery.status}>
                      <td>
                        <span className="code">{delivery.eventType}</span>
                      </td>
                      <td>
                        <span className={`chip ${status.className}`}>{status.label}</span>
                      </td>
                      <td className="max-w-[22rem]">
                        {delivery.responseStatus ? <span className="tabular font-semibold text-ink">{delivery.responseStatus}</span> : null}
                        {delivery.error ? <span className="block text-[0.9rem] text-danger">{delivery.error}</span> : null}
                        {delivery.status === "pending" && delivery.nextAttemptAt ? <span className="block text-[0.9rem] text-muted">Next try {relativeTime(delivery.nextAttemptAt, now) === "just now" ? "now" : `at ${delivery.nextAttemptAt.toISOString().slice(11, 16)} UTC`}</span> : null}
                      </td>
                      <td className="tabular text-right">{delivery.attempts}</td>
                      <td>{relativeTime(delivery.createdAt, now)}</td>
                      <td className="text-right">
                        {canEdit && delivery.status !== "pending" ? <ResultButton action={resendDeliveryAction.bind(null, delivery.id)}>Send again</ResultButton> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canEdit ? (
        <section className="border-t border-line pt-6" aria-labelledby="ep-delete">
          <h2 id="ep-delete" className="section-title mb-1">
            Delete
          </h2>
          <p className="hint mb-3">Removes the endpoint and its delivery log. An automation step that calls it will fail until the step is changed.</p>
          <ConfirmButton action={deleteEndpointAction.bind(null, endpoint.id)} label="Delete this endpoint" confirmLabel="Confirm delete" />
        </section>
      ) : null}
    </div>
  );
}
