import type { Metadata } from "next";
import Link from "next/link";
import { setUserActiveAction } from "@/actions/admin";
import { AccountActions, InviteForm, RoleSelect } from "@/components/admin-forms";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { CostRateForm } from "@/components/finance-forms";
import { Avatar, PageHeader, ViewOnlyNote } from "@/components/ui";
import { can, canAssignRole, canManageUser } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { listUsers } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { requiresTwoFactor } from "@/lib/permissions";
import { listRoles } from "@/lib/role-data";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const admin = await requireCan("settings");
  const [users, roles, { today }] = await Promise.all([listUsers(), listRoles(), getToday()]);
  const team = users.filter((u) => u.role !== "client");
  const clientUsers = users.filter((u) => u.role === "client");
  const canEdit = can(admin, "settings", "edit");
  // Hourly cost is pay information: the column exists only for roles that include pay.
  const seesCost = can(admin, "pay");
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const teamRoles = roles.filter((r) => r.kind !== "client" && canAssignRole(admin, r)).map((r) => ({ id: r.id, name: r.name, description: r.description }));
  const defaultRole = roles.find((r) => r.key === "delivery_member");

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Team"
        description="Who can sign in, the role that decides what each person can do, and when they last signed in. Change what a role allows on the Roles page."
      >
        <Link href="/admin/roles" className="btn btn-secondary">
          Roles
        </Link>
      </PageHeader>
      {canEdit ? null : <ViewOnlyNote what="the team" />}

      <div className="mb-8 overflow-x-auto">
        <table className="table min-w-[64rem]">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Two-factor</th>
              {seesCost ? <th>Hourly cost</th> : null}
              <th>Last signed in</th>
              {canEdit ? <th>Account</th> : null}
            </tr>
          </thead>
          <tbody>
            {team.map((u) => {
              const manageable = canManageUser(admin, u);
              const role = roleById.get(u.roleId);
              const needsTwoFactor = role ? requiresTwoFactor({ role: role.kind, permissions: role.permissions }) : false;
              return (
                <tr key={u.id}>
                  <td>
                    <span className="flex items-center gap-2.5">
                      <Avatar id={u.id} name={u.name} />
                      <span className="font-semibold text-ink">{u.name}</span>
                      {u.id === admin.id ? <span className="text-muted">(you)</span> : null}
                    </span>
                  </td>
                  <td>{u.email}</td>
                  <td>
                    {manageable && u.isActive && (u.role !== "admin" || admin.role === "owner") ? (
                      <RoleSelect userId={u.id} roleId={u.roleId} name={u.name} roles={teamRoles} />
                    ) : (
                      u.roleName
                    )}
                  </td>
                  <td>
                    {u.twoFactorOn ? (
                      "On"
                    ) : needsTwoFactor ? (
                      <span className="font-semibold text-warn">Required, not set up</span>
                    ) : (
                      <span className="text-faint">Off</span>
                    )}
                  </td>
                  {seesCost ? (
                    <td>
                      <CostRateForm userId={u.id} name={u.name} rate={u.costRate} />
                    </td>
                  ) : null}
                  <td className="text-body">
                    {!u.isActive ? (
                      <span className="font-semibold text-danger">Deactivated</span>
                    ) : !u.passwordSetAt ? (
                      <span className="chip bg-warn-soft text-warn">Invited, not accepted</span>
                    ) : u.lastLoginAt ? (
                      formatDate(u.lastLoginAt.toISOString().slice(0, 10), today)
                    ) : (
                      <span className="text-faint">Never</span>
                    )}
                  </td>
                  {canEdit ? (
                    <td>
                      {manageable ? (
                        <span className="flex flex-col items-start gap-2">
                          {u.isActive ? <AccountActions userId={u.id} name={u.name} accepted={u.passwordSetAt !== null} twoFactorOn={u.twoFactorOn} /> : null}
                          {u.isActive ? (
                            <ConfirmButton
                              action={setUserActiveAction.bind(null, u.id, false)}
                              label="Deactivate"
                              confirmLabel="Confirm deactivate"
                              className="btn btn-ghost btn-sm text-danger"
                            />
                          ) : (
                            <ActionButton action={setUserActiveAction.bind(null, u.id, true)}>Reactivate</ActionButton>
                          )}
                        </span>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canEdit ? (
        <section className="mb-10 max-w-3xl rounded-xl border border-line-strong p-4" aria-labelledby="add-member">
          <h2 id="add-member" className="section-title mb-3">
            Invite a team member
          </h2>
          <InviteForm roles={teamRoles} defaultRoleId={defaultRole?.id} />
        </section>
      ) : null}

      <section aria-labelledby="client-users">
        <h2 id="client-users" className="section-title">
          Client portal users
        </h2>
        <p className="hint mb-3">Invited and managed from each client&apos;s page.</p>
        {clientUsers.length === 0 ? (
          <p className="text-muted">No client users yet.</p>
        ) : (
          <ul className="max-w-3xl divide-y divide-line border-y border-line">
            {clientUsers.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="font-semibold text-ink">{u.name}</span>
                <span>{u.email}</span>
                <span className="text-muted">{u.roleName}</span>
                {u.clientId ? (
                  <Link href={`/clients/${u.clientId}`} className="link">
                    {u.clientName}
                  </Link>
                ) : null}
                {u.isActive ? !u.passwordSetAt ? <span className="chip bg-warn-soft text-warn">Invited, not accepted</span> : null : <span className="font-semibold text-danger">Deactivated</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
