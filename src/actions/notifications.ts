"use server";

import { and, eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { notificationPrefs, pushSubscriptions, users } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { fail, type FormState } from "@/lib/forms";
import { isValidTimeZone } from "@/lib/format";
import { EMAIL_MODES, LIVE_EVENTS, parseClock, type EmailMode } from "@/lib/notifications";
import { pushConfigured, sendPush } from "@/lib/push";

/** Saves how the person wants to hear about each kind of event, plus quiet hours, digest time and time zone. */
export async function saveNotificationSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const quietStart = parseClock(String(formData.get("quietStart") ?? ""));
  const quietEnd = parseClock(String(formData.get("quietEnd") ?? ""));
  const digestTime = parseClock(String(formData.get("digestTime") ?? ""));
  if (quietStart === null || quietEnd === null) return fail("Enter quiet hours as times, for example 22:00 and 08:00.");
  if (digestTime === null) return fail("Enter the digest time as a time, for example 09:00.");
  const timezone = String(formData.get("timezone") ?? "").trim();
  if (timezone && !isValidTimeZone(timezone)) return fail("Enter a time zone such as Asia/Karachi, or leave it empty to use the workspace's.");

  const rows = LIVE_EVENTS.map((event) => {
    const email = String(formData.get(`email:${event}`) ?? "off");
    return {
      userId: user.id,
      event,
      inApp: formData.get(`app:${event}`) === "on",
      email: (EMAIL_MODES.includes(email as EmailMode) ? email : "off") as EmailMode,
      push: formData.get(`push:${event}`) === "on",
    };
  });
  await db.transaction(async (tx) => {
    await tx
      .insert(notificationPrefs)
      .values(rows)
      .onConflictDoUpdate({
        target: [notificationPrefs.userId, notificationPrefs.event],
        set: { inApp: sql`excluded.in_app`, email: sql`excluded.email`, push: sql`excluded.push` },
      });
    await tx
      .update(users)
      .set({ quietHoursOn: formData.get("quietOn") === "on", quietStart, quietEnd, digestTime, timezone: timezone || null })
      .where(eq(users.id, user.id));
  });
  refresh();
  return { ok: "Saved." };
}

const subscriptionSchema = z.object({
  endpoint: z.url().max(2000).refine((v) => v.startsWith("https://"), "Push endpoints are always https."),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }),
});

/** Remembers this browser so pushes can be sent to it. A browser belongs to whoever enabled it last. */
export async function savePushSubscriptionAction(subscription: unknown, userAgent: string): Promise<FormState> {
  const user = await requireStaff();
  if (!pushConfigured()) return fail("Push notifications are not set up on the server.");
  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success) return fail("This browser did not give a usable push subscription.");
  const { endpoint, keys } = parsed.data;
  await db
    .insert(pushSubscriptions)
    .values({ userId: user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: String(userAgent).slice(0, 200) })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: user.id, p256dh: keys.p256dh, auth: keys.auth, userAgent: String(userAgent).slice(0, 200) } });
  refresh();
  return { ok: "This browser will now show notifications." };
}

export async function removePushSubscriptionAction(endpoint: string): Promise<FormState> {
  const user = await requireStaff();
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, String(endpoint))));
  refresh();
  return { ok: "Notifications are off for this browser." };
}

/** Sends a push to every browser the person has enabled, to check it arrives. */
export async function sendTestPushAction(): Promise<FormState> {
  const user = await requireStaff();
  if (!pushConfigured()) return fail("Push notifications are not set up on the server.");
  const targets = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id));
  if (targets.length === 0) return fail("No browser is enabled yet. Turn notifications on for this browser first.");
  let sent = 0;
  for (const target of targets) {
    try {
      const outcome = await sendPush(target, { title: "Notifications are working", body: "This is a test from your notification settings.", url: "/account/notifications", tag: "test" });
      if (outcome === "gone") await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, target.id));
      else sent += 1;
    } catch {
      /* counted as not sent */
    }
  }
  return sent > 0 ? { ok: `Test sent to ${sent} ${sent === 1 ? "browser" : "browsers"}.` } : fail("The test could not be delivered. Turn notifications off and on again for this browser.");
}
