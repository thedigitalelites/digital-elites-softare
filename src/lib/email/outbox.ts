/**
 * Queuing and sending email. An email is a row in `email_messages`, written in
 * the same transaction as the change that causes it, so an invitation is never
 * created without its email or the other way round. The worker sends queued
 * rows and retries failures with a growing delay.
 */
import { and, asc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { emailMessages, emailSuppressions, workspace } from "@/db/schema";
import { connectionCredentials, markConnection } from "../integration-store";
import { configuredAppUrl, emailSetup, EmailSendError, type EmailSetup, type EmailStream } from "./provider";
import { formatSender, retryDelayMinutes } from "./policy";
import type { EmailBrand, RenderedEmail } from "./templates";

export type QueueInput = RenderedEmail & {
  to: string;
  toName?: string;
  template: string;
  stream?: EmailStream;
  /** The record the email is about, so it can be listed there. */
  entityType?: string;
  entityId?: string;
  userId?: string | null;
  createdBy?: string | null;
  /** Hold the email until this time, for example the end of someone's quiet hours. */
  notBefore?: Date;
};

export async function queueEmail(input: QueueInput, tx?: Tx): Promise<string> {
  const [row] = await (tx ?? db)
    .insert(emailMessages)
    .values({
      stream: input.stream ?? "transactional",
      template: input.template,
      toAddress: input.to.trim().toLowerCase(),
      toName: input.toName ?? "",
      subject: input.subject.slice(0, 300),
      html: input.html,
      text: input.text,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      userId: input.userId ?? null,
      createdBy: input.createdBy ?? null,
      nextAttemptAt: input.notBefore ?? new Date(),
    })
    .returning({ id: emailMessages.id });
  return row.id;
}

/** What the templates need to know about the workspace. `appUrl` falls back to the given origin. */
export async function emailBrand(origin?: string | null, tx?: Tx): Promise<EmailBrand> {
  const [ws] = await (tx ?? db).select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  const appUrl = configuredAppUrl() ?? origin ?? "http://localhost:3000";
  const logo = ws?.logoUrl ? (ws.logoUrl.startsWith("/") ? `${appUrl}${ws.logoUrl}` : ws.logoUrl) : null;
  return {
    name: ws?.emailFromName || ws?.name || process.env.NEXT_PUBLIC_APP_NAME || "The Digital Elites",
    color: ws?.brandColor ?? "#04EA86",
    logoUrl: logo && logo.startsWith("https://") ? logo : null,
    address: ws?.address ?? "",
    appUrl,
  };
}

export { formatSender, retryDelayMinutes } from "./policy";

/** The provider to send with: the key connected on the Integrations page if there is one, else the server's settings. */
export async function resolveEmailSetup(): Promise<EmailSetup> {
  return emailSetup(await connectionCredentials("resend"));
}

export type SendSettings = { fromName: string; transactional: string; marketing: string; replyTo: string };

export async function sendSettings(): Promise<SendSettings> {
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  return {
    fromName: ws?.emailFromName || ws?.name || "",
    transactional: ws?.emailFromAddress || process.env.EMAIL_FROM || "",
    marketing: ws?.emailMarketingAddress || "",
    replyTo: ws?.emailReplyTo || "",
  };
}

/**
 * Sends queued emails that are due. Safe to run from several workers at once:
 * each claims its rows with a row lock, and the provider is given our message
 * id so a repeated attempt cannot send twice.
 */
export async function deliverDueEmails(limit = 20): Promise<{ sent: number; failed: number; retried: number; suppressed: number; waiting: boolean }> {
  const result = { sent: 0, failed: 0, retried: 0, suppressed: 0, waiting: false };
  const setup = await resolveEmailSetup();
  const settings = await sendSettings();

  // Claim a batch: push the next attempt a few minutes out so another worker skips these rows.
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(emailMessages)
      .where(and(eq(emailMessages.status, "queued"), lte(emailMessages.nextAttemptAt, sql`now()`)))
      .orderBy(asc(emailMessages.nextAttemptAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (rows.length > 0) {
      await tx
        .update(emailMessages)
        .set({ nextAttemptAt: new Date(Date.now() + 5 * 60_000) })
        .where(inArray(emailMessages.id, rows.map((r) => r.id)));
    }
    return rows;
  });
  if (claimed.length === 0) return result;

  const suppressed = new Set(
    (await db.select({ address: emailSuppressions.address }).from(emailSuppressions).where(inArray(emailSuppressions.address, claimed.map((r) => r.toAddress)))).map((r) => r.address),
  );

  let providerWorked = false;
  let providerError = "";
  for (const row of claimed) {
    if (suppressed.has(row.toAddress)) {
      await db.update(emailMessages).set({ status: "suppressed", html: null, text: null, lastError: "This address is on the do-not-email list." }).where(eq(emailMessages.id, row.id));
      result.suppressed += 1;
      continue;
    }
    const from = row.stream === "marketing" ? settings.marketing : settings.transactional;
    const problem = !setup.ready ? setup.reason : !from ? "No sender address is set. Add one under Admin, Email." : !row.html || !row.text ? "The message body is no longer stored." : null;
    try {
      if (problem || !setup.ready) throw new EmailSendError(problem ?? "Email is not set up.", !row.html || !row.text);
      const sent = await setup.provider.send({
        id: row.id,
        stream: row.stream === "marketing" ? "marketing" : "transactional",
        from: formatSender(settings.fromName, from),
        to: row.toAddress,
        replyTo: settings.replyTo || undefined,
        subject: row.subject,
        html: row.html ?? "",
        text: row.text ?? "",
      });
      // The body is dropped once the email is on its way: what stays is the log.
      await db
        .update(emailMessages)
        .set({ status: "sent", providerId: sent.providerId, sentAt: new Date(), attempts: row.attempts + 1, lastError: null, html: null, text: null })
        .where(eq(emailMessages.id, row.id));
      result.sent += 1;
      providerWorked = true;
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      // A refusal of one message (a bad address) says nothing about the connection; an unreachable or refusing provider does.
      if (setup.ready && setup.provider.name === "resend" && !(err instanceof EmailSendError && err.permanent)) providerError = message;
      const attempts = row.attempts + 1;
      const wait = err instanceof EmailSendError && err.permanent ? null : retryDelayMinutes(attempts);
      if (wait === null) {
        await db.update(emailMessages).set({ status: "failed", attempts, lastError: message }).where(eq(emailMessages.id, row.id));
        result.failed += 1;
      } else {
        await db
          .update(emailMessages)
          .set({ attempts, lastError: message, nextAttemptAt: new Date(Date.now() + wait * 60_000) })
          .where(eq(emailMessages.id, row.id));
        result.retried += 1;
        if (!setup.ready || !from) result.waiting = true;
      }
    }
  }
  // Shown on the Integrations page as the connection's status, last use and error log.
  if (setup.ready && setup.provider.name === "resend") {
    if (providerError) await markConnection("resend", { ok: false, error: providerError });
    else if (providerWorked) await markConnection("resend", { ok: true });
  }
  return result;
}

/** Bodies of emails that never went out are removed after a week; they can hold single-use links. */
export async function purgeOldEmailBodies(): Promise<number> {
  const rows = await db
    .update(emailMessages)
    .set({ html: null, text: null })
    .where(and(lt(emailMessages.createdAt, new Date(Date.now() - 7 * 86_400_000)), sql`${emailMessages.html} is not null`))
    .returning({ id: emailMessages.id });
  return rows.length;
}

/** Adds an address to the do-not-email list. Returns false when it was already there. */
export async function suppressAddress(address: string, reason: "bounce" | "complaint" | "manual", detail = ""): Promise<boolean> {
  const rows = await db
    .insert(emailSuppressions)
    .values({ address: address.trim().toLowerCase(), reason, detail: detail.slice(0, 300) })
    .onConflictDoNothing()
    .returning({ address: emailSuppressions.address });
  return rows.length === 1;
}

/** Whether an email queued now can actually be sent: a provider is configured and a sender address is set. */
export async function emailReady(): Promise<{ ready: true } | { ready: false; reason: string }> {
  const setup = await resolveEmailSetup();
  if (!setup.ready) return { ready: false, reason: setup.reason };
  const settings = await sendSettings();
  if (!settings.transactional) return { ready: false, reason: "No sender address is set. Add one under Admin, Email." };
  return { ready: true };
}
