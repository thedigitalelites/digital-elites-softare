"use client";

import { setAutomationEnabledAction } from "@/actions/automations";
import { useServerAction } from "./forms";

/** The on/off switch of an automation. Says the state in words as well as by position. */
export function EnabledSwitch({ id, name, enabled, allowed }: { id: string; name: string; enabled: boolean; allowed: boolean }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`${name}: switched ${enabled ? "on" : "off"}`}
        className="switch"
        disabled={pending || !allowed}
        onClick={() => run(() => setAutomationEnabledAction(id, !enabled))}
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
