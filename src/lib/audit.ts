import "server-only";
import { db, type Tx } from "@/db/client";
import { auditLog, notifications } from "@/db/schema";

type AuditInput = {
  actorId: string | null;
  action: string;
  entityType:
    | "task"
    | "project"
    | "client"
    | "user"
    | "workspace"
    | "time_entry"
    | "session"
    | "deal"
    | "lead"
    | "contact"
    | "pipeline_stage"
    | "custom_field"
    | "invoice"
    | "quote"
    | "payment"
    | "expense"
    | "employee"
    | "leave"
    | "attendance"
    | "checklist"
    | "compensation";
  entityId: string;
  summary: string;
  meta?: Record<string, unknown>;
};

/** Records who did what. Pass the transaction when the change itself runs in one. */
export async function audit(input: AuditInput, tx?: Tx): Promise<void> {
  await (tx ?? db).insert(auditLog).values(input);
}

type NotifyInput = {
  userIds: Iterable<string>;
  /** Null when nobody signed in caused it, such as a public enquiry. */
  actorId: string | null;
  kind: "assigned" | "comment" | "status" | "lead" | "deal" | "expense" | "leave";
  title: string;
  link: string;
};

/** Sends an in-app notification to each listed person except the one who acted. */
export async function notify(input: NotifyInput, tx?: Tx): Promise<void> {
  const recipients = [...new Set(input.userIds)].filter((id) => id !== input.actorId);
  if (recipients.length === 0) return;
  await (tx ?? db).insert(notifications).values(
    recipients.map((userId) => ({
      userId,
      actorId: input.actorId,
      kind: input.kind,
      title: input.title.slice(0, 300),
      link: input.link,
    })),
  );
}
