"use client";

import { useId } from "react";
import { connectIntegrationAction } from "@/actions/integrations";
import { ActionForm } from "./forms";

/** Connects a service by pasting its API key. The key goes to the server once and is never sent back. */
export function KeyConnectForm({ provider, name, replace = false }: { provider: string; name: string; replace?: boolean }) {
  const id = useId();
  return (
    <ActionForm action={connectIntegrationAction.bind(null, provider)} submitLabel={replace ? "Replace the key" : "Connect"} pendingLabel="Checking the key…" className="space-y-3" resetOnSuccess submitClassName={replace ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"}>
      <div className="max-w-md">
        <label className="label" htmlFor={id}>
          {replace ? "New API key" : "API key"} for {name}
        </label>
        <input id={id} name="apiKey" type="password" autoComplete="off" spellCheck={false} className="input tabular" maxLength={300} />
      </div>
    </ActionForm>
  );
}
