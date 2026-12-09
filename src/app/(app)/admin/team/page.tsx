import type { Metadata } from "next";
import Link from "next/link";
import { setUserActiveAction } from "@/actions/admin";
import { ResetPasswordForm, RoleSelect, TeamMemberForm } from "@/components/admin-forms";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { CostRateForm, FinanceAccessSwitch } from "@/components/finance-forms";
import { PeopleAccessSwitch } from "@/components/people-forms";
import { SalesAccessSwitch } from "@/components/sales-forms";
import { Avatar, PageHeader } from "@/components/ui";
import { assignableRoles, canManageUser } from "@/lib/access";
import { requireAdmin } from "@/lib/auth";
import { listUsers } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Team" };

const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member", client: "Client" } as const;

export default async function TeamPage() {
  const admin = await requireAdmin();
  const [users, { today }] = await Promise.all([listUsers(), getToday()]);
  const team = users.filter((u) => u.role !== "client");
  const clientUsers = users.filter((u) => u.role === "client");
  const roles = assignableRoles(admin).filter((r): r is "admin" | "member" => r !== "client");

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Team"
        description="Who can sign in, what they can do, and when they last did. Sales and Finance hold deal values, invoices and profit, and People access opens everyone's records, leave and pay, so members get each only when you switch it on. Hourly cost is what an hour of someone's time costs the business; it is used for project profit and shown only here."
      />

      <div className="mb-8 overflow-x-auto">
        <table className="table min-w-[78rem]">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Sales access</th>
              <th>Finance access</th>
              <th>People access</th>
              <th>Hourly cost</th>
              <th>Last signed in</th>
              <th>Account</th>
            </tr>
          </thead>
          <tbody>
            {team.map((u) => {
              const manageable = canManageUser(admin, u);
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
                    {manageable && admin.role === "owner" && u.role !== "owner" && u.isActive ? (
                      <RoleSelect userId={u.id} role={u.role as "admin" | "member"} name={u.name} />
                    ) : (
                      ROLE_LABEL[u.role]
                    )}
                  </td>
                  <td>
                    {u.role === "member" ? (
                      manageable && u.isActive ? (
                        <SalesAccessSwitch userId={u.id} name={u.name} allowed={u.salesAccess} />
                      ) : u.salesAccess ? (
                        "Yes"
                      ) : (
                        <span className="text-faint">No</span>
                      )
                    ) : (
                      <span className="text-muted">Always</span>
                    )}
                  </td>
                  <td>
                    {u.role === "member" ? (
                      manageable && u.isActive ? (
                        <FinanceAccessSwitch userId={u.id} name={u.name} allowed={u.financeAccess} />
                      ) : u.financeAccess ? (
                        "Yes"
                      ) : (
                        <span className="text-faint">No</span>
                      )
                    ) : (
                      <span className="text-muted">Always</span>
                    )}
                  </td>
                  <td>
                    {u.role === "member" ? (
                      manageable && u.isActive ? (
                        <PeopleAccessSwitch userId={u.id} name={u.name} allowed={u.peopleAccess} />
                      ) : u.peopleAccess ? (
                        "Yes"
                      ) : (
                        <span className="text-faint">No</span>
                      )
                    ) : (
                      <span className="text-muted">Always</span>
                    )}
                  </td>
                  <td>
                    <CostRateForm userId={u.id} name={u.name} rate={u.costRate} />
                  </td>
                  <td className="text-body">
                    {u.lastLoginAt ? formatDate(u.lastLoginAt.toISOString().slice(0, 10), today) : <span className="text-faint">Never</span>}
                    {u.mustChangePassword ? <span className="chip ml-2">Temporary password</span> : null}
                  </td>
                  <td>
                    {!u.isActive ? <span className="mr-2 font-semibold text-danger">Deactivated</span> : null}
                    {manageable ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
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
                        {u.isActive ? (
                          <details className="relative">
                            <summary className="btn btn-ghost btn-sm cursor-pointer list-none">Reset password</summary>
                            <div className="absolute right-0 z-10 mt-1 w-72 rounded-lg border border-line-strong bg-surface p-3 shadow-[0_8px_24px_rgba(17,17,17,0.12)]">
                              <ResetPasswordForm userId={u.id} name={u.name} />
                            </div>
                          </details>
                        ) : null}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="mb-10 max-w-2xl rounded-xl border border-line-strong p-4" aria-labelledby="add-member">
        <h2 id="add-member" className="section-title mb-3">
          Add a team member
        </h2>
        <TeamMemberForm roles={roles} />
      </section>

      <section aria-labelledby="client-users">
        <h2 id="client-users" className="section-title">
          Client portal users
        </h2>
        <p className="hint mb-3">Added and managed from each client&apos;s page.</p>
        {clientUsers.length === 0 ? (
          <p className="text-muted">No client users yet.</p>
        ) : (
          <ul className="max-w-3xl divide-y divide-line border-y border-line">
            {clientUsers.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="font-semibold text-ink">{u.name}</span>
                <span>{u.email}</span>
                {u.clientId ? (
                  <Link href={`/clients/${u.clientId}`} className="link">
                    {u.clientName}
                  </Link>
                ) : null}
                {u.isActive ? null : <span className="font-semibold text-danger">Deactivated</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
