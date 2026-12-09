import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteRoleAction } from "@/actions/roles";
import { ConfirmButton } from "@/components/forms";
import { CopyRoleForm, PermissionGrid, RoleForm } from "@/components/role-forms";
import { PageHeader } from "@/components/ui";
import { can, canEditRole } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { requiresTwoFactor } from "@/lib/permissions";
import { getRole } from "@/lib/role-data";
import { isUuid } from "@/lib/urls";

export const metadata: Metadata = { title: "Role" };

export default async function RolePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("settings");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const role = await getRole(id);
  if (!role) notFound();
  const editable = canEditRole(user, role);
  const mayCopy = can(user, "settings", "edit") && role.kind !== "owner" && (role.kind !== "admin" || user.role === "owner");
  const twoFactor = requiresTwoFactor({ role: role.kind, permissions: role.permissions });

  return (
    <div className="max-w-6xl">
      <p className="mb-2">
        <Link href="/admin/roles" className="link">
          Roles
        </Link>
      </p>
      <PageHeader
        title={role.name}
        description={`${role.builtIn ? "A built-in role." : "A custom role."} ${role.people} ${role.people === 1 ? "person holds" : "people hold"} it. Two-factor sign-in is ${twoFactor ? "required" : "optional"} for this role.`}
      />

      {role.kind === "owner" ? (
        <p className="alert mb-6 bg-canvas text-body">The owner can do everything, including changing roles and seeing pay. This role cannot be changed or copied.</p>
      ) : editable ? (
        <section className="mb-10" aria-label="Permissions">
          <RoleForm role={{ id: role.id, name: role.name, description: role.description, kind: role.kind, permissions: role.permissions }} />
        </section>
      ) : (
        <section className="mb-10" aria-label="Permissions">
          <p className="alert mb-4 bg-canvas text-body">
            {role.builtIn
              ? "Built-in roles cannot be changed. Copy this role to make a version you can adjust."
              : role.id === user.roleId
                ? "This is the role you hold yourself, so someone else has to change it."
                : "Your role can view this but not change it."}
          </p>
          <PermissionGrid kind={role.kind} permissions={role.permissions} editable={false} />
        </section>
      )}

      {mayCopy ? (
        <section className="mb-10 max-w-3xl rounded-xl border border-line-strong p-4" aria-labelledby="role-copy">
          <h2 id="role-copy" className="section-title mb-1">
            Copy this role
          </h2>
          <p className="hint mb-3">The copy starts with the same permissions and can then be adjusted.</p>
          <CopyRoleForm sourceId={role.id} sourceName={role.name} />
        </section>
      ) : null}

      {editable ? (
        <section className="max-w-3xl rounded-xl border border-line-strong p-4" aria-labelledby="role-delete">
          <h2 id="role-delete" className="section-title mb-1">
            Delete this role
          </h2>
          <p className="hint mb-3">Only a role nobody holds can be deleted.</p>
          <ConfirmButton action={deleteRoleAction.bind(null, role.id)} label="Delete role" confirmLabel="Confirm delete" />
        </section>
      ) : null}
    </div>
  );
}
