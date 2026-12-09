import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { requiresTwoFactor, summarizePermissions } from "@/lib/permissions";
import { listRoles } from "@/lib/role-data";

export const metadata: Metadata = { title: "Roles" };

const KIND_LABEL = { owner: "Owner", admin: "Admin", member: "Team", client: "Client portal" } as const;

export default async function RolesPage() {
  await requireCan("settings");
  const roles = await listRoles();
  const builtIn = roles.filter((r) => r.builtIn);
  const custom = roles.filter((r) => !r.builtIn);

  const table = (rows: typeof roles) => (
    <div className="overflow-x-auto">
      <table className="table min-w-[52rem]">
        <thead>
          <tr>
            <th>Role</th>
            <th>For</th>
            <th>Opens</th>
            <th>Two-factor</th>
            <th className="text-right">People</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((role) => (
            <tr key={role.id}>
              <td className="max-w-[20rem]">
                <Link href={`/admin/roles/${role.id}`} className="font-bold text-ink hover:underline">
                  {role.name}
                </Link>
                {role.description ? <span className="block text-[0.9rem] text-muted">{role.description}</span> : null}
              </td>
              <td>{KIND_LABEL[role.kind]}</td>
              <td className="max-w-[18rem] text-body">{role.kind === "owner" ? "Everything" : role.kind === "client" ? (role.permissions.invoices ? "Shared projects, invoices" : "Shared projects") : summarizePermissions(role.permissions)}</td>
              <td>{requiresTwoFactor({ role: role.kind, permissions: role.permissions }) ? "Required" : <span className="text-muted">Optional</span>}</td>
              <td className="tabular text-right">{role.people}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Roles"
        description="A role is a set of permissions: what someone can view, create, edit, delete, approve and export in each part of the suite, and whether they see money there. Built-in roles cannot be changed; open one and copy it to make your own."
      >
        <Link href="/admin/team" className="btn btn-secondary">
          Team
        </Link>
      </PageHeader>

      <section className="mb-10" aria-labelledby="roles-custom">
        <h2 id="roles-custom" className="section-title mb-2">
          Your roles
        </h2>
        {custom.length === 0 ? <p className="text-muted">No custom roles yet. Open a built-in role below and copy it.</p> : table(custom)}
      </section>

      <section aria-labelledby="roles-built-in">
        <h2 id="roles-built-in" className="section-title mb-2">
          Built-in roles
        </h2>
        {table(builtIn)}
      </section>
    </div>
  );
}
