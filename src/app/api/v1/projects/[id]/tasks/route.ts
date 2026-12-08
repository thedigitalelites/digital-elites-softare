import { Created, api, invalid, notFound, page, pathId, readBody } from "@/lib/api/handler";
import { apiTasks, customFor } from "@/lib/api/queries";
import { taskOut } from "@/lib/api/serialize";
import { getProject } from "@/lib/data";
import { isIsoDate } from "@/lib/format";
import { createTask, statusByName } from "@/lib/ops/tasks";
import { isUuid } from "@/lib/urls";

const PRIORITIES = ["urgent", "high", "normal", "low"] as const;

export const GET = api({ area: "projects" }, async (ctx) => {
  const project = await getProject(ctx.user, pathId(ctx.params.id, "That project"));
  if (!project) throw notFound("That project");
  const done = ctx.url.searchParams.get("done");
  const assignee = ctx.url.searchParams.get("assignee_id");
  const rows = await apiTasks({ projectId: project.id }, { done: done === "true" ? true : done === "false" ? false : undefined, assigneeId: assignee && isUuid(assignee) ? assignee : undefined });
  const custom = await customFor(ctx.user, "task");
  return page(ctx, rows, (row) => taskOut(row, custom));
});

export const POST = api({ area: "projects", action: "create" }, async (ctx) => {
  const project = await getProject(ctx.user, pathId(ctx.params.id, "That project"));
  if (!project) throw notFound("That project");
  const body = await readBody(ctx.request);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 300) throw invalid("title is required, up to 300 characters.");
  const date = (key: string): string | null => {
    const value = body[key];
    if (value === undefined || value === null || value === "") return null;
    if (!isIsoDate(value)) throw invalid(`${key} must be a date as YYYY-MM-DD.`);
    return value;
  };
  const priority = body.priority === undefined ? "normal" : PRIORITIES.find((p) => p === body.priority);
  if (!priority) throw invalid("priority must be urgent, high, normal or low.");
  let statusId: string | null = null;
  if (typeof body.status === "string" && body.status.trim()) {
    const status = await statusByName(project.id, body.status);
    if (!status) throw invalid(`This project has no status called "${body.status}".`);
    statusId = status.id;
  }
  const assigneeIds = body.assignee_ids === undefined ? [] : body.assignee_ids;
  if (!Array.isArray(assigneeIds) || assigneeIds.length > 25 || !assigneeIds.every(isUuid)) throw invalid("assignee_ids must be a list of up to 25 user ids.");
  const result = await createTask(ctx.actor, {
    projectId: project.id,
    title,
    description: typeof body.description === "string" ? body.description.slice(0, 20_000) : "",
    statusId,
    priority,
    startDate: date("start_date"),
    dueDate: date("due_date"),
    assigneeIds,
  });
  if (!result.ok) throw invalid(result.error);
  const [task] = await apiTasks({ id: result.value.id });
  return new Created(taskOut(task, await customFor(ctx.user, "task")));
});
