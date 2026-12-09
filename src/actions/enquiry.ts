"use server";

import { createHash } from "node:crypto";
import { eq, gte, lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { db } from "@/db/client";
import { intakeHits, leads, workspace } from "@/db/schema";
import { can } from "@/lib/access";
import { audit, notify } from "@/lib/audit";
import { activeUserIdsWhere } from "@/lib/role-data";
import { fail, firstIssue, formValues, zEmail, zName, type FormState } from "@/lib/forms";
import { WEB_FORM_SOURCE } from "@/lib/sales";

const PER_SENDER_LIMIT = 3; // per ten minutes
const GLOBAL_LIMIT = 60; // per hour

const enquirySchema = z.object({
  name: zName("Your name"),
  email: zEmail,
  phone: z.string().trim().max(40, "Keep the phone number under 40 characters.").optional().transform((v) => v ?? ""),
  company: z.string().trim().max(120, "Keep the company name under 120 characters.").optional().transform((v) => v ?? ""),
  message: z.string().trim().min(1, "Tell us a little about what you need.").max(3000, "Keep the message under 3,000 characters."),
});

/**
 * The public enquiry form. This is the one action anyone on the internet can
 * call, so it does as little as possible: it answers only while an admin has
 * the form switched on, accepts five plain text fields, is rate limited, and
 * its only effect is a new lead and a notification to the sales team.
 */
export async function submitEnquiryAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const [ws] = await db.select({ enabled: workspace.leadFormEnabled }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws?.enabled) return fail("This form is not taking enquiries at the moment.");

  const thanks: FormState = { ok: "Thank you. We have your enquiry and will be in touch soon." };
  // A field people cannot see. Only scripts fill it in; they get the same reply and nothing is saved.
  if (String(formData.get("website") ?? "").trim() !== "") return thanks;

  const parsed = enquirySchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;

  const h = await headers();
  const address = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  const key = createHash("sha256").update(address).digest("hex").slice(0, 32);
  const now = Date.now();
  await db.delete(intakeHits).where(lt(intakeHits.createdAt, new Date(now - 86_400_000)));
  const [counts] = await db
    .select({
      sender: sql<number>`count(*) filter (where ${intakeHits.key} = ${key} and ${intakeHits.createdAt} >= ${new Date(now - 600_000)})::int`,
      everyone: sql<number>`count(*)::int`,
    })
    .from(intakeHits)
    .where(gte(intakeHits.createdAt, new Date(now - 3_600_000)));
  if ((counts?.sender ?? 0) >= PER_SENDER_LIMIT || (counts?.everyone ?? 0) >= GLOBAL_LIMIT) {
    return fail("We have had several enquiries in a short time. Please try again in a few minutes.");
  }

  await db.transaction(async (tx) => {
    await tx.insert(intakeHits).values({ key });
    const [lead] = await tx
      .insert(leads)
      .values({ name: input.name, email: input.email, phone: input.phone, companyName: input.company, message: input.message, source: WEB_FORM_SOURCE })
      .returning({ id: leads.id });
    await audit(
      { actorId: null, action: "lead.enquiry", entityType: "lead", entityId: lead.id, summary: `A website enquiry arrived from ${input.name}`, via: "Website enquiry form", data: { name: input.name, email: input.email, phone: input.phone, company: input.company, message: input.message } },
      tx,
    );
    const team = await activeUserIdsWhere((role) => can(role, "contacts"), tx);
    await notify(
      { userIds: team, actorId: null, event: "lead_assigned", module: "sales", title: `New website enquiry from ${input.name}`, link: `/sales/leads/${lead.id}` },
      tx,
    );
  });
  return thanks;
}
