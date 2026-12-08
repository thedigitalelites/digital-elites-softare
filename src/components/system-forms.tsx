"use client";

import { saveEmailSettingsAction, setSendingDomainAction, addSuppressionAction } from "@/actions/email";
import { setUploadLimitAction } from "@/actions/files";
import { ActionForm } from "./forms";

export function EmailSettingsForm({ settings }: { settings: { fromName: string; fromAddress: string; marketingAddress: string; replyTo: string }; }) {
  return (
    <ActionForm action={saveEmailSettingsAction} submitLabel="Save sender settings" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="em-name">
            Sender name
          </label>
          <input id="em-name" name="emailFromName" maxLength={80} className="input" defaultValue={settings.fromName} placeholder="The Digital Elites" />
        </div>
        <div>
          <label className="label" htmlFor="em-reply">
            Replies go to
          </label>
          <input id="em-reply" name="emailReplyTo" type="email" className="input" defaultValue={settings.replyTo} placeholder="hello@thedigitalelites.com" />
        </div>
        <div>
          <label className="label" htmlFor="em-from">
            Address for invitations and notifications
          </label>
          <input id="em-from" name="emailFromAddress" type="email" className="input" defaultValue={settings.fromAddress} placeholder="notifications@mail.thedigitalelites.com" aria-describedby="em-from-hint" />
        </div>
        <div>
          <label className="label" htmlFor="em-marketing">
            Address for campaigns
          </label>
          <input id="em-marketing" name="emailMarketingAddress" type="email" className="input" defaultValue={settings.marketingAddress} placeholder="news@updates.thedigitalelites.com" />
        </div>
      </div>
      <p id="em-from-hint" className="hint -mt-1">
        Two addresses on purpose: invitations, notifications and documents go out on one stream, campaigns on another, so a campaign marked as spam cannot stop an
        invitation arriving. Campaigns start with the Marketing module; the address is kept ready.
      </p>
    </ActionForm>
  );
}

export function SendingDomainForm({ domain }: { domain: string }) {
  return (
    <ActionForm action={setSendingDomainAction} submitLabel={domain ? "Change the domain" : "Get the DNS records"} submitClassName="btn btn-secondary" className="flex flex-wrap items-end gap-3">
      <div>
        <label className="label" htmlFor="em-domain">
          Sending domain
        </label>
        <input id="em-domain" name="domain" className="input w-80" defaultValue={domain} placeholder="mail.thedigitalelites.com" />
      </div>
    </ActionForm>
  );
}

export function SuppressionForm() {
  return (
    <ActionForm action={addSuppressionAction} submitLabel="Add" submitClassName="btn btn-secondary" className="flex flex-wrap items-end gap-3" resetOnSuccess>
      <div>
        <label className="label" htmlFor="em-suppress">
          Stop emailing an address
        </label>
        <input id="em-suppress" name="address" type="email" required className="input w-80" />
      </div>
    </ActionForm>
  );
}

export function UploadLimitForm({ maxMb }: { maxMb: number }) {
  return (
    <ActionForm action={setUploadLimitAction} submitLabel="Save limit" submitClassName="btn btn-secondary" className="flex flex-wrap items-end gap-3">
      <div>
        <label className="label" htmlFor="up-limit">
          Largest file, in MB
        </label>
        <input id="up-limit" name="maxUploadMb" inputMode="numeric" required className="input tabular w-32" defaultValue={maxMb} />
      </div>
    </ActionForm>
  );
}
