/**
 * Raises notifications. One row per person is written in the same transaction
 * as the change that causes it; the row is the in-app notification and also
 * tells the worker whether an email or a push should follow, and when.
 * Used by server actions and by the worker, so it imports nothing from Next.js.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { notificationPrefs, notifications, users, workspace } from "@/db/schema";
import { deliverAfter, prefFor, type EventKey, type ModuleKey } from "./notifications";

export type NotifyInput = {
  userIds: Iterable<string>;
  /** Null when nobody signed in caused it, such as a public enquiry or a scheduled reminder. */
  actorId: string | null;
  event: EventKey;
  module: ModuleKey;
  title: string;
  link: string;
};

/** Notifies each listed person except the one who acted, on the channels each of them chose for this event. */
export async function notify(input: NotifyInput, tx?: Tx): Promise<void> {
  const recipients = [...new Set(input.userIds)].filter((id) => id !== input.actorId);
  if (recipients.length === 0) return;
  const runner = tx ?? db;
  // One after another: inside a transaction all three share a single connection.
  const people = await runner
    .select({ id: users.id, timezone: users.timezone, quietHoursOn: users.quietHoursOn, quietStart: users.quietStart, quietEnd: users.quietEnd })
    .from(users)
    .where(and(inArray(users.id, recipients), eq(users.isActive, true)));
  if (people.length === 0) return;
  const prefs = await runner
    .select()
    .from(notificationPrefs)
    .where(and(inArray(notificationPrefs.userId, recipients), eq(notificationPrefs.event, input.event)));
  const [ws] = await runner.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  const stored = new Map(prefs.map((p) => [p.userId, p]));
  const now = new Date();
  const rows = people.flatMap((person) => {
    const pref = prefFor(input.event, stored.get(person.id));
    if (!pref.inApp && pref.email === "off" && !pref.push) return [];
    return [
      {
        userId: person.id,
        actorId: input.actorId,
        kind: input.event,
        module: input.module,
        title: input.title.slice(0, 300),
        link: input.link,
        inApp: pref.inApp,
        emailMode: pref.email === "off" ? null : pref.email,
        push: pref.push,
        deliverAfter: deliverAfter(now, {
          on: person.quietHoursOn,
          start: person.quietStart,
          end: person.quietEnd,
          timezone: person.timezone ?? ws?.timezone ?? "UTC",
        }),
      },
    ];
  });
  if (rows.length > 0) await runner.insert(notifications).values(rows);
}
