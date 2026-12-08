"use client";

import { createUserAction, resetPasswordAction, setUserRoleAction, updateWorkspaceAction } from "@/actions/admin";
import { ActionForm, useServerAction } from "./forms";

type ClientOption = { id: string; name: string };

/** Adds a team member. `roles` lists what the signed-in admin is allowed to hand out. */
export function TeamMemberForm({ roles }: { roles: ("admin" | "member")[] }) {
  return (
    <ActionForm action={createUserAction} submitLabel="Add team member" className="space-y-4" resetOnSuccess>
      <div className="grid gap-4 sm:grid-cols-2">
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
          <select id="tm-role" name="role" className="select" defaultValue="member">
            {roles.includes("member") ? <option value="member">Member: works on projects and tracks time</option> : null}
            {roles.includes("admin") ? <option value="admin">Admin: also manages people and settings</option> : null}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tm-password">
            Temporary password
          </label>
          <input
            id="tm-password"
            name="password"
            type="text"
            required
            minLength={10}
            className="input"
            autoComplete="off"
            aria-describedby="tm-password-hint"
          />
        </div>
      </div>
      <p id="tm-password-hint" className="hint -mt-2">
        At least 10 characters. Pass it on privately; they choose their own password at first sign-in.
      </p>
    </ActionForm>
  );
}

/** Gives someone at a client a login to that client's portal. */
export function PortalUserForm({ client }: { client: ClientOption }) {
  return (
    <ActionForm action={createUserAction} submitLabel="Add portal user" className="space-y-4" resetOnSuccess>
      <input type="hidden" name="role" value="client" />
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
          <label className="label" htmlFor="pu-password">
            Temporary password
          </label>
          <input id="pu-password" name="password" type="text" required minLength={10} className="input" autoComplete="off" />
        </div>
      </div>
      <p className="hint -mt-2">
        They will see only the projects of {client.name} that are shared with the client portal.
      </p>
    </ActionForm>
  );
}

export function ResetPasswordForm({ userId, name }: { userId: string; name: string }) {
  return (
    <ActionForm
      action={resetPasswordAction}
      submitLabel="Set temporary password"
      submitClassName="btn btn-secondary btn-sm"
      className="space-y-2"
      resetOnSuccess
    >
      <input type="hidden" name="userId" value={userId} />
      <label className="block">
        <span className="label">New temporary password for {name}</span>
        <input name="password" type="text" required minLength={10} className="input h-8" autoComplete="off" />
      </label>
    </ActionForm>
  );
}

export function RoleSelect({ userId, role, name }: { userId: string; role: "admin" | "member"; name: string }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        aria-label={`Role of ${name}`}
        className="select h-8 w-auto"
        key={role}
        defaultValue={role}
        disabled={pending}
        onChange={(e) => run(() => setUserRoleAction(userId, e.target.value))}
      >
        <option value="member">Member</option>
        <option value="admin">Admin</option>
      </select>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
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
