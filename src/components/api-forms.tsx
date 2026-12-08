"use client";

import { useId } from "react";
import { createPersonalTokenAction, createServiceTokenAction } from "@/actions/api";
import { createEndpointAction, createSourceAction, setEndpointEnabledAction, setSourceEnabledAction, updateEndpointAction } from "@/actions/webhooks";
import { SCOPE_MODULES, SCOPE_MODULE_KEYS, WRITABLE } from "@/lib/api/tokens";
import { EVENT_TYPES, EVENT_TYPE_KEYS, MODULE_LABEL, type ModuleName } from "@/lib/automation/catalog";
import { ActionForm, useServerAction } from "./forms";

/** The form for a new API token. Service tokens also choose the role they act as. */
export function TokenForm({ kind, roles }: { kind: "personal" | "service"; roles?: { id: string; name: string }[] }) {
  const id = useId();
  return (
    <ActionForm action={kind === "personal" ? createPersonalTokenAction : createServiceTokenAction} submitLabel="Create token" pendingLabel="Creating…" className="space-y-4" resetOnSuccess>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className={kind === "service" ? "" : "sm:col-span-2"}>
          <label className="label" htmlFor={`${id}-name`}>
            What it is for
          </label>
          <input id={`${id}-name`} name="name" className="input" maxLength={80} placeholder={kind === "service" ? "n8n" : "My reporting script"} />
        </div>
        {kind === "service" ? (
          <div>
            <label className="label" htmlFor={`${id}-role`}>
              Acts as the role
            </label>
            <select id={`${id}-role`} name="roleId" className="select" defaultValue="">
              <option value="" disabled>
                Choose a role…
              </option>
              {(roles ?? []).map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <label className="label" htmlFor={`${id}-expires`}>
            Stops working
          </label>
          <select id={`${id}-expires`} name="expires" className="select" defaultValue="90">
            <option value="30">After 30 days</option>
            <option value="90">After 90 days</option>
            <option value="365">After a year</option>
            <option value="never">Never</option>
          </select>
        </div>
      </div>
      <fieldset>
        <legend className="label">What it may do</legend>
        <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {SCOPE_MODULE_KEYS.map((module_) => (
            <li key={module_} className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="w-56 text-body">{SCOPE_MODULES[module_].label}</span>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" name="scopes" value={`${module_}:read`} className="checkbox" /> Read
              </label>
              {WRITABLE.includes(module_) ? (
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" name="scopes" value={`${module_}:write`} className="checkbox" /> Write
                </label>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="hint mt-2">
          {kind === "personal"
            ? "A token can never do more than your own role allows: these ticks only narrow it. Amounts are returned only where your role sees them."
            : "A token can never do more than its role allows: these ticks only narrow it. Amounts are returned only where the role sees them."}
        </p>
      </fieldset>
    </ActionForm>
  );
}

function EventChecks({ selected }: { selected: string[] }) {
  const modules = ["projects", "sales", "finance", "general"] as ModuleName[];
  return (
    <fieldset>
      <legend className="label">Send these events</legend>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {modules.map((module_) => {
          const types = EVENT_TYPE_KEYS.filter((type) => EVENT_TYPES[type].module === module_);
          return types.length === 0 ? null : (
            <div key={module_}>
              <p className="mb-1 font-semibold text-ink">{MODULE_LABEL[module_]}</p>
              <ul className="space-y-1">
                {types.map((type) => (
                  <li key={type}>
                    <label className="inline-flex items-start gap-1.5">
                      <input type="checkbox" name="events" value={type} defaultChecked={selected.includes(type)} className="checkbox mt-0.5" />
                      <span>
                        {EVENT_TYPES[type].label} <span className="code">{type}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="hint mt-2">Tick none to send only what an automation&apos;s &quot;Call a webhook&quot; step sends.</p>
    </fieldset>
  );
}

/** Adds an endpoint, or (with `endpoint`) edits one. */
export function EndpointForm({ endpoint }: { endpoint?: { id: string; name: string; url: string; events: string[]; includeMoney: boolean } }) {
  const id = useId();
  return (
    <ActionForm
      action={endpoint ? updateEndpointAction.bind(null, endpoint.id) : createEndpointAction}
      submitLabel={endpoint ? "Save changes" : "Add endpoint"}
      className="space-y-4"
      resetOnSuccess={!endpoint}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${id}-name`}>
            Name
          </label>
          <input id={`${id}-name`} name="name" className="input" maxLength={80} defaultValue={endpoint?.name ?? ""} placeholder="n8n" />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${id}-url`}>
            Address to send to
          </label>
          <input id={`${id}-url`} name="url" type="url" className="input" maxLength={500} defaultValue={endpoint?.url ?? ""} placeholder="https://your-n8n.example.com/webhook/…" />
        </div>
      </div>
      <EventChecks selected={endpoint?.events ?? []} />
      <label className="flex items-start gap-2">
        <input type="checkbox" name="includeMoney" defaultChecked={endpoint?.includeMoney ?? false} className="checkbox mt-0.5" />
        <span>
          <span className="font-semibold text-ink">Include amounts</span>
          <span className="block text-muted">Off: deal values, invoice totals, payment amounts and fees are left out of everything sent here.</span>
        </span>
      </label>
    </ActionForm>
  );
}

export function SourceForm() {
  const id = useId();
  return (
    <ActionForm action={createSourceAction} submitLabel="Add incoming webhook" className="space-y-3" resetOnSuccess>
      <div className="max-w-sm">
        <label className="label" htmlFor={`${id}-name`}>
          Where the data comes from
        </label>
        <input id={`${id}-name`} name="name" className="input" maxLength={80} placeholder="Website contact form" />
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="signed" className="checkbox mt-0.5" />
        <span>
          <span className="font-semibold text-ink">Require a signature</span>
          <span className="block text-muted">For senders that can sign what they send. Without it, the long random address is the only key.</span>
        </span>
      </label>
    </ActionForm>
  );
}

/** On/off switch for an endpoint or an incoming webhook. */
export function HookSwitch({ kind, id, name, enabled }: { kind: "endpoint" | "source"; id: string; name: string; enabled: boolean }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`${name}: switched ${enabled ? "on" : "off"}`}
        className="switch"
        disabled={pending}
        onClick={() => run(() => (kind === "endpoint" ? setEndpointEnabledAction(id, !enabled) : setSourceEnabledAction(id, !enabled)))}
      />
      <span className={enabled ? "font-semibold text-ink" : "text-muted"}>{enabled ? "On" : "Off"}</span>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}
