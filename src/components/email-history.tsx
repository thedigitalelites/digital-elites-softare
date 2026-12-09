import { desc, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { emailMessages } from "@/db/schema";
import { relativeTime } from "@/lib/format";

const KIND: Record<string, string> = { invite: "Invitation", password_reset: "Password reset", notification: "Notification", digest: "Daily digest", test: "Test" };
const STATUS: Record<string, string> = {
  queued: "Waiting to send",
  sent: "Sent",
  delivered: "Delivered",
  failed: "Could not be sent",
  bounced: "Bounced",
  complained: "Marked as spam",
  suppressed: "Not sent: on the do-not-email list",
};

/**
 * The emails the suite sent to these people, newest first, shown on the record
 * they belong to. Subjects only: the text of an email is not kept after sending.
 * The caller decides who may see it.
 */
export async function EmailHistory({ userIds, title = "Email sent" }: { userIds: string[]; title?: string }) {
  if (userIds.length === 0) return null;
  const rows = await db
    .select({
      id: emailMessages.id,
      toAddress: emailMessages.toAddress,
      subject: emailMessages.subject,
      template: emailMessages.template,
      status: emailMessages.status,
      createdAt: emailMessages.createdAt,
      sentAt: emailMessages.sentAt,
    })
    .from(emailMessages)
    .where(inArray(emailMessages.userId, userIds))
    .orderBy(desc(emailMessages.createdAt))
    .limit(15);
  const now = new Date();
  return (
    <details className="mt-4" data-email-history>
      <summary className="cursor-pointer font-semibold text-ink">
        {title} ({rows.length === 15 ? "latest 15" : rows.length})
      </summary>
      {rows.length === 0 ? (
        <p className="mt-2 text-muted">Nothing has been emailed yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {rows.map((m) => (
            <li key={m.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
              <span className="font-semibold text-ink">{m.subject}</span>
              <span className="text-muted">
                {KIND[m.template] ?? m.template} to {m.toAddress}
              </span>
              <span className="ml-auto whitespace-nowrap text-muted">
                {STATUS[m.status] ?? m.status}, {relativeTime(m.sentAt ?? m.createdAt, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
