/**
 * Writes the audit entry for a change and, when the change is one automations
 * and webhooks can react to, an event row beside it in the same transaction.
 * Used by server actions, the API and the worker, so it imports nothing from
 * Next.js. Server code imports it through ./audit.
 */
import { db, type Tx } from "@/db/client";
import { auditLog, events, type EventPayload } from "@/db/schema";
import { eventsForAudit } from "./automation/catalog";

/** Set when an automation made the change, so the events it causes can be traced and loops stopped. */
export type Origin = { runId: string; depth: number };

export type AuditInput = {
  /** Null when nobody signed in did it: a public form, an automation, a service token. */
  actorId: string | null;
  action: string;
  entityType:
    | "task"
    | "project"
    | "client"
    | "user"
    | "workspace"
    | "time_entry"
    | "timesheet"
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
    | "backup"
    | "automation"
    | "api_token"
    | "webhook"
    | "integration"
    | "template";
  entityId: string;
  summary: string;
  meta?: Record<string, unknown>;
  /** Field name to [before, after]. Lets "field changed" and "status changed" triggers see what moved. */
  changes?: Record<string, [unknown, unknown]>;
  /** Extra data for the event, such as the fields of a submitted form. Not written to the audit log. */
  data?: Record<string, unknown>;
  origin?: Origin;
  /** What made the change when no person did, e.g. the name of an automation or API token. Shown in the audit log. */
  via?: string;
};

export async function writeAudit(input: AuditInput, tx?: Tx): Promise<void> {
  const runner = tx ?? db;
  const { changes, data, origin, via, ...entry } = input;
  await runner.insert(auditLog).values(via ? { ...entry, meta: { ...entry.meta, via } } : entry);
  const types = eventsForAudit(input.action, input.entityId);
  if (types.length === 0) return;
  const payload: EventPayload = { summary: input.summary };
  if (changes && Object.keys(changes).length > 0) payload.changes = changes;
  if (data) payload.data = data;
  await runner.insert(events).values(
    types.map((type) => ({
      type,
      entityType: input.entityType,
      entityId: input.entityId,
      actorId: input.actorId,
      payload,
      causedByRunId: origin?.runId ?? null,
      depth: origin ? origin.depth + 1 : 0,
    })),
  );
}

/** An event that has no audit entry of its own, such as an incoming webhook. */
export async function emitEvent(
  input: { type: string; entityType: string; entityId: string; actorId?: string | null; payload?: EventPayload; origin?: Origin },
  tx?: Tx,
): Promise<string> {
  const [row] = await (tx ?? db)
    .insert(events)
    .values({
      type: input.type,
      entityType: input.entityType,
      entityId: input.entityId,
      actorId: input.actorId ?? null,
      payload: input.payload ?? {},
      causedByRunId: input.origin?.runId ?? null,
      depth: input.origin ? input.origin.depth + 1 : 0,
    })
    .returning({ id: events.id });
  return row.id;
}
