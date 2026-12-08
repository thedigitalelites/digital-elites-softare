"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { emailMessages, emailSuppressions, jobRuns, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { checkRecords, domainReady, getDomain, isDomainName, recordsFor, registerDomain, verifyDomain } from "@/lib/email/domain";
import { emailBrand, emailReady, queueEmail, suppressAddress } from "@/lib/email/outbox";
import { testEmail } from "@/lib/email/templates";
import { fail, firstIssue, formValues, zEmail, zId, type FormState } from "@/lib/forms";
import { appOrigin } from "@/lib/origin";

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address, or leave it empty.");

const settingsSchema = z.object({
  emailFromName: z.string().trim().max(80, "Keep the sender name under 80 characters."),
  emailFromAddress: optionalEmail,
  emailMarketingAddress: optionalEmail,
  emailReplyTo: optionalEmail,
});

export async function saveEmailSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const parsed = settingsSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { emailFromAddress, emailMarketingAddress } = parsed.data;
  if (emailFromAddress && emailMarketingAddress && emailFromAddress === emailMarketingAddress) {
    return fail("Use a different address for marketing email. Keeping the two apart protects invitations and invoices if a campaign is marked as spam.");
  }
  await db.update(workspace).set(parsed.data).where(eq(workspace.id, 1));
  await audit({ actorId: user.id, action: "email.settings", entityType: "email", entityId: "settings", summary: "changed the email sender settings" });
  refresh();
  return { ok: "Saved." };
}

/** Registers the sending domain with the provider and stores the DNS records it needs. */
export async function setSendingDomainAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const domain = String(formData.get("domain") ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!isDomainName(domain)) return fail("Enter a domain name such as mail.thedigitalelites.com.");
  const apiKey = process.env.RESEND_API_KEY;
  let providerId = "";
  let providerRecords: Parameters<typeof recordsFor>[1] = [];
  let note = "";
  if (apiKey) {
    try {
      const registered = await registerDomain(apiKey, domain);
      providerId = registered.id;
      providerRecords = registered.records ?? [];
    } catch (err) {
      return fail(`${err instanceof Error ? err.message : "The provider refused the domain"}. If the domain is already registered there, remove it at the provider first.`);
    }
  } else {
    note = " The provider's key is not set on the server yet, so only the DMARC record is shown; the SPF and DKIM records appear once it is.";
  }
  await db
    .update(workspace)
    .set({ emailDomain: domain, emailDomainId: providerId, emailDomainRecords: recordsFor(domain, providerRecords), emailDomainCheckedAt: null })
    .where(eq(workspace.id, 1));
  await audit({ actorId: user.id, action: "email.domain", entityType: "email", entityId: "domain", summary: `set the sending domain to ${domain}` });
  refresh();
  return { ok: `Add the records below at your DNS provider, then press Check records.${note}` };
}

/** Looks the DNS records up and asks the provider to verify the domain again. */
export async function checkSendingDomainAction(): Promise<FormState> {
  await requireCan("settings", "edit");
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws?.emailDomain) return fail("Set the sending domain first.");
  let records = ws.emailDomainRecords;
  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey && ws.emailDomainId) {
    try {
      // The provider checks in the background; its own verdict follows a little after the records are right.
      await verifyDomain(apiKey, ws.emailDomainId);
      const fresh = await getDomain(apiKey, ws.emailDomainId);
      if (fresh.records?.length) records = recordsFor(ws.emailDomain, fresh.records);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "The provider could not be reached.");
    }
  }
  const checked = await checkRecords(records);
  await db.update(workspace).set({ emailDomainRecords: checked, emailDomainCheckedAt: new Date() }).where(eq(workspace.id, 1));
  refresh();
  const waiting = checked.filter((r) => r.status !== "ok" && r.purpose !== "Tracking").length;
  if (domainReady(checked)) return { ok: "Every record is in place. The domain is ready to send from." };
  return fail(waiting === 0 ? "The provider's SPF and DKIM records are not known yet, so the domain cannot be confirmed." : `${waiting} ${waiting === 1 ? "record is" : "records are"} not in place yet. DNS changes can take up to an hour to show.`);
}

/** Queues a test email to the signed-in person. */
export async function sendTestEmailAction(): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const ready = await emailReady();
  if (!ready.ready) return fail(ready.reason);
  const brand = await emailBrand(await appOrigin());
  await queueEmail({ ...testEmail(brand, { name: user.name, senderName: user.name }), to: user.email, toName: user.name, template: "test", entityType: "user", entityId: user.id, userId: user.id, createdBy: user.id });
  refresh();
  return { ok: `A test is queued for ${user.email}. It shows in the list below as soon as the worker sends it.` };
}

export async function addSuppressionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const parsed = z.object({ address: zEmail }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  if (!(await suppressAddress(parsed.data.address, "manual", `Added by ${user.name}`))) return fail("That address is already on the list.");
  await audit({ actorId: user.id, action: "email.suppress", entityType: "email", entityId: parsed.data.address, summary: `added ${parsed.data.address} to the do-not-email list` });
  refresh();
  return { ok: "Added. Nothing will be emailed to that address." };
}

export async function removeSuppressionAction(address: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const rows = await db.delete(emailSuppressions).where(eq(emailSuppressions.address, String(address))).returning({ address: emailSuppressions.address });
  if (rows.length === 0) return fail("That address is no longer on the list.");
  await audit({ actorId: user.id, action: "email.unsuppress", entityType: "email", entityId: String(address), summary: `took ${address} off the do-not-email list` });
  refresh();
  return { ok: "Removed." };
}

/** Puts a failed email back in the queue. Works while its body is still stored. */
export async function retryEmailAction(id: string): Promise<FormState> {
  await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That email could not be found.");
  const rows = await db
    .update(emailMessages)
    .set({ status: "queued", attempts: 0, nextAttemptAt: new Date(), lastError: null })
    .where(and(eq(emailMessages.id, id), eq(emailMessages.status, "failed"), isNotNull(emailMessages.html)))
    .returning({ id: emailMessages.id });
  if (rows.length === 0) return fail("That email can no longer be sent again. Send a new invitation or reset link instead.");
  refresh();
  return { ok: "Queued again." };
}

/** Asks the worker to take a backup at its next pass, a few seconds away. */
export async function requestBackupAction(): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  await db.insert(jobRuns).values({ job: "backup-request", period: new Date().toISOString(), detail: user.id });
  await audit({ actorId: user.id, action: "backup.request", entityType: "backup", entityId: "request", summary: "asked for a backup now" });
  refresh();
  return { ok: "Requested. The worker starts it within a few seconds; reload this page to see the result." };
}
