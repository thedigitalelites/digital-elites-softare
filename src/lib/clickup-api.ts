/**
 * Reading a workspace straight from ClickUp's API with a personal token.
 * The token is used for this one read and is not stored. Ends in the same
 * shape as a file export, so the dry run and the import do not care where
 * the data came from.
 */
import { MAX_IMPORT_TASKS, readApiTask, type CuExport, type CuTask, type ReportLine } from "./clickup";

type Json = Record<string, unknown>;

export class ClickUpProblem extends Error {}

const base = () => (process.env.CLICKUP_API_URL ?? "https://api.clickup.com/api/v2").replace(/\/+$/, "");
const COMMENT_LIMIT = 300;

async function get(path: string, token: string, attempt = 0): Promise<Json> {
  let response: Response;
  try {
    response = await fetch(`${base()}${path}`, { headers: { Authorization: token, Accept: "application/json" }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  } catch {
    throw new ClickUpProblem("ClickUp could not be reached. Check the connection and try again, or use a file export.");
  }
  if (response.status === 401) throw new ClickUpProblem("ClickUp did not accept that token. Make a personal token under ClickUp, Settings, Apps and paste it again.");
  if (response.status === 429 && attempt < 3) {
    // ClickUp allows a set number of calls a minute and says how long to wait.
    const wait = Math.min(20, Math.max(1, Number(response.headers.get("retry-after") ?? 5)));
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return get(path, token, attempt + 1);
  }
  if (response.status === 429) throw new ClickUpProblem("ClickUp is limiting how fast it can be read. Wait a minute and try again, or use a file export for a large workspace.");
  if (!response.ok) throw new ClickUpProblem(`ClickUp answered ${response.status} for ${path.split("?")[0]}.`);
  return (await response.json()) as Json;
}

const list = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));

/** Walks teams, spaces, folders and lists, and reads every task, closed ones and subtasks included. */
export async function fetchClickUp(token: string, timezone: string, opts: { comments: boolean }): Promise<CuExport> {
  const tasks: CuTask[] = [];
  const report: ReportLine[] = [];
  const teams = list((await get("/team", token)).teams);
  if (teams.length === 0) throw new ClickUpProblem("That token has no ClickUp workspace.");

  const readList = async (listRow: Json, space: string, folder: string | null) => {
    for (let page = 0; page < 500 && tasks.length < MAX_IMPORT_TASKS; page++) {
      const data = await get(`/list/${text(listRow.id)}/task?page=${page}&subtasks=true&include_closed=true`, token);
      const rows = list(data.tasks);
      for (const row of rows) {
        const task = readApiTask(row, timezone);
        if (!task) continue;
        task.space = space;
        task.folder = folder;
        task.list = text(listRow.name) || "General";
        tasks.push(task);
      }
      if (rows.length === 0 || data.last_page === true) break;
    }
  };

  for (const team of teams) {
    for (const space of list((await get(`/team/${text(team.id)}/space?archived=false`, token)).spaces)) {
      const spaceName = text(space.name) || "ClickUp";
      for (const folder of list((await get(`/space/${text(space.id)}/folder?archived=false`, token)).folders)) {
        for (const listRow of list(folder.lists)) await readList(listRow, spaceName, text(folder.name) || null);
      }
      for (const listRow of list((await get(`/space/${text(space.id)}/list?archived=false`, token)).lists)) await readList(listRow, spaceName, null);
    }
  }

  if (opts.comments) {
    // One call per task, so only the first few hundred: enough for a small workspace, and said plainly for a large one.
    for (const task of tasks.slice(0, COMMENT_LIMIT)) {
      const rows = list((await get(`/task/${task.id}/comment`, token)).comments);
      task.comments = rows
        .map((row) => {
          const user = (row.user ?? {}) as Json;
          const at = /^\d{11,14}$/.test(text(row.date)) ? new Date(Number(row.date)).toISOString().slice(0, 10) : null;
          return { text: text(row.comment_text).trim(), by: text(user.email) || text(user.username) || null, at };
        })
        .filter((c) => c.text)
        .reverse();
    }
    if (tasks.length > COMMENT_LIMIT) {
      report.push({ kind: "comment", item: `${tasks.length - COMMENT_LIMIT} tasks`, reason: `Comments are read for the first ${COMMENT_LIMIT} tasks only when importing through the API. Use the CSV export to bring every comment.` });
    }
  }
  return { tasks, report };
}
