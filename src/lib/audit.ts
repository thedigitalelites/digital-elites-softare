import "server-only";
import { db, type Tx } from "@/db/client";
import { auditLog } from "@/db/schema";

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
    | "compensation"
    | "role"
    | "email"
    | "file"
    | "backup";
  entityId: string;
  summary: string;
  meta?: Record<string, unknown>;
};

/** Records who did what. Pass the transaction when the change itself runs in one. */
export async function audit(input: AuditInput, tx?: Tx): Promise<void> {
  await (tx ?? db).insert(auditLog).values(input);
}

export { notify, type NotifyInput } from "./notify";
