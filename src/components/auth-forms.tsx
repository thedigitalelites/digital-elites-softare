"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import {
  acceptInviteAction,
  changePasswordAction,
  loginAction,
  logoutAction,
  requestPasswordResetAction,
  resetPasswordAction,
  setupAction,
  verifyTwoFactorAction,
} from "@/actions/auth";
import { confirmTwoFactorAction, disableTwoFactorAction, regenerateRecoveryCodesAction, startTwoFactorSetupAction } from "@/actions/two-factor";
import { emptyState, type FormState } from "@/lib/form-state";
import { ActionButton, ActionForm, FormMessage } from "./forms";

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

/** The second step of sign-in: the code from the authenticator app, or a recovery code. */
export function VerifyForm() {
  return (
    <ActionForm action={verifyTwoFactorAction} submitLabel="Verify and sign in" pendingLabel="Checking…" className="space-y-4">
      <div>
        <label className="label" htmlFor="code">
          Code
        </label>
        <input
          id="code"
          name="code"
          inputMode="text"
          autoComplete="one-time-code"
          required
          autoFocus
          maxLength={20}
          className="input tabular text-[1.2rem] tracking-[0.2em]"
          aria-describedby="code-hint"
        />
        <p id="code-hint" className="hint mt-1">
          The 6 digits your authenticator app shows for this account. No phone to hand? Enter one of your recovery codes instead.
        </p>
      </div>
    </ActionForm>
  );
}

export function ForgotForm() {
  return (
    <ActionForm action={requestPasswordResetAction} submitLabel="Email me a reset link" pendingLabel="Sending…" className="space-y-4">
      <div>
        {/* Its own id: the sign-in page this one is reached from stays in the document, hidden, with an "email" field of its own. */}
        <label className="label" htmlFor="forgot-email">
          Email
        </label>
        <input id="forgot-email" name="email" type="email" autoComplete="username" required autoFocus className="input" />
      </div>
    </ActionForm>
  );
}

/** Choosing a password from an invitation or a reset link. The token travels in the form, never in a cookie. */
export function NewPasswordForm({ token, purpose }: { token: string; purpose: "invite" | "reset" }) {
  return (
    <ActionForm
      action={purpose === "invite" ? acceptInviteAction : resetPasswordAction}
      submitLabel={purpose === "invite" ? "Create my account" : "Set new password"}
      pendingLabel="Saving…"
      className="space-y-4"
    >
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label" htmlFor="new-password">
          {purpose === "invite" ? "Choose a password" : "New password"}
        </label>
        <input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={10} autoFocus className="input" aria-describedby="new-password-hint" />
        <p id="new-password-hint" className="hint mt-1">
          At least 10 characters.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="new-password-confirm">
          The same password again
        </label>
        <input id="new-password-confirm" name="confirm" type="password" autoComplete="new-password" required className="input" />
      </div>
    </ActionForm>
  );
}

// Two-factor sign-in -------------------------------------------------------------

export function TwoFactorStartButton() {
  return (
    <ActionButton action={startTwoFactorSetupAction} className="btn btn-primary" pendingLabel="Preparing…">
      Set up two-factor sign-in
    </ActionButton>
  );
}

/** Recovery codes, shown once. They can be copied or downloaded, and are never shown again. */
export function RecoveryCodes({ codes, continueHref }: { codes: string[]; continueHref?: string }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");
  return (
    <div className="rounded-xl border border-line-strong p-4" data-recovery-codes>
      <h2 className="section-title">Save your recovery codes</h2>
      <p className="hint mb-3">
        Each code signs you in once if you do not have your phone. Keep them somewhere safe, such as a password manager. They are not shown again.
      </p>
      <ul className="tabular mb-4 grid grid-cols-2 gap-x-6 gap-y-1 font-semibold text-ink">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            navigator.clipboard
              ?.writeText(text)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
        >
          {copied ? "Copied" : "Copy the codes"}
        </button>
        <a className="btn btn-secondary btn-sm" download="recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>
          Download as a file
        </a>
        {continueHref ? (
          // A full page load, so the app picks up that two-factor sign-in is now on.
          <a className="btn btn-primary btn-sm" href={continueHref}>
            I have saved them, continue
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** A small form whose successful result is a set of recovery codes to show once. */
function CodesForm({
  action,
  children,
  submitLabel,
  submitClassName = "btn btn-primary",
  continueHref,
  before,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  children: ReactNode;
  submitLabel: string;
  submitClassName?: string;
  continueHref?: string;
  /** Shown above the form, and replaced together with it once the codes are shown. */
  before?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, emptyState);
  if (state.codes) {
    return (
      <>
        {state.ok ? <p className="alert alert-ok mb-4">{state.ok}</p> : null}
        <RecoveryCodes codes={state.codes} continueHref={continueHref} />
      </>
    );
  }
  return (
    <>
    {before}
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {children}
      <FormMessage state={state} />
      <div>
        <button type="submit" className={submitClassName} disabled={pending}>
          {pending ? "Checking…" : submitLabel}
        </button>
      </div>
    </form>
    </>
  );
}

function CodeField({ id, hint }: { id: string; hint: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        6-digit code
      </label>
      <input id={id} name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={8} className="input tabular w-40 text-[1.2rem] tracking-[0.2em]" aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="hint mt-1">
        {hint}
      </p>
    </div>
  );
}

/** Confirms the authenticator app is set up, switches two-factor sign-in on, and shows the recovery codes. */
export function TwoFactorConfirmForm({ continueHref, before }: { continueHref: string; before?: ReactNode }) {
  return (
    <CodesForm action={confirmTwoFactorAction} submitLabel="Switch on two-factor sign-in" continueHref={continueHref} before={before}>
      <CodeField id="tf-code" hint="Enter the code the app shows after you scan the square or type the key." />
    </CodesForm>
  );
}

export function RegenerateCodesForm() {
  return (
    <CodesForm action={regenerateRecoveryCodesAction} submitLabel="Replace my recovery codes" submitClassName="btn btn-secondary">
      <CodeField id="rc-code" hint="A current code from your authenticator app. The old recovery codes stop working." />
    </CodesForm>
  );
}

export function DisableTwoFactorForm({ required }: { required: boolean }) {
  return (
    <ActionForm action={disableTwoFactorAction} submitLabel={required ? "Remove this set-up" : "Switch off two-factor sign-in"} submitClassName="btn btn-danger" className="space-y-4">
      <div>
        <label className="label" htmlFor="tf-password">
          Your password
        </label>
        <input id="tf-password" name="password" type="password" autoComplete="current-password" required className="input max-w-xs" />
      </div>
      <CodeField id="tf-off-code" hint="A current code from your authenticator app." />
    </ActionForm>
  );
}
