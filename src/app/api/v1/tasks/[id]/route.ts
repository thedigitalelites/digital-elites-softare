import { api, invalid, notFound, pathId, readBody } from "@/lib/api/handler";
import { apiTasks, customFor } from "@/lib/api/queries";
import { taskOut } from "@/lib/api/serialize";
import { isIsoDate } from "@/lib/format";
import { setTaskAssignees, statusByName, updateTask, type TaskChange } from "@/lib/ops/tasks";
import { isUuid } from "@/lib/urls";

const PRIORITIES = ["urgent", "high", "normal", "low"] as const;

export const GET = api({ area: "projects" }, async (ctx) => {
  const [task] = await apiTasks({ id: pathId(ctx.params.id, "That task") });
  if (!task) throw notFound("That task");
  return { data: taskOut(task, await customFor(ctx.user, "task")) };
});

/** Changes only the fields that are sent. */
export const PATCH = api({ area: "projects", action: "edit" }, async (ctx) => {
  const id = pathId(ctx.params.id, "That task");
  const [current] = await apiTasks({ id });
  if (!current) throw notFound("That task");
  const body = await readBody(ctx.request);
  const change: TaskChange = {};
  if (body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.length > 300) throw invalid("title must be text, up to 300 characters.");
    change.title = body.title.trim();
  }
  if (body.description !== undefined) {
    if (typeof body.description !== "string" || body.description.length > 20_000) throw invalid("description must be text, up to 20,000 characters.");
    change.description = body.description;
  }
  if (body.priority !== undefined) {
    const priority = PRIORITIES.find((p) => p === body.priority);
    if (!priority) throw invalid("priority must be urgent, high, normal or low.");
    change.priority = priority;
  }
  for (const [key, field] of [
    ["start_date", "startDate"],
    ["due_date", "dueDate"],
  ] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && !isIsoDate(value)) throw invalid(`${key} must be a date as YYYY-MM-DD, or null to clear it.`);
    change[field] = value;
  }
  if (body.status !== undefined) {
    const status = typeof body.status === "string" ? await statusByName(current.projectId, body.status) : null;
    if (!status) throw invalid(`This project has no status called "${String(body.status)}".`);
    change.statusId = status.id;
  }
  if (Object.keys(change).length > 0) {
    const result = await updateTask(ctx.actor, id, change);
    if (!result.ok) throw invalid(result.error);
  }
  if (body.assignee_ids !== undefined) {
    const ids = body.assignee_ids;
    if (!Array.isArray(ids) || ids.length > 25 || !ids.every(isUuid)) throw invalid("assignee_ids must be a list of up to 25 user ids.");
    const result = await setTaskAssignees(ctx.actor, id, ids);
    if (!result.ok) throw invalid(result.error);
  }
  const [task] = await apiTasks({ id });
  return { data: taskOut(task, await customFor(ctx.user, "task")) };
});
