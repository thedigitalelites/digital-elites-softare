import { eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { NotificationSettingsForm, PushDevice } from "@/components/notification-forms";
import { db } from "@/db/client";
import { notificationPrefs, pushSubscriptions, users } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { clockText, EVENTS, LIVE_EVENTS, prefFor } from "@/lib/notifications";
import { pushPublicKey } from "@/lib/push";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Notification settings" };

export default async function NotificationSettingsPage() {
  const user = await requireStaff();
  const [stored, [me], [devices], ws] = await Promise.all([
    db.select().from(notificationPrefs).where(eq(notificationPrefs.userId, user.id)),
    db
      .select({ quietHoursOn: users.quietHoursOn, quietStart: users.quietStart, quietEnd: users.quietEnd, digestTime: users.digestTime, timezone: users.timezone })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1),
    db.select({ n: sql<number>`count(*)::int` }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, user.id)),
    getWorkspace(),
  ]);
  const byEvent = new Map(stored.map((p) => [p.event, p]));
  const publicKey = pushPublicKey();

  return (
    <AuthShell
      wide
      title="Notifications"
      intro="Choose, for each kind of event, whether it reaches you in the app, by email, and as a push on this device."
      footer={
        <Link href="/account" className="link">
          Back to your account
        </Link>
      }
    >
      <NotificationSettingsForm
        events={LIVE_EVENTS.map((key) => ({ key, label: EVENTS[key].label, hint: EVENTS[key].hint, ...prefFor(key, byEvent.get(key)) }))}
        settings={{
          quietOn: me?.quietHoursOn ?? true,
          quietStart: clockText(me?.quietStart ?? 1320),
          quietEnd: clockText(me?.quietEnd ?? 480),
          digestTime: clockText(me?.digestTime ?? 540),
          timezone: me?.timezone ?? "",
        }}
        workspaceTimezone={ws?.timezone ?? "UTC"}
        pushAvailable={publicKey !== null}
      />
      <section className="mt-10" aria-labelledby="push-device">
        <h2 id="push-device" className="section-title mb-2">
          Push on this browser
        </h2>
        <PushDevice publicKey={publicKey} deviceCount={devices?.n ?? 0} />
      </section>
    </AuthShell>
  );
}
