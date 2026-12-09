"use client";

import { useEffect, useState } from "react";
import { removePushSubscriptionAction, saveNotificationSettingsAction, savePushSubscriptionAction, sendTestPushAction } from "@/actions/notifications";
import { EMAIL_MODE_LABEL, EMAIL_MODES, type EmailMode } from "@/lib/notifications";
import { ActionForm, ResultButton, useServerAction } from "./forms";

type EventRow = { key: string; label: string; hint: string; inApp: boolean; email: EmailMode; push: boolean };

export function NotificationSettingsForm({
  events,
  settings,
  workspaceTimezone,
  pushAvailable,
}: {
  events: EventRow[];
  settings: { quietOn: boolean; quietStart: string; quietEnd: string; digestTime: string; timezone: string };
  workspaceTimezone: string;
  pushAvailable: boolean;
}) {
  return (
    <ActionForm action={saveNotificationSettingsAction} submitLabel="Save notification settings" className="space-y-7">
      <div className="overflow-x-auto">
        <table className="table min-w-[40rem]">
          <thead>
            <tr>
              <th>When</th>
              <th className="text-center">In the app</th>
              <th>By email</th>
              <th className="text-center">Browser push</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.key}>
                <td>
                  <span className="font-semibold text-ink">{event.label}</span>
                  <span className="block text-[0.9rem] text-muted">{event.hint}</span>
                </td>
                <td className="text-center">
                  <input type="checkbox" className="checkbox" name={`app:${event.key}`} defaultChecked={event.inApp} aria-label={`${event.label}: in the app`} />
                </td>
                <td>
                  <select name={`email:${event.key}`} defaultValue={event.email} className="select h-8 w-auto" aria-label={`${event.label}: by email`}>
                    {EMAIL_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {EMAIL_MODE_LABEL[mode]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="text-center">
                  <input
                    type="checkbox"
                    className="checkbox"
                    name={`push:${event.key}`}
                    defaultChecked={event.push}
                    aria-label={`${event.label}: browser push`}
                    title={pushAvailable ? undefined : "Push is not set up on the server yet; your choice is kept for when it is"}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <fieldset className="grid gap-4 sm:grid-cols-4">
        <legend className="section-title mb-2">Timing</legend>
        <div>
          <label className="label" htmlFor="nf-digest">
            Daily digest at
          </label>
          <input id="nf-digest" name="digestTime" type="time" required className="input" defaultValue={settings.digestTime} />
        </div>
        <div>
          <label className="label" htmlFor="nf-quiet-start">
            Quiet hours from
          </label>
          <input id="nf-quiet-start" name="quietStart" type="time" required className="input" defaultValue={settings.quietStart} />
        </div>
        <div>
          <label className="label" htmlFor="nf-quiet-end">
            Until
          </label>
          <input id="nf-quiet-end" name="quietEnd" type="time" required className="input" defaultValue={settings.quietEnd} />
        </div>
        <div>
          <label className="label" htmlFor="nf-tz">
            Your time zone
          </label>
          <input id="nf-tz" name="timezone" className="input" defaultValue={settings.timezone} placeholder={workspaceTimezone} />
        </div>
        <label className="flex items-center gap-2 font-semibold text-ink sm:col-span-4">
          <input type="checkbox" name="quietOn" className="checkbox" defaultChecked={settings.quietOn} />
          Hold emails and pushes during quiet hours
        </label>
        <p className="hint sm:col-span-4">
          During quiet hours nothing is emailed or pushed; it arrives when they end. The inbox in the app always updates. Leave the time zone empty to use the
          workspace&apos;s, {workspaceTimezone}.
        </p>
      </fieldset>
    </ActionForm>
  );
}

function keyToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Turns browser push on or off for the browser the person is using right now. */
export function PushDevice({ publicKey, deviceCount }: { publicKey: string | null; deviceCount: number }) {
  const [state, setState] = useState<"checking" | "unsupported" | "off" | "on" | "blocked">("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { pending, result, run } = useServerAction();

  useEffect(() => {
    let cancelled = false;
    async function check() {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const registration = await navigator.serviceWorker.getRegistration("/sw.js");
      const subscription = await registration?.pushManager.getSubscription();
      if (cancelled) return;
      setEndpoint(subscription?.endpoint ?? null);
      setState(subscription ? "on" : "off");
    }
    check().catch(() => setState("unsupported"));
    return () => {
      cancelled = true;
    };
  }, []);

  async function turnOn() {
    if (!publicKey) return;
    setProblem(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState(permission === "denied" ? "blocked" : "off");
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
      setEndpoint(subscription.endpoint);
      run(() => savePushSubscriptionAction(subscription.toJSON(), navigator.userAgent), () => setState("on"));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "This browser could not be subscribed.");
    }
  }

  async function turnOff() {
    setProblem(null);
    const registration = await navigator.serviceWorker.getRegistration("/sw.js");
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe().catch(() => undefined);
    const gone = subscription?.endpoint ?? endpoint;
    if (gone) run(() => removePushSubscriptionAction(gone), () => setState("off"));
    else setState("off");
  }

  if (!publicKey) {
    return <p className="text-muted">Browser push is not set up on the server yet. An admin adds the push keys; until then use the app and email channels.</p>;
  }
  return (
    <div className="space-y-3" data-push-state={state}>
      <p className="text-body">
        {state === "checking"
          ? "Checking this browser…"
          : state === "unsupported"
            ? "This browser cannot show push notifications. On an iPhone or iPad, add the suite to the Home Screen first."
            : state === "blocked"
              ? "Notifications are blocked for this site in your browser settings. Allow them there, then reload this page."
              : state === "on"
                ? "This browser shows notifications."
                : "This browser does not show notifications yet."}{" "}
        {deviceCount > 0 ? `${deviceCount} ${deviceCount === 1 ? "browser is" : "browsers are"} enabled for your account.` : ""}
      </p>
      <div className="flex flex-wrap items-start gap-2">
        {state === "off" ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={turnOn}>
            Turn on for this browser
          </button>
        ) : null}
        {state === "on" ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={turnOff}>
            Turn off for this browser
          </button>
        ) : null}
        {deviceCount > 0 ? <ResultButton action={sendTestPushAction}>Send a test</ResultButton> : null}
      </div>
      {problem || result.error ? (
        <p role="alert" className="text-danger">
          {problem ?? result.error}
        </p>
      ) : null}
    </div>
  );
}
