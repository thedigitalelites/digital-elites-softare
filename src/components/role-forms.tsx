"use client";

import { useRef } from "react";
import { copyRoleAction, saveRoleAction } from "@/actions/roles";
import { ACTION_LABEL, ACTIONS, AREA, AREAS, type Area, type Permissions } from "@/lib/permissions";
import { ActionForm } from "./forms";

type Kind = "owner" | "admin" | "member" | "client";

/** The areas a role of this kind can be given at all. Client roles only choose whether invoices show in the portal. */
function areasFor(kind: Kind): Area[] {
  return kind === "client" ? ["invoices"] : [...AREAS];
}

/**
 * What a role allows, as a grid: one row per area, one column per action,
 * and a "See money" column where an area holds amounts. Read-only for
 * built-in roles; a form for custom ones.
 */
export function PermissionGrid({ kind, permissions, editable }: { kind: Kind; permissions: Permissions; editable: boolean }) {
  const table = useRef<HTMLTableElement>(null);

  // An action needs "view": ticking one ticks view, and unticking view clears the row.
  function onChange(area: Area, action: string, checked: boolean) {
    const row = table.current?.querySelector<HTMLTableRowElement>(`tr[data-area="${area}"]`);
    if (!row) return;
    const boxes = [...row.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    const view = boxes.find((b) => b.name === `p:${area}:view`);
    if (action === "view" && !checked) for (const box of boxes) if (!box.disabled) box.checked = false;
    if (action !== "view" && checked && view) view.checked = true;
  }

  return (
    <div className="overflow-x-auto">
      <table ref={table} className="table min-w-[52rem]">
        <thead>
          <tr>
            <th>Area</th>
            {ACTIONS.map((action) => (
              <th key={action} className="text-center">
                {ACTION_LABEL[action]}
              </th>
            ))}
            <th className="text-center">See money</th>
          </tr>
        </thead>
        <tbody>
          {areasFor(kind).map((area) => {
            const info = AREA[area];
            const grant = permissions[area];
            const settingsLocked = kind !== "admin" && kind !== "owner" && area === "settings";
            return (
              <tr key={area} data-area={area}>
                <td className="max-w-[22rem]">
                  <span className="font-semibold text-ink">{info.label}</span>
                  <span className="block text-[0.9rem] text-muted">{info.covers}</span>
                </td>
                {ACTIONS.map((action) => {
                  const applies = info.actions.includes(action) && !(kind === "client" && action !== "view");
                  const locked = settingsLocked && action !== "view";
                  return (
                    <td key={action} className="text-center">
                      {applies ? (
                        <input
                          type="checkbox"
                          className="checkbox"
                          name={`p:${area}:${action}`}
                          aria-label={`${ACTION_LABEL[action]} ${info.label}`}
                          defaultChecked={grant?.actions.includes(action) ?? false}
                          disabled={!editable || locked}
                          title={locked ? "Changing settings stays with admin roles" : undefined}
                          onChange={(e) => onChange(area, action, e.target.checked)}
                        />
                      ) : (
                        <span className="text-faint" aria-hidden>
                          –
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className="text-center">
                  {info.money === "optional" && kind !== "client" ? (
                    <input
                      type="checkbox"
                      className="checkbox"
                      name={`m:${area}`}
                      aria-label={`See money in ${info.label}`}
                      defaultChecked={grant?.money === true}
                      disabled={!editable}
                      onChange={(e) => onChange(area, "money", e.target.checked)}
                    />
                  ) : info.money === "always" ? (
                    <span className="text-[0.9rem] text-muted" title="Every record here is a money record, so viewing means seeing amounts">
                      With view
                    </span>
                  ) : (
                    <span className="text-faint" aria-hidden>
                      –
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RoleForm({ role }: { role: { id: string; name: string; description: string; kind: Kind; permissions: Permissions } }) {
  return (
    <ActionForm action={saveRoleAction} submitLabel="Save role" className="space-y-5">
      <input type="hidden" name="id" value={role.id} />
      <div className="grid max-w-3xl gap-4 sm:grid-cols-[16rem_1fr]">
        <div>
          <label className="label" htmlFor="role-name">
            Role name
          </label>
          <input id="role-name" name="name" required maxLength={60} className="input" defaultValue={role.name} />
        </div>
        <div>
          <label className="label" htmlFor="role-description">
            What it is for
          </label>
          <input id="role-description" name="description" maxLength={200} className="input" defaultValue={role.description} />
        </div>
      </div>
      <PermissionGrid kind={role.kind} permissions={role.permissions} editable />
    </ActionForm>
  );
}

export function CopyRoleForm({ sourceId, sourceName }: { sourceId: string; sourceName: string }) {
  return (
    <ActionForm action={copyRoleAction} submitLabel="Create the copy" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="sourceId" value={sourceId} />
      <div>
        <label className="label" htmlFor={`copy-${sourceId}`}>
          Name for the new role
        </label>
        <input id={`copy-${sourceId}`} name="name" required maxLength={60} className="input w-64" defaultValue={`${sourceName} (custom)`} />
      </div>
    </ActionForm>
  );
}
