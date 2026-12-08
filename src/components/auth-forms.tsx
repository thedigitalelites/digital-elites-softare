"use client";

import { useEffect, useRef, useState } from "react";
import { changePasswordAction, loginAction, logoutAction, setupAction } from "@/actions/auth";
import { ActionForm } from "./forms";

export function LoginForm() {
  return (
    <ActionForm action={loginAction} submitLabel="Sign in" pendingLabel="Signing in…" className="space-y-4">
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="username" required className="input" autoFocus />
      </div>
      <div>
        <label className="label" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="input"
        />
      </div>
    </ActionForm>
  );
}

export function SetupForm({ defaultCompany }: { defaultCompany: string }) {
  // The browser knows the person's time zone; the server does not.
  const timezoneRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!timezoneRef.current) return;
    try {
      timezoneRef.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      /* keep UTC */
    }
  }, []);

  return (
    <ActionForm
      action={setupAction}
      submitLabel="Create workspace"
      pendingLabel="Creating…"
      className="space-y-4"
    >
      <div>
        <label className="label" htmlFor="company">
          Company name
        </label>
        <input id="company" name="company" defaultValue={defaultCompany} required className="input" />
      </div>
      <div>
        <label className="label" htmlFor="name">
          Your name
        </label>
        <input id="name" name="name" autoComplete="name" required className="input" />
      </div>
      <div>
        <label className="label" htmlFor="email">
          Your email
        </label>
        <input id="email" name="email" type="email" autoComplete="username" required className="input" />
      </div>
      <div>
        <label className="label" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          className="input"
          aria-describedby="password-hint"
        />
        <p id="password-hint" className="hint mt-1">
          At least 10 characters. You become the workspace owner.
        </p>
      </div>
      <input ref={timezoneRef} type="hidden" name="timezone" defaultValue="UTC" />
    </ActionForm>
  );
}

export function PasswordForm() {
  return (
    <ActionForm
      action={changePasswordAction}
      submitLabel="Change password"
      pendingLabel="Changing…"
      className="space-y-4"
    >
      <div>
        <label className="label" htmlFor="current">
          Current password
        </label>
        <input
          id="current"
          name="current"
          type="password"
          autoComplete="current-password"
          required
          className="input"
        />
      </div>
      <div>
        <label className="label" htmlFor="next">
          New password
        </label>
        <input
          id="next"
          name="next"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          className="input"
          aria-describedby="next-hint"
        />
        <p id="next-hint" className="hint mt-1">
          At least 10 characters. Changing it signs you out on your other devices.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">
          New password again
        </label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required className="input" />
      </div>
    </ActionForm>
  );
}

/** Signs out, then does a full page load so nothing from this session stays in memory. */
export function LogoutButton({ className = "btn btn-ghost btn-sm" }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await logoutAction();
        } finally {
          // A full page load on purpose: it drops every piece of client state from this session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = "/login";
        }
      }}
    >
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
