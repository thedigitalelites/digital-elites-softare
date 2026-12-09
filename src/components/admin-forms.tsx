"use client";

import { useState } from "react";
import { inviteUserAction, resendInviteAction, resetTwoFactorAction, sendPasswordResetAction, setUserRoleAction, updateWorkspaceAction } from "@/actions/admin";
import { ActionForm, ResultButton, useServerAction } from "./forms";

type ClientOption = { id: string; name: string };
export type RoleOption = { id: string; name: string; description: string };

/**
 * Invites a team member by email. `roles` lists the team roles the signed-in
 * person is allowed to hand out. The invitation link works for 72 hours.
 */
export function InviteForm({ roles, defaultRoleId }: { roles: RoleOption[]; defaultRoleId?: string }) {
  const [roleId, setRoleId] = useState(defaultRoleId ?? roles[0]?.id ?? "");
  const chosen = roles.find((r) => r.id === roleId);
  const startRole = defaultRoleId ?? roles[0]?.id ?? "";
  return (
    // The form clears itself after an invitation is sent; the chosen role goes back to the default with it.
    <div onReset={() => setRoleId(startRole)}>
    <ActionForm action={inviteUserAction} submitLabel="Send invitation" pendingLabel="Sending…" className="space-y-4" resetOnSuccess>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="tm-name">
            Name
          </label>
          <input id="tm-name" name="name" required maxLength={120} className="input" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="tm-email">
            Email
          </label>
          <input id="tm-email" name="email" type="email" required className="input" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="tm-role">
            Role
          </label>
          <select id="tm-role" name="roleId" className="select" value={roleId} onChange={(e) => setRoleId(e.target.value)} aria-describedby="tm-role-hint">
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p id="tm-role-hint" className="hint -mt-2">
        {chosen?.description ? `${chosen.name}: ${chosen.description} ` : ""}They get an email with a link to choose their own password. The link works once, for 72 hours.
      </p>
    </ActionForm>
    </div>
  );
}

/** Invites someone at a client to that client's portal. */
export function PortalUserForm({ client, roles }: { client: ClientOption; roles: RoleOption[] }) {
  return (
    <ActionForm action={inviteUserAction} submitLabel="Send invitation" pendingLabel="Sending…" className="space-y-4" resetOnSuccess>
      <input type="hidden" name="clientId" value={client.id} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="pu-name">
            Name
          </label>
          <input id="pu-name" name="name" required maxLength={120} className="input" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="pu-email">
            Email
          </label>
          <input id="pu-email" name="email" type="email" required className="input" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="pu-role">
            Portal role
          </label>
          <select id="pu-role" name="roleId" className="select" defaultValue={roles[0]?.id}>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="hint -mt-2">
        They will see only the projects of {client.name} that are shared with the client portal. A Client admin also sees the
        invoices issued to {client.name}. They get an email with a link to choose their password.
      </p>
    </ActionForm>
  );
}

/** Changes someone's role as soon as another one is chosen. */
export function RoleSelect({ userId, roleId, name, roles }: { userId: string; roleId: string; name: string; roles: RoleOption[] }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        aria-label={`Role of ${name}`}
        className="select h-8 w-auto max-w-[13rem]"
        key={roleId}
        defaultValue={roleId}
        disabled={pending}
        onChange={(e) => run(() => setUserRoleAction(userId, e.target.value))}
      >
        {roles.map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
      </select>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}

/** The account actions for one person: a new invitation while it is not accepted, a reset link after, and a two-factor reset. */
export function AccountActions({ userId, name, accepted, twoFactorOn }: { userId: string; name: string; accepted: boolean; twoFactorOn: boolean }) {
  return (
    <span className="flex flex-col items-start gap-2">
      {accepted ? (
        <ResultButton action={sendPasswordResetAction.bind(null, userId)} confirmLabel={`Confirm: sign ${name} out and email a link`}>
          Send password reset link
        </ResultButton>
      ) : (
        <ResultButton action={resendInviteAction.bind(null, userId)}>Send a new invitation</ResultButton>
      )}
      {twoFactorOn ? (
        <ResultButton action={resetTwoFactorAction.bind(null, userId)} confirmLabel="Confirm: remove their two-factor set-up">
          Reset two-factor
        </ResultButton>
      ) : null}
    </span>
  );
}

export function WorkspaceForm({
  workspace,
}: {
  workspace: {
    name: string;
    brandColor: string;
    logoUrl: string | null;
    currency: string;
    timezone: string;
    weekStartsOn: number;
  };
}) {
  return (
    <ActionForm action={updateWorkspaceAction} submitLabel="Save settings" className="space-y-5">
      <div>
        <label className="label" htmlFor="ws-name">
          Workspace name
        </label>
        <input id="ws-name" name="name" defaultValue={workspace.name} required maxLength={120} className="input" />
      </div>

      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <div>
          <label className="label" htmlFor="ws-color">
            Brand colour
          </label>
          <input
            id="ws-color"
            name="brandColor"
            defaultValue={workspace.brandColor}
            required
            pattern="#[0-9a-fA-F]{6}"
            className="input tabular uppercase"
            aria-describedby="ws-color-hint"
          />
        </div>
        <div>
          <label className="label" htmlFor="ws-logo">
            Logo address
          </label>
          <input
            id="ws-logo"
            name="logoUrl"
            defaultValue={workspace.logoUrl ?? ""}
            placeholder="https://… or /brand/logo.webp"
            maxLength={500}
            className="input"
          />
        </div>
      </div>
      <p id="ws-color-hint" className="hint -mt-3">
        Buttons, highlights and progress bars use the brand colour; text on it switches between black and white for
        contrast. Leave the logo empty to show the name as a wordmark.
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="ws-tz">
            Time zone
          </label>
          <input id="ws-tz" name="timezone" defaultValue={workspace.timezone} required className="input" />
        </div>
        <div>
          <label className="label" htmlFor="ws-currency">
            Currency
          </label>
          <input
            id="ws-currency"
            name="currency"
            defaultValue={workspace.currency}
            required
            maxLength={3}
            className="input uppercase"
          />
        </div>
        <div>
          <label className="label" htmlFor="ws-week">
            Week starts on
          </label>
          <select id="ws-week" name="weekStartsOn" defaultValue={String(workspace.weekStartsOn)} className="select">
            <option value="1">Monday</option>
            <option value="0">Sunday</option>
            <option value="6">Saturday</option>
          </select>
        </div>
      </div>
      <p className="hint -mt-3">
        The time zone decides what counts as today for due dates and timesheets, for example Asia/Karachi.
      </p>
    </ActionForm>
  );
}
