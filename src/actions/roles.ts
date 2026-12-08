"use server";

import { eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { roles, users } from "@/db/schema";
import { canEditRole } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { fail, firstIssue, formValues, zId, zName, type FormState } from "@/lib/forms";
import { ACTIONS, AREA, AREAS, describePermissionChanges, permissionsOf, sanitizePermissions, type Permissions } from "@/lib/permissions";

/**
 * Makes a custom role as a copy of another role. Built-in roles cannot be
 * changed, so copying one and adjusting the copy is how access is tailored.
 */
export async function copyRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ sourceId: zId, name: zName("Role name", 60) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [source] = await db.select().from(roles).where(eq(roles.id, parsed.data.sourceId)).limit(1);
  if (!source) return fail("That role no longer exists. Reload the page.");
  if (source.kind === "owner") return fail("The Owner role cannot be copied. Copy Admin and adjust it instead.");
  if (source.kind === "admin" && admin.role !== "owner") return fail("Only the owner can create admin roles.");
  const permissions = sanitizePermissions(permissionsOf(source), source.kind);
  let id: string;
  try {
    const [row] = await db
      .insert(roles)
      .values({ name: parsed.data.name, kind: source.kind, permissions, basedOn: source.key ?? source.basedOn, description: `Copied from ${source.name}.`, createdBy: admin.id })
      .returning({ id: roles.id });
    id = row.id;
  } catch (err) {
    if (isUniqueViolation(err)) return fail("A role with that name already exists.");
    throw err;
  }
  await audit({ actorId: admin.id, action: "role.create", entityType: "role", entityId: id, summary: `created the role ${parsed.data.name} as a copy of ${source.name}` });
  redirect(`/admin/roles/${id}`);
}

/** Reads the grid of checkboxes: "p:<area>:<action>" for an action, "m:<area>" for seeing money. */
function permissionsFromForm(formData: FormData): Permissions {
  const out: Permissions = {};
  for (const area of AREAS) {
    const actions = ACTIONS.filter((action) => AREA[area].actions.includes(action) && formData.get(`p:${area}:${action}`) === "on");
    if (actions.length > 0) out[area] = { actions, money: formData.get(`m:${area}`) === "on" };
  }
  return out;
}

/** Saves a custom role's name and permissions. Every change to what the role allows is written to the audit log. */
export async function saveRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ id: zId, name: zName("Role name", 60), description: z.string().trim().max(200, "Keep the description under 200 characters.") }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [role] = await db.select().from(roles).where(eq(roles.id, parsed.data.id)).limit(1);
  if (!role) return fail("That role no longer exists.");
  if (role.key !== null) return fail("Built-in roles cannot be changed. Copy the role and change the copy.");
  if (!canEditRole(admin, role)) return fail(role.id === admin.roleId ? "You cannot change the role you hold yourself." : "Only the owner can change admin roles.");

  const before = permissionsOf(role);
  const after = sanitizePermissions(permissionsFromForm(formData), role.kind);
  const changes = describePermissionChanges(before, after);
  try {
    await db.transaction(async (tx) => {
      await tx.update(roles).set({ name: parsed.data.name, description: parsed.data.description, permissions: after, updatedAt: new Date() }).where(eq(roles.id, role.id));
      if (changes.length > 0) {
        await audit(
          {
            actorId: admin.id,
            action: "role.permissions",
            entityType: "role",
            entityId: role.id,
            summary: `changed what the role ${parsed.data.name} allows: ${changes.join("; ")}`.slice(0, 900),
            meta: { before, after },
          },
          tx,
        );
      }
      if (parsed.data.name !== role.name) {
        await audit({ actorId: admin.id, action: "role.rename", entityType: "role", entityId: role.id, summary: `renamed the role ${role.name} to ${parsed.data.name}` }, tx);
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail("A role with that name already exists.");
    throw err;
  }
  refresh();
  return { ok: changes.length > 0 ? "Saved. The change applies from each person's next click." : "Saved." };
}

/** Deletes a custom role that nobody holds. */
export async function deleteRoleAction(roleId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(roleId).success) return fail("That role could not be found.");
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
  if (!role) return fail("That role no longer exists.");
  if (role.key !== null) return fail("Built-in roles cannot be deleted.");
  if (!canEditRole(admin, role)) return fail("You cannot delete that role.");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(eq(users.roleId, role.id));
  if (n > 0) return fail(`${n} ${n === 1 ? "person holds" : "people hold"} this role. Give them another role first.`);
  await db.transaction(async (tx) => {
    await tx.delete(roles).where(eq(roles.id, role.id));
    await audit({ actorId: admin.id, action: "role.delete", entityType: "role", entityId: role.id, summary: `deleted the role ${role.name}` }, tx);
  });
  redirect("/admin/roles");
}
