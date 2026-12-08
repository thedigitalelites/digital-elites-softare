"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { apiTokens, roles } from "@/db/schema";
import { canAssignRole } from "@/lib/access";
import { cleanScopes, newToken, type TokenKind } from "@/lib/api/tokens";
import { audit } from "@/lib/audit";
import { requireCan, requireStaff, type SessionUser } from "@/lib/auth";
import { fail, firstIssue, zId, zName, type FormState } from "@/lib/forms";
import { can } from "@/lib/permissions";

const MAX_PERSONAL = 10;
const MAX_SERVICE = 50;
const EXPIRY_DAYS = { never: null, "30": 30, "90": 90, "365": 365 } as const;

const tokenSchema = z.object({
  name: zName("Token name", 80),
  expires: z.enum(["never", "30", "90", "365"]),
});

async function create(user: SessionUser, kind: TokenKind, formData: FormData, roleId: string | null): Promise<FormState> {
  const parsed = tokenSchema.safeParse({ name: formData.get("name") ?? "", expires: formData.get("expires") ?? "never" });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const scopes = cleanScopes(formData.getAll("scopes"));
  if (scopes.length === 0) return fail("Tick at least one thing the token may do.");
  const days = EXPIRY_DAYS[parsed.data.expires];
  const { token, hash, hint } = newToken(kind);
  const [row] = await db
    .insert(apiTokens)
    .values({
      name: parsed.data.name,
      kind,
      userId: kind === "personal" ? user.id : null,
      roleId,
      tokenHash: hash,
      hint,
      scopes,
      expiresAt: days === null ? null : new Date(Date.now() + days * 86_400_000),
      createdBy: user.id,
    })
    .returning({ id: apiTokens.id });
  await audit({
    actorId: user.id,
    action: "api_token.create",
    entityType: "api_token",
    entityId: row.id,
    summary: `created the ${kind} API token ${parsed.data.name}`,
    meta: { scopes, expires: parsed.data.expires },
  });
  refresh();
  return { ok: "Token created. Copy it now: it is not shown again.", secret: { label: "API token", value: token } };
}

/** A token that acts as the person who makes it, limited to the scopes they tick. */
export async function createPersonalTokenAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, user.id), eq(apiTokens.kind, "personal"), isNull(apiTokens.revokedAt)));
  if (n >= MAX_PERSONAL) return fail(`You have ${MAX_PERSONAL} tokens already. Revoke one you no longer use.`);
  return create(user, "personal", formData, null);
}

/** A token for a tool such as n8n or Zapier. It acts as a role, not as a person. */
export async function createServiceTokenAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const roleId = zId.safeParse(formData.get("roleId"));
  if (!roleId.success) return fail("Choose the role the token acts as.");
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId.data)).limit(1);
  // The same rule as giving a person a role: nobody hands out more than they may hand to a person.
  if (!role || role.kind === "client" || !canAssignRole(user, role)) return fail("Choose a team role you are allowed to give out.");
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apiTokens)
    .where(and(eq(apiTokens.kind, "service"), isNull(apiTokens.revokedAt)));
  if (n >= MAX_SERVICE) return fail(`There are ${MAX_SERVICE} service tokens already. Revoke one that is no longer used.`);
  return create(user, "service", formData, role.id);
}

/** Revokes a token at once. People revoke their own; admins revoke anyone's. */
export async function revokeTokenAction(id: string): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(id).success) return fail("That token could not be found.");
  const [token] = await db.select().from(apiTokens).where(eq(apiTokens.id, id)).limit(1);
  const own = token?.kind === "personal" && token.userId === user.id;
  if (!token || (!own && !can(user, "settings", "edit"))) return fail("That token could not be found.");
  if (token.revokedAt) return { ok: "Already revoked." };
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, id));
  await audit({ actorId: user.id, action: "api_token.revoke", entityType: "api_token", entityId: id, summary: `revoked the API token ${token.name}` });
  refresh();
  return { ok: "Revoked. Calls with it are refused from now on." };
}
