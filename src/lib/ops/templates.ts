/**
 * Turning a task list template into tasks. Shared by the project settings
 * screen, project creation and the automation step. Imports nothing from Next.js.
 */
import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { lists, type TemplateData } from "@/db/schema";
import { render, type Bundle, type RenderOptions } from "../automation/merge";
import { addDays } from "../format";
import { createTask, type OpActor, type OpResult } from "./tasks";

/**
 * Creates one task per template row, in order. Due dates are counted from
 * `from`. Rows naming a list go into the project's list of that name when it
 * has one. Amounts are never merged into task text.
 */
export async function createTasksFromItems(
  actor: OpActor,
  projectId: string,
  items: NonNullable<TemplateData["items"]>,
  bundle: Bundle,
  options: RenderOptions & { from: string },
): Promise<OpResult<string[]>> {
  const projectLists = await db.select({ id: lists.id, name: lists.name }).from(lists).where(eq(lists.projectId, projectId)).orderBy(asc(lists.position));
  const listByName = new Map(projectLists.map((l) => [l.name.toLowerCase(), l.id]));
  const safe: RenderOptions = { ...options, seesMoney: () => false };
  const refs: string[] = [];
  for (const item of items) {
    const result = await createTask(actor, {
      projectId,
      title: render(item.title, bundle, safe).trim().slice(0, 300) || item.title.slice(0, 300),
      description: render(item.description ?? "", bundle, safe).slice(0, 5000),
      dueDate: item.dueInDays === null || item.dueInDays === undefined ? null : addDays(options.from, item.dueInDays),
      listId: item.list ? (listByName.get(item.list.toLowerCase()) ?? null) : null,
    });
    if (!result.ok) return result;
    refs.push(result.value.ref);
  }
  return { ok: true, value: refs };
}
