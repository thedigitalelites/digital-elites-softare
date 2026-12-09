/**
 * Sends what notifications asked for beyond the in-app inbox: an email straight
 * away, a browser push, or a place in the daily digest. Run by the worker.
 */
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { notifications, pushSubscriptions, users, workspace } from "@/db/schema";
import { emailBrand, queueEmail } from "@/lib/email/outbox";
import { appLink, digestEmail, notificationEmail } from "@/lib/email/templates";
import { digestDue, EVENTS, isEventKey } from "@/lib/notifications";
import { pushConfigured, sendPush } from "@/lib/push";

/** Emails for notifications set to "straight away" whose quiet hours, if any, have ended. */
export async function deliverInstantEmails(limit = 50): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: notifications.id, title: notifications.title, link: notifications.link, kind: notifications.kind, readAt: notifications.readAt, userId: users.id, name: users.name, email: users.email, isActive: users.isActive })
      .from(notifications)
      .innerJoin(users, eq(notifications.userId, users.id))
      .where(and(eq(notifications.emailMode, "instant"), isNull(notifications.emailDoneAt), lte(notifications.deliverAfter, sql`now()`)))
      .orderBy(asc(notifications.createdAt))
      .limit(limit)
      .for("update", { of: notifications, skipLocked: true });
    if (due.length === 0) return 0;
    const brand = await emailBrand(null, tx);
    let queued = 0;
    for (const n of due) {
      // Something already read in the app does not need an email as well.
      if (n.readAt === null && n.isActive) {
        const label = isEventKey(n.kind) ? EVENTS[n.kind].label : "Notification";
        await queueEmail(
          {
            ...notificationEmail(brand, { name: n.name, title: n.title, link: appLink(brand.appUrl, n.link), eventLabel: label }),
            to: n.email,
            toName: n.name,
            template: "notification",
            entityType: "notification",
            entityId: n.id,
            userId: n.userId,
          },
          tx,
        );
        queued += 1;
      }
    }
    await tx.update(notifications).set({ emailDoneAt: new Date() }).where(inArray(notifications.id, due.map((n) => n.id)));
    return queued;
  });
}

/** Browser pushes for notifications that asked for one. Subscriptions the browser has dropped are removed. */
export async function deliverPushes(limit = 50): Promise<number> {
  const due = await db
    .select({ id: notifications.id, userId: notifications.userId, title: notifications.title, link: notifications.link, readAt: notifications.readAt })
    .from(notifications)
    .where(and(eq(notifications.push, true), isNull(notifications.pushDoneAt), lte(notifications.deliverAfter, sql`now()`)))
    .orderBy(asc(notifications.createdAt))
    .limit(limit);
  if (due.length === 0) return 0;
  // Claim them first, so a second worker does not push the same thing.
  const claimed = await db
    .update(notifications)
    .set({ pushDoneAt: new Date() })
    .where(and(inArray(notifications.id, due.map((n) => n.id)), isNull(notifications.pushDoneAt)))
    .returning({ id: notifications.id });
  const mine = new Set(claimed.map((c) => c.id));
  if (!pushConfigured()) return 0;
  const todo = due.filter((n) => mine.has(n.id) && n.readAt === null);
  if (todo.length === 0) return 0;
  const [ws] = await db.select({ name: workspace.name }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  const targets = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, [...new Set(todo.map((n) => n.userId))]));
  let sent = 0;
  for (const n of todo) {
    for (const target of targets.filter((t) => t.userId === n.userId)) {
      try {
        const outcome = await sendPush(target, { title: ws?.name ?? "Notification", body: n.title, url: n.link, tag: n.id });
        if (outcome === "gone") await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, target.id));
        else {
          sent += 1;
          await db.update(pushSubscriptions).set({ lastUsedAt: new Date() }).where(eq(pushSubscriptions.id, target.id));
        }
      } catch (err) {
        console.error(`push to ${target.endpoint.slice(0, 60)} failed: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  return sent;
}

/** "8 December 2026" for "2026-12-08", for an email subject. */
const longDate = (iso: string): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** One email a day, at the time each person chose, with everything they asked to get in the digest and have not read yet. */
export async function sendDigests(now: Date = new Date()): Promise<number> {
  const waiting = await db
    .selectDistinct({ userId: notifications.userId })
    .from(notifications)
    .where(and(eq(notifications.emailMode, "digest"), isNull(notifications.emailDoneAt)));
  if (waiting.length === 0) return 0;
  const [ws] = await db.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  const people = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      timezone: users.timezone,
      digestTime: users.digestTime,
      lastDigestOn: users.lastDigestOn,
      quietHoursOn: users.quietHoursOn,
      quietStart: users.quietStart,
      quietEnd: users.quietEnd,
    })
    .from(users)
    .where(inArray(users.id, waiting.map((w) => w.userId)));
  let sent = 0;
  for (const person of people) {
    const { due, date } = digestDue(now, person.timezone ?? ws?.timezone ?? "UTC", person.digestTime, person.lastDigestOn, {
      on: person.quietHoursOn,
      start: person.quietStart,
      end: person.quietEnd,
    });
    if (!due) continue;
    await db.transaction(async (tx) => {
      // Lock the person's row so two workers cannot both send today's digest.
      const [fresh] = await tx.select({ lastDigestOn: users.lastDigestOn }).from(users).where(eq(users.id, person.id)).for("update").limit(1);
      if (!fresh || fresh.lastDigestOn === date) return;
      const items = await tx
        .select({ id: notifications.id, title: notifications.title, link: notifications.link, readAt: notifications.readAt })
        .from(notifications)
        .where(and(eq(notifications.userId, person.id), eq(notifications.emailMode, "digest"), isNull(notifications.emailDoneAt)))
        .orderBy(asc(notifications.createdAt));
      const unread = items.filter((i) => i.readAt === null);
      if (unread.length > 0 && person.isActive) {
        const brand = await emailBrand(null, tx);
        await queueEmail(
          {
            ...digestEmail(brand, {
              name: person.name,
              date: longDate(date),
              items: unread.map((i) => ({ title: i.title, link: appLink(brand.appUrl, i.link) })),
              inboxLink: appLink(brand.appUrl, "/inbox"),
            }),
            to: person.email,
            toName: person.name,
            template: "digest",
            entityType: "user",
            entityId: person.id,
            userId: person.id,
          },
          tx,
        );
        sent += 1;
      }
      if (items.length > 0) await tx.update(notifications).set({ emailDoneAt: new Date() }).where(inArray(notifications.id, items.map((i) => i.id)));
      await tx.update(users).set({ lastDigestOn: date }).where(eq(users.id, person.id));
    });
  }
  return sent;
}
