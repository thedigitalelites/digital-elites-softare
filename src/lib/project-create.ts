import "server-only";
import type { Tx } from "@/db/client";
import { lists, projects, statuses } from "@/db/schema";
import { audit } from "./audit";

export const DEFAULT_STATUSES = [
  { name: "To do", category: "todo", color: "#8A8780" },
  { name: "In progress", category: "in_progress", color: "#2F7DE1" },
  { name: "In review", category: "in_progress", color: "#D99A00" },
  { name: "Done", category: "done", color: "#189E73" },
] as const;

type NewProject = {
  name: string;
  key: string;
  clientId: string | null;
  dueDate: string | null;
  description?: string;
  budgetMinutes?: number | null;
  contractValue?: number | null;
};

/**
 * Inserts a project with its starting statuses and list, inside the caller's
 * transaction. Used by the project form and by the deal-won handover, so both
 * produce the same kind of project. A duplicate key raises a unique violation.
 */
export async function insertProject(tx: Tx, values: NewProject, userId: string): Promise<string> {
  const [project] = await tx
    .insert(projects)
    .values({ ...values, createdBy: userId })
    .returning({ id: projects.id });
  await tx.insert(statuses).values(DEFAULT_STATUSES.map((s, position) => ({ ...s, projectId: project.id, position })));
  await tx.insert(lists).values({ projectId: project.id, name: "General", position: 0 });
  await audit(
    {
      actorId: userId,
      action: "project.create",
      entityType: "project",
      entityId: project.id,
      summary: `created the project ${values.name}`,
    },
    tx,
  );
  return project.id;
}
