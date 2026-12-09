// Milestone 7, "Projects complete + ClickUp import". Covers every "done when"
// line of the specification, in this order:
//
//   1. A project created from the "Monthly SEO" template has dated tasks.
//   2. A recurring task re-creates itself.
//   3. A task can't reach Approved without the QA checklist.
//   4. The Workload and Gantt views work.
//   5. A real ClickUp export imports with a report.
//
// plus the task features around them: mentions, checklists, dependencies,
// watchers, tags, archive, private projects and the client's own title.
//
// The ClickUp export is e2e/fixtures/clickup-export.csv: a file in the column
// layout ClickUp documents for its workspace export, filled with invented
// data. ClickUp's API is played by a small server on this machine.
//
// Run after: e2e/reset.sh seed
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import * as L from "./lib.mjs";
const { chromium, BASE, SHOTS, DATABASE_URL, APP_SECRET } = L;
const { check, seen, section, notFound, until, login, finish, fail, watch, raw } = L;

const ROOT = path.join(import.meta.dirname, "..");
const FIXTURE = path.join(import.meta.dirname, "fixtures", "clickup-export.csv");
const CLICKUP_PORT = Number(process.env.E2E_CLICKUP_PORT || 4312);
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const go = async (page, url) => {
  await page.goto(BASE + url);
  await page.waitForLoadState("networkidle");
};
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
const panel = (page) => page.locator("aside[role=dialog]");
const outcome = (page) => panel(page).locator("p[aria-live=polite]").first();
/** Changes the status in the open task panel and returns the message shown under the fields. */
async function setStatus(page, name) {
  await panel(page).getByLabel("Status", { exact: true }).selectOption({ label: name });
  await page.waitForLoadState("networkidle");
  await until(async () => /\S/.test((await outcome(page).innerText()).replace("Saving…", "")), { timeout: 8000 });
  return (await outcome(page).innerText()).trim();
}

// ---- a stand-in for ClickUp's API ----------------------------------------------------
const apiCalls = [];
const clickup = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  apiCalls.push({ path: url.pathname + url.search, auth: req.headers.authorization });
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== "pk_walkthrough_token") return send(401, { err: "Token invalid", ECODE: "OAUTH_025" });
  const task = (id, name, extra = {}) => ({ id, name, text_content: "", status: { status: "open", type: "open" }, assignees: [], tags: [], priority: null, parent: null, ...extra });
  if (url.pathname === "/team") return send(200, { teams: [{ id: "t1", name: "Walkthrough workspace" }] });
  if (url.pathname === "/team/t1/space") return send(200, { spaces: [{ id: "s1", name: "Operations" }] });
  if (url.pathname === "/space/s1/folder") return send(200, { folders: [{ id: "f1", name: "Office move", lists: [{ id: "l1", name: "Planning" }] }] });
  if (url.pathname === "/space/s1/list") return send(200, { lists: [{ id: "l2", name: "Admin chores" }] });
  if (url.pathname === "/list/l1/task") {
    if (url.searchParams.get("page") !== "0") return send(200, { tasks: [], last_page: true });
    return send(200, {
      last_page: true,
      tasks: [
        task("api1", "Book the movers", { status: { status: "in progress", type: "custom" }, due_date: String(Date.parse(`${addDays(TODAY, 10)}T09:00:00Z`)), assignees: [{ username: "Priya", email: "priya@example.com" }], tags: [{ name: "move" }], priority: { priority: "high" }, time_estimate: 7200000 }),
        task("api2", "Label the boxes", { parent: "api1", status: { status: "done", type: "closed" } }),
      ],
    });
  }
  if (url.pathname === "/list/l2/task") return send(200, { last_page: true, tasks: [task("api3", "Renew the insurance")] });
  if (/^\/task\/api\d\/comment$/.test(url.pathname)) return send(200, { comments: url.pathname.includes("api1") ? [{ comment_text: "Two quotes are in", user: { email: "priya@example.com" }, date: String(Date.now()) }] : [] });
  return send(404, { err: "Not found" });
});

async function main() {
  await new Promise((resolve) => clickup.listen(CLICKUP_PORT, "127.0.0.1", resolve));
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const one = async (text, params = []) => (await db.query(text, params)).rows[0];
  const all = async (text, params = []) => (await db.query(text, params)).rows;
  const worker = (job) => spawnSync("node", ["--import", "tsx", "scripts/worker.ts", "--once", job], { cwd: ROOT, env: { ...process.env, DATABASE_URL, APP_SECRET }, encoding: "utf8" });

  const browser = await chromium.launch();
  const errors = [];
  const priya = await login(browser, "priya@example.com");
  watch(priya, "admin", errors);
  const aisha = await login(browser, "aisha@example.com");
  watch(aisha, "delivery member", errors);
  const tomas = await login(browser, "tomas@example.com");
  watch(tomas, "sales rep", errors);
  const userId = async (email) => (await one("select id from users where email = $1", [email])).id;
  const [priyaId, aishaId] = [await userId("priya@example.com"), await userId("aisha@example.com")];

  // ===================================================================================
  section('1. A project created from the "Monthly SEO" template has dated tasks');
  await go(priya, "/projects");
  await priya.getByText("Create a project", { exact: true }).click();
  await priya.getByLabel("Project name").fill("Northwind SEO");
  check("the key is suggested from the name", (await priya.getByLabel("Key", { exact: true }).inputValue()) === "NS");
  await priya.locator("#project-folder").selectOption({ label: "Client Delivery" });
  const options = await priya.locator("#project-template option").allInnerTexts();
  check("the nine service templates are offered", ["Website build", "Monthly SEO retainer", "Technical SEO audit", "Google Ads monthly", "Social media monthly", "Client onboarding", "Client offboarding", "Employee onboarding", "Employee offboarding"].every((name) => options.includes(name)), options.join(", "));
  await priya.locator("#project-template").selectOption({ label: "Monthly SEO retainer" });
  const start = addDays(TODAY, 3);
  await priya.getByLabel("Start date").fill(start);
  const setup = priya.locator("[data-template-setup]");
  check("the form asks who fills each role of the template", (await seen(setup.getByText("SEO specialist", { exact: true }))) && (await seen(setup.getByText("Content writer", { exact: true }))) && (await seen(setup.getByText("Project lead", { exact: true }))));
  await setup.locator('label:has-text("SEO specialist") select').selectOption({ label: "Aisha Bello" });
  await setup.locator('label:has-text("Project lead") select').selectOption({ label: "Priya Raman" });
  await priya.getByRole("button", { name: "Create project" }).click();
  await priya.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 20000 });
  await priya.waitForLoadState("networkidle");
  const seoId = priya.url().split("/").pop();
  const seoTasks = await all("select t.id, t.number, t.title, t.start_date, t.due_date, t.recurrence, t.recurrence_next_on, t.estimate_minutes, (select name from lists l where l.id = t.list_id) as list, (select name from task_types ty where ty.id = t.type_id) as type from tasks t where t.project_id = $1 and t.parent_id is null order by t.number", [seoId]);
  const d = (value) => (value instanceof Date ? new Intl.DateTimeFormat("en-CA").format(value) : value);
  check("the project has the template's eight tasks", seoTasks.length === 8, String(seoTasks.length));
  check("every task has a due date", seoTasks.every((t) => t.due_date !== null));
  check("due dates are counted from the start date (day 2, day 6, day 12...)", d(seoTasks[0].due_date) === addDays(start, 2) && d(seoTasks[1].due_date) === addDays(start, 6) && d(seoTasks[2].due_date) === addDays(start, 12), seoTasks.slice(0, 3).map((t) => d(t.due_date)).join(", "));
  check("tasks with a start day have a start date too", d(seoTasks[1].start_date) === addDays(start, 2) && seoTasks[0].start_date === null);
  check("tasks sit in the template's lists, with type and estimate", seoTasks[0].list === "Plan" && seoTasks[3].list === "Content" && seoTasks[0].type === "SEO" && seoTasks[0].estimate_minutes === 120, JSON.stringify(seoTasks[0]));
  const assigned = await all("select t.number, u.email from task_assignees a join tasks t on t.id = a.task_id join users u on u.id = a.user_id where t.project_id = $1 order by t.number", [seoId]);
  check("each role's tasks are assigned to the person chosen for it", assigned.filter((a) => a.email === "aisha@example.com").length === 6 && assigned.filter((a) => a.email === "priya@example.com").length === 1, JSON.stringify(assigned));
  check("a role nobody fills leaves its task unassigned", !assigned.some((a) => a.number === 4));
  const project = await one("select start_date, due_date, lead_id, qa_required, (select name from folders f where f.id = projects.folder_id) as folder from projects where id = $1", [seoId]);
  check("the project starts on the start date, ends with its last task, and Priya leads it", d(project.start_date) === start && d(project.due_date) === addDays(start, 29) && project.lead_id === priyaId, JSON.stringify(project));
  check("the template turned on QA and the project sits in its folder", project.qa_required === true && project.folder === "Client Delivery");
  check("the page shows the dated tasks", (await seen(priya.getByRole("link", { name: "Plan the month's priorities" }))) && (await seen(priya.getByText("QA required"))));
  const lists = await all("select name from lists where project_id = $1 order by position", [seoId]);
  check("the template's lists replaced the empty General list", lists.map((l) => l.name).join(",") === "Plan,On-page,Content,Links and local,Reporting", lists.map((l) => l.name).join(","));
  const note = await one("select title from notifications where user_id = $1 and title like '%Northwind SEO%' order by created_at desc limit 1", [aishaId]);
  check("the person is told once, not once per task", /added you to Northwind SEO with 6 tasks/.test(note?.title ?? ""), note?.title);
  await shot(priya, "08-project-from-template");

  // ===================================================================================
  section("2. A recurring task re-creates itself");
  const planTask = seoTasks[0];
  const monthOn = (iso) => {
    const date = new Date(Date.parse(`${iso}T00:00:00Z`));
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + 1);
    date.setUTCDate(Math.min(day, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    return date.toISOString().slice(0, 10);
  };
  check("the template's tasks repeat every month, on schedule", planTask.recurrence?.every === "month" && planTask.recurrence?.mode === "schedule" && d(planTask.recurrence_next_on) === monthOn(d(planTask.due_date)), `${JSON.stringify(planTask.recurrence)} next ${d(planTask.recurrence_next_on)}`);
  await go(priya, `/projects/${seoId}?task=${planTask.id}`);
  check("the task says how it repeats and when the next one is made", (await seen(panel(priya).getByText("Every month, on schedule"))) && (await seen(panel(priya).getByText(/The next one is made on/))));
  // The day comes: the worker makes the next task by itself, within its one-minute round.
  await db.query("update tasks set recurrence_next_on = $2 where id = $1", [planTask.id, TODAY]);
  const next = await until(async () => one("select id, number, start_date, due_date, recurrence, recurrence_of from tasks where project_id = $1 and title = $2 and id <> $3", [seoId, planTask.title, planTask.id]), { timeout: 90000, every: 1000 });
  check("when its day comes the worker makes the next task, unprompted", Boolean(next), "waited 90 seconds");
  if (next) {
    check("the new task is due a month after the one before", d(next.due_date) === monthOn(d(planTask.due_date)), `${d(planTask.due_date)} -> ${d(next.due_date)}`);
    check("the rule moved on to the new task, so the series has one live task", next.recurrence?.every === "month" && (await one("select recurrence from tasks where id = $1", [planTask.id])).recurrence === null && next.recurrence_of === planTask.id);
    const copied = await one("select (select count(*)::int from task_assignees where task_id = $1) as people, (select name from task_types where id = (select type_id from tasks where id = $1)) as type", [next.id]);
    check("it keeps the assignee and the type", copied.people === 1 && copied.type === "SEO", JSON.stringify(copied));
    check("running the job again makes no second copy", (worker("recurring").status === 0) && (await one("select count(*)::int as n from tasks where project_id = $1 and title = $2", [seoId, planTask.title])).n === 2);
  }

  // "After completion": set up in the task panel, then closed.
  const web = await one("select id from projects where key = 'WEB'");
  await go(priya, `/projects/${web.id}`);
  const quickAdd = priya.getByPlaceholder(/Add a task/).first();
  await quickAdd.fill("Check the uptime report");
  await quickAdd.press("Enter");
  await priya.getByRole("link", { name: "Check the uptime report" }).first().click();
  await panel(priya).waitFor();
  await panel(priya).getByLabel("Due date", { exact: true }).fill(TODAY);
  await priya.waitForLoadState("networkidle");
  const repeat = panel(priya).locator("[data-repeat]");
  await repeat.locator("summary").click();
  await repeat.getByLabel("How the task repeats").selectOption("week");
  await repeat.getByLabel("When this one is closed").check();
  await repeat.getByRole("button", { name: "Save repeat" }).click();
  check("the repeat rule is saved from the task panel", await seen(panel(priya).getByText("Every week, after this one is closed").first()));
  const closed = await setStatus(priya, "Done");
  check("closing it says which task is next in the series", /The next one in the series is WEB-\d+/.test(closed), closed);
  const pair = await all("select title, due_date, completed_at is not null as done, recurrence from tasks where project_id = $1 and title = 'Check the uptime report' order by number", [web.id]);
  check("closing a task that repeats after completion makes the next one, a week on", pair.length === 2 && pair[0].done && !pair[1].done && d(pair[1].due_date) === addDays(TODAY, 7) && pair[0].recurrence === null && pair[1].recurrence?.mode === "after_completion", JSON.stringify(pair.map((p) => [d(p.due_date), p.done])));

  // ===================================================================================
  section("3. A task can't reach Approved without the QA checklist");
  const health = seoTasks[1]; // "Technical health check", type SEO, assigned to Aisha
  await go(aisha, `/projects/${seoId}?task=${health.id}`);
  check("a task in a QA project says what it needs", await seen(panel(aisha).locator("[data-qa]").getByText(/This project requires QA/)));
  let message = await setStatus(aisha, "Done");
  check("it cannot be marked done before a review", /has to be approved in a QA review/.test(message), message);
  message = await setStatus(aisha, "Approved");
  check("nor moved to Approved by hand", /approved through its QA review/.test(message), message);
  message = await setStatus(aisha, "Ready for QA");
  check("the person who did the work sends it for QA", /Saved/.test(message), message);
  const sent = await one("select reviewer_id, qa_cycle, (select count(*)::int from task_checklist_items where task_id = $1 and kind = 'qa') as lines from tasks where id = $1", [health.id]);
  check("the reviewer is the project lead, and the SEO checklist is attached", sent.reviewer_id === priyaId && sent.qa_cycle === 1 && sent.lines === 5, JSON.stringify(sent));
  const asked = await one("select title from notifications where user_id = $1 and kind = 'approval_needed' order by created_at desc limit 1", [priyaId]);
  check("the reviewer is told", /NS-2 is ready for your QA review/.test(asked?.title ?? ""), asked?.title);
  await go(aisha, `/projects/${seoId}?task=${health.id}`);
  check("the person who did the work sees the checklist but cannot tick it or decide", (await panel(aisha).locator('[data-checklist="qa"] input[type=checkbox]').count()) === 5 && (await panel(aisha).locator('[data-checklist="qa"] input[type=checkbox]:not([disabled])').count()) === 0 && (await panel(aisha).locator("[data-qa-review]").count()) === 0);

  await go(priya, "/qa");
  check("the task is in the reviewer's QA queue", await seen(priya.locator('[data-qa-queue="mine"] [data-qa-task="NS-2"]')));
  await priya.locator('[data-qa-task="NS-2"] a').click();
  await panel(priya).waitFor();
  const review = panel(priya).locator("[data-qa-review]");
  await review.getByRole("button", { name: "Approve", exact: true }).click();
  check("approving with the checklist unticked and no reason is refused", await seen(review.getByText(/Tick every line of the QA checklist, or write why it is approved with 5 lines left open/)));
  check("(the task is still waiting)", (await one("select s.qa_stage from tasks t join statuses s on s.id = t.status_id where t.id = $1", [health.id])).qa_stage === "ready");
  // Round one: changes needed.
  await review.getByLabel("Review comment").fill("The crawl list misses the blog section.");
  await review.getByRole("button", { name: "Request changes" }).click();
  check("the reviewer can ask for changes, with a comment", await seen(panel(priya).locator("[data-qa-history]").getByText("The crawl list misses the blog section.")));
  check("the task moves to Changes needed", (await one("select s.name from tasks t join statuses s on s.id = t.status_id where t.id = $1", [health.id])).name === "Changes needed");
  const told = await one("select title from notifications where user_id = $1 and kind = 'approval_decided' order by created_at desc limit 1", [aishaId]);
  check("the assignee is told", /QA asked for changes on NS-2/.test(told?.title ?? ""), told?.title);
  // Round two: sent again, every line ticked, approved.
  await go(aisha, `/projects/${seoId}?task=${health.id}`);
  await setStatus(aisha, "Ready for QA");
  await go(priya, `/projects/${seoId}?task=${health.id}`);
  const boxes = panel(priya).locator('[data-checklist="qa"] input[type=checkbox]');
  check("the checklist starts unticked again for the new round", (await boxes.count()) === 5 && (await panel(priya).locator('[data-checklist="qa"] input:checked').count()) === 0);
  for (let i = 0; i < 5; i++) {
    await boxes.nth(i).check();
    await priya.waitForLoadState("networkidle");
  }
  await until(async () => (await one("select count(*)::int as n from task_checklist_items where task_id = $1 and kind = 'qa' and done", [health.id])).n === 5);
  await go(priya, `/projects/${seoId}?task=${health.id}`);
  await panel(priya).locator("[data-qa-review]").getByRole("button", { name: "Approve", exact: true }).click();
  await until(async () => (await one("select s.name from tasks t join statuses s on s.id = t.status_id where t.id = $1", [health.id])).name === "Approved", { timeout: 10000 });
  const approved = await one("select s.name, t.qa_approved, t.qa_cycle from tasks t join statuses s on s.id = t.status_id where t.id = $1", [health.id]);
  check("with every line ticked the reviewer approves it", approved.name === "Approved" && approved.qa_approved === true && approved.qa_cycle === 2, JSON.stringify(approved));
  const history = await all("select cycle, result, comment, jsonb_array_length(checklist) as lines, (select count(*) from jsonb_array_elements(checklist) c where (c->>'done')::boolean) as ticked from qa_reviews where task_id = $1 order by cycle", [health.id]);
  check("QA history keeps who decided what in each round", history.length === 2 && history[0].result === "changes_needed" && history[1].result === "approved" && Number(history[1].ticked) === 5 && Number(history[0].ticked) === 0, JSON.stringify(history));
  await go(aisha, `/projects/${seoId}?task=${health.id}`);
  message = await setStatus(aisha, "Done");
  check("once approved, the task can be marked done", /Saved/.test(message) && (await one("select completed_at is not null as done from tasks where id = $1", [health.id])).done, message);
  await shot(priya, "08-qa-review-history");

  // Approving with a line left open takes a reason; an admin who is not the reviewer may decide.
  const onPage = seoTasks[2];
  await go(aisha, `/projects/${seoId}?task=${onPage.id}`);
  await setStatus(aisha, "Ready for QA");
  await go(priya, `/projects/${seoId}?task=${onPage.id}`);
  const second = panel(priya).locator("[data-qa-review]");
  await second.getByLabel("Reason for approving with lines unticked").fill("Reviewed live with the client on a call.");
  await second.getByRole("button", { name: "Approve", exact: true }).click();
  await until(async () => (await one("select qa_approved from tasks where id = $1", [onPage.id])).qa_approved === true, { timeout: 10000 });
  const reason = await one("select reason, result from qa_reviews where task_id = $1", [onPage.id]);
  check("a reason stands in for unticked lines, and is kept", reason?.result === "approved" && /live with the client/.test(reason.reason), JSON.stringify(reason));
  await go(priya, "/qa");
  const reportRow = (await priya.locator('[data-qa-person="Aisha Bello"]').innerText()).replace(/\s+/g, " ");
  check("the QA report shows first-pass rate and rework per person", /Aisha Bello 2 1 50% 1/.test(reportRow), reportRow);
  await shot(priya, "08-qa-report");

  // ===================================================================================
  section("4. The Workload and Gantt views work");
  await go(priya, `/projects/${seoId}?view=gantt`);
  const bars = priya.locator("[data-gantt-bar]");
  check("the timeline draws a bar for every dated task", (await bars.count()) === 9, String(await bars.count()));
  check("today is marked, and the header shows the months", (await priya.locator("[data-today-line]").count()) === 1 && (await seen(priya.locator("[data-gantt]").getByText(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/).first())));
  const linkTask = seoTasks[5]; // "Google Business Profile update": due only
  const dragBar = priya.locator(`[data-gantt-bar="${linkTask.id}"]`);
  const before = await dragBar.getAttribute("data-to");
  const boxBar = await dragBar.boundingBox();
  await priya.mouse.move(boxBar.x + boxBar.width / 2, boxBar.y + boxBar.height / 2);
  await priya.mouse.down();
  await priya.mouse.move(boxBar.x + boxBar.width / 2 + 28 * 3 + 2, boxBar.y + boxBar.height / 2, { steps: 6 });
  await priya.mouse.up();
  await until(async () => d((await one("select due_date from tasks where id = $1", [linkTask.id])).due_date) === addDays(before, 3), { timeout: 10000 });
  check("dragging a bar three days to the right moves the due date three days", d((await one("select due_date from tasks where id = $1", [linkTask.id])).due_date) === addDays(before, 3), `${before} -> ${d((await one("select due_date from tasks where id = $1", [linkTask.id])).due_date)}`);
  await priya.waitForLoadState("networkidle");
  // Keyboard: the same move without a mouse.
  const keyTask = seoTasks[6];
  const keyBefore = d((await one("select due_date from tasks where id = $1", [keyTask.id])).due_date);
  await priya.locator(`[data-gantt-bar="${keyTask.id}"]`).focus();
  await priya.keyboard.press("ArrowLeft");
  await until(async () => d((await one("select due_date from tasks where id = $1", [keyTask.id])).due_date) === addDays(keyBefore, -1), { timeout: 10000 });
  check("with a bar focused, the left arrow moves the task a day earlier", d((await one("select due_date from tasks where id = $1", [keyTask.id])).due_date) === addDays(keyBefore, -1));
  // The right edge changes only the due date.
  const spanTask = seoTasks[3]; // start and due
  await go(priya, `/projects/${seoId}?view=gantt`);
  const handle = priya.locator(`[data-gantt-handle="${spanTask.id}"]`);
  const hb = await handle.boundingBox();
  await priya.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await priya.mouse.down();
  await priya.mouse.move(hb.x + hb.width / 2 + 28 * 2 + 2, hb.y + hb.height / 2, { steps: 5 });
  await priya.mouse.up();
  await until(async () => d((await one("select due_date from tasks where id = $1", [spanTask.id])).due_date) === addDays(d(spanTask.due_date), 2), { timeout: 10000 });
  const resized = await one("select start_date, due_date from tasks where id = $1", [spanTask.id]);
  check("dragging the right edge changes the due date and leaves the start", d(resized.due_date) === addDays(d(spanTask.due_date), 2) && d(resized.start_date) === d(spanTask.start_date), `${d(resized.start_date)} to ${d(resized.due_date)}`);

  // Dependencies: set in the task panel, drawn as an arrow, and warned about.
  const report = seoTasks[7];
  const rank = seoTasks[6];
  await go(priya, `/projects/${seoId}?view=gantt&task=${report.id}`);
  const deps = panel(priya).locator("[data-dependencies]");
  await deps.getByLabel("Task this one waits for").selectOption({ label: `NS-${rank.number} ${rank.title}` });
  await deps.getByRole("button", { name: "Add", exact: true }).click();
  check("a task can be made to wait for another", (await seen(deps.getByText(/Now waits for NS-7, which is still open/))) && (await seen(deps.locator("[data-blocked-warning]"))));
  await go(priya, `/projects/${seoId}?task=${rank.id}`);
  const loop = panel(priya).locator("[data-dependencies]");
  await loop.getByLabel("Task this one waits for").selectOption({ label: `NS-${report.number} ${report.title}` });
  await loop.getByRole("button", { name: "Add", exact: true }).click();
  check("a loop of dependencies is refused", await seen(loop.getByText(/already waits for NS-7, so this would go in a circle/)));
  await go(priya, `/projects/${seoId}?view=gantt`);
  check("the timeline draws the dependency as an arrow and marks the blocked task", (await priya.locator(`[data-arrow="${rank.id}>${report.id}"]`).count()) === 1 && (await seen(priya.locator(`[data-gantt-row="${report.id}"]`).getByText("Blocked"))));
  // A milestone shows as a diamond.
  await db.query("update tasks set is_milestone = true where id = $1", [report.id]);
  await go(priya, `/projects/${seoId}?view=gantt`);
  check("a milestone is drawn as a diamond", (await priya.locator(`[data-gantt-bar="${report.id}"][data-milestone]`).count()) === 1);
  await shot(priya, "08-timeline");
  await go(priya, `/projects/${seoId}?task=${report.id}`);
  message = await setStatus(priya, "In progress");
  check("starting a blocked task is allowed, with a warning", /Heads up: this task waits for NS-7, which is still open/.test(message), message);

  // Workload.
  await go(priya, "/workload");
  const grid = priya.locator("[data-workload]");
  const aishaRow = grid.locator('tr[data-person="Aisha Bello"]');
  check("the workload page lists every team member across six weeks", (await grid.locator("tbody tr").count()) >= 4 && (await aishaRow.locator("td[data-week]").count()) === 6);
  const aishaText = (await aishaRow.innerText()).replace(/\s+/g, " ");
  check("each week shows hours due against capacity", /\d+(\.\d+)?h of 40h/.test(aishaText), aishaText.slice(0, 200));
  const levels = await aishaRow.locator("td[data-week]").evaluateAll((cells) => cells.map((c) => c.getAttribute("data-load-level")));
  check("weeks are coloured by how full they are", levels.some((l) => l === "ok" || l === "full" || l === "over") && levels.every((l) => ["free", "ok", "full", "over"].includes(l)), levels.join(","));
  // Lower Aisha's capacity: the same hours now read as over.
  const busiest = await aishaRow.locator('td[data-week]:has([data-load-task^="NS-"])').first();
  const busyWeek = await busiest.getAttribute("data-week");
  await aishaRow.getByLabel("Hours Aisha Bello can take on in a week").fill("2");
  await aishaRow.getByLabel("Hours Aisha Bello can take on in a week").blur();
  await until(async () => (await one("select weekly_capacity_minutes from users where id = $1", [aishaId])).weekly_capacity_minutes === 120);
  await go(priya, "/workload");
  const overCell = priya.locator(`tr[data-person="Aisha Bello"] td[data-week="${busyWeek}"]`);
  check("with a smaller capacity the same week turns red", (await overCell.getAttribute("data-load-level")) === "over" && /of 2h/.test(await overCell.innerText()), await overCell.getAttribute("data-load-level"));
  // Hand a task from Aisha to Tomas with the picker.
  const chip = overCell.locator('[data-load-task^="NS-"]').first();
  const moving = await chip.getAttribute("data-load-task");
  await chip.getByRole("button", { name: `Hand ${moving} to someone else` }).click();
  const bar = priya.locator("[data-reassign-bar]");
  await bar.getByLabel("Person to hand the task to").selectOption({ label: "Tomas Lind" });
  await bar.getByRole("button", { name: "Reassign" }).click();
  check("a task is handed to someone else from the workload page", await seen(priya.locator(`tr[data-person="Tomas Lind"] [data-load-task="${moving}"]`)), moving);
  check("and leaves the first person's week", (await priya.locator(`tr[data-person="Aisha Bello"] [data-load-task="${moving}"]`).count()) === 0);
  // Drag and drop does the same.
  const dragChip = priya.locator('tr[data-person="Aisha Bello"] [data-load-task^="NS-"]').first();
  const dragged = await dragChip.getAttribute("data-load-task");
  const dropWeek = await dragChip.locator("xpath=ancestor::td").getAttribute("data-week");
  await dragChip.dragTo(priya.locator(`tr[data-person="Demo Owner"] td[data-week="${dropWeek}"]`));
  check("dragging a task onto another person's week reassigns it", await seen(priya.locator(`tr[data-person="Demo Owner"] [data-load-task="${dragged}"]`), 10000), dragged);
  await shot(priya, "08-workload");
  await go(tomas, "/workload");
  check("a role without Projects cannot open the workload page", await notFound(tomas));

  // ===================================================================================
  section("5. A real ClickUp export imports with a report");
  await go(aisha, "/admin/import");
  check("importing is for people who manage settings", await notFound(aisha));
  await go(priya, "/admin/import");
  await priya.locator("[data-import-file] input[type=file]").setInputFiles(FIXTURE);
  await priya.getByRole("button", { name: "Read the file" }).click();
  await priya.waitForURL(/\/admin\/import\/[0-9a-f-]{36}$/, { timeout: 20000 });
  await priya.waitForLoadState("networkidle");
  const preview = priya.locator("[data-import-preview]");
  check("the export is read into a dry run", await seen(preview.getByRole("heading", { name: "Dry run" })));
  const count = async (key) => Number(await preview.locator(`[data-count="${key}"]`).innerText());
  check("the dry run counts what would be made", (await count("projects")) === 3 && (await count("tasks")) === 12 && (await count("subtasks")) === 2 && (await count("lists")) === 5 && (await count("comments")) === 2 && (await count("peopleNotMatched")) === 1);
  const projectsText = (await preview.locator("[data-import-projects]").innerText()).replace(/\s+/g, " ");
  check("a Space becomes a folder, a Folder a project, a List a list", /Northwind Dental ND Client Delivery Website, SEO/.test(projectsText) && /Internal ops IO Client Delivery Internal ops/.test(projectsText) && /Content calendar CC Marketing Blog, Social/.test(projectsText), projectsText);
  const previewReport = (await preview.locator("[data-import-report]").innerText()).replace(/\s+/g, " ");
  check("the dry run says what would be skipped, and why", /Jordan Kemp No active team member has this email or name/.test(previewReport) && /Row 16 It has no task name/.test(previewReport) && /appears twice/.test(previewReport) && /Kept as links/.test(previewReport), previewReport.slice(0, 300));
  check("nothing has been written yet", (await one("select count(*)::int as n from projects where external_ref like 'clickup:%'")).n === 0 && (await one("select count(*)::int as n from tasks where external_ref is not null")).n === 0);
  await shot(priya, "08-import-dry-run");
  const importUrl = priya.url();
  await priya.getByRole("button", { name: "Import 14 tasks" }).click();
  await priya.getByRole("button", { name: "Confirm: import 14 tasks" }).click();
  check("the import runs and ends on its report", await seen(priya.getByRole("heading", { name: "Import finished" }), 30000));
  const finished = (await priya.locator("[data-import-summary]").innerText()).replace(/\s+/g, " ");
  check("the result counts what was made", /New projects 3/.test(finished) && /Tasks 12/.test(finished) && /Subtasks 2/.test(finished) && /Comments 2/.test(finished), finished);
  const finalReport = (await priya.locator("[data-import-report]").innerText()).replace(/\s+/g, " ");
  check("the report lists everything skipped or changed", /Jordan Kemp/.test(finalReport) && /December on-page fixes Its start date was after its due date/.test(finalReport), finalReport.slice(0, 300));
  const csv = await raw(priya, `${new URL(importUrl).pathname}/report`);
  check("the report downloads as CSV", csv.status === 200 && /text\/csv/.test(csv.headers["content-type"]) && /^What,Which,Why/.test(csv.text) && /Jordan Kemp/.test(csv.text), csv.text.slice(0, 120));
  check("the report is closed to other roles", (await raw(aisha, `${new URL(importUrl).pathname}/report`)).status === 404);
  await shot(priya, "08-import-report");

  const nd = await one("select p.id, p.key, f.name as folder from projects p left join folders f on f.id = p.folder_id where p.external_ref = 'clickup:folder:Client Delivery/Northwind Dental'");
  check("the project is in the folder named after its Space", nd?.key === "ND" && nd.folder === "Client Delivery", JSON.stringify(nd));
  const imported = await all("select t.number, t.title, s.name as status, s.category, t.priority, t.start_date, t.due_date, t.estimate_minutes, t.parent_id is not null as sub, t.completed_at is not null as done, (select name from lists l where l.id = t.list_id) as list from tasks t join statuses s on s.id = t.status_id where t.project_id = $1 order by t.number", [nd.id]);
  const home = imported.find((t) => t.title === "Homepage redesign");
  check("status, priority, dates, estimate and list come across", home.status === "in progress" && home.category === "in_progress" && home.priority === "high" && d(home.start_date) === "2026-12-08" && d(home.due_date) === "2026-12-18" && home.estimate_minutes === 480 && home.list === "Website", JSON.stringify(home));
  check("closed tasks arrive closed, subtasks under their parent", imported.find((t) => t.title === "Keyword map").done && imported.filter((t) => t.sub).length === 2 && imported.find((t) => t.title === "Hero image options").done);
  const homeId = (await one("select id from tasks where external_ref = 'clickup:86c1a001'")).id;
  const people = await all("select u.email from task_assignees a join users u on u.id = a.user_id where a.task_id = $1 order by u.email", [homeId]);
  check("assignees are matched to team members", people.map((p) => p.email).join(",") === "aisha@example.com,priya@example.com", JSON.stringify(people));
  check("imports raise no notifications", (await one("select count(*)::int as n from notifications where title like '%Homepage redesign%'")).n === 0);
  await go(priya, `/projects/${nd.id}?task=${homeId}`);
  const p = panel(priya);
  check("tags, checklist ticks and comments are on the task", (await seen(p.locator("[data-tags]").getByText("design"))) && (await p.locator('[data-checklist="item"] li[data-line-done="true"]').count()) === 1 && (await seen(p.getByText("Draft is ready for review"))) && (await seen(p.getByText("Client wants the booking button higher"))));
  check("attachments are links in the description", await seen(p.locator('[data-description] a[href="https://t9000.p.clickup-attachments.com/t9000/hero-v2.png"]')));
  check("custom fields come in as fields of that project", (await seen(p.locator('[data-custom-fields="task"]').getByText("Client Tier"))) && (await p.locator('[data-custom-fields="task"]').locator('input[value="Gold"]').count()) >= 1);
  await shot(priya, "08-imported-task");
  await go(priya, `/projects/${web.id}?task=${(await one("select id from tasks where project_id = $1 order by number limit 1", [web.id])).id}`);
  check("another project's tasks do not get those fields", (await panel(priya).getByText("Client Tier").count()) === 0);

  // The same file again: everything is already here.
  await go(priya, "/admin/import");
  await priya.locator("[data-import-file] input[type=file]").setInputFiles(FIXTURE);
  await priya.getByRole("button", { name: "Read the file" }).click();
  await priya.waitForURL(/\/admin\/import\/[0-9a-f-]{36}$/);
  await priya.waitForLoadState("networkidle");
  check("importing the same export again finds nothing new", (await seen(priya.getByText("There is nothing new to import from this export."))) && Number(await priya.locator('[data-count="alreadyImported"]').innerText()) === 14);
  await priya.getByRole("button", { name: "Discard this dry run" }).click();
  await priya.getByRole("button", { name: "Confirm discard" }).click();
  await priya.waitForURL(/\/admin\/import$/);

  // Through the API, with a token.
  await go(priya, "/admin/import");
  const apiForm = priya.locator("[data-import-api]");
  await apiForm.getByLabel("ClickUp personal token").fill("pk_wrong");
  await apiForm.getByRole("button", { name: "Read from ClickUp" }).click();
  await priya.waitForLoadState("networkidle");
  check("a token ClickUp refuses is reported plainly", await seen(priya.getByRole("alert").filter({ hasText: "ClickUp did not accept that token" })));
  await priya.locator("[data-import-api]").getByLabel("ClickUp personal token").fill("pk_walkthrough_token");
  await priya.locator("[data-import-api]").getByLabel(/Also read comments/).check();
  await priya.locator("[data-import-api]").getByRole("button", { name: "Read from ClickUp" }).click();
  await priya.waitForURL(/\/admin\/import\/[0-9a-f-]{36}$/, { timeout: 30000 });
  await priya.waitForLoadState("networkidle");
  const apiProjects = (await priya.locator("[data-import-projects]").innerText()).replace(/\s+/g, " ");
  check("the API is read into the same dry run", /Office move OM Operations Planning/.test(apiProjects) && /Admin chores AC Operations Admin chores/.test(apiProjects), apiProjects);
  check("ClickUp was asked for closed tasks and subtasks too", apiCalls.some((c) => c.path.startsWith("/list/l1/task?") && c.path.includes("subtasks=true") && c.path.includes("include_closed=true")));
  await priya.getByRole("button", { name: "Import 3 tasks" }).click();
  await priya.getByRole("button", { name: "Confirm: import 3 tasks" }).click();
  check("and imports", await seen(priya.getByRole("heading", { name: "Import finished" }), 30000));
  const movers = await one("select t.due_date, t.priority, t.estimate_minutes, s.category, (select count(*)::int from comments c where c.task_id = t.id) as comments, (select count(*)::int from tasks c where c.parent_id = t.id) as subs from tasks t join statuses s on s.id = t.status_id where t.external_ref = 'clickup:api1'");
  check("tasks read from the API keep their fields, subtask and comment", d(movers.due_date) === addDays(TODAY, 10) && movers.priority === "high" && movers.estimate_minutes === 120 && movers.category === "in_progress" && movers.comments === 1 && movers.subs === 1, JSON.stringify(movers));
  check("the token is not kept anywhere", (await one("select count(*)::int as n from imports where snapshot::text like '%pk_walkthrough_token%' or report::text like '%pk_walkthrough_token%'")).n === 0 && (await one("select count(*)::int as n from audit_log where summary like '%pk_walkthrough%'")).n === 0);
  await go(priya, "/projects");
  check("the imported projects are in the project list", (await seen(priya.getByRole("link", { name: "Northwind Dental" }))) && (await seen(priya.getByRole("link", { name: "Office move" }))));

  // ===================================================================================
  section("Around the tasks: mentions, checklists, watchers, tags, archive, privacy");
  const sample = await one("select t.id, t.number from tasks t where t.project_id = $1 and t.title = 'Check the uptime report' and t.completed_at is null", [web.id]);
  await go(priya, `/projects/${web.id}?task=${sample.id}`);
  const comment = panel(priya).getByLabel("Comment", { exact: true });
  await comment.fill("Can you take a look ");
  await comment.pressSequentially("@Ais");
  check("typing @ offers the team's names", await seen(panel(priya).getByRole("listbox", { name: "People to mention" }).getByRole("option", { name: "Aisha Bello" })));
  await comment.press("Enter");
  check("choosing one writes the full name", /@Aisha Bello $/.test(await comment.inputValue()), await comment.inputValue());
  await panel(priya).getByRole("button", { name: "Post comment" }).click();
  check("the mention is shown as a chip in the comment", await seen(panel(priya).locator(`[data-mention="${aishaId}"]`)));
  const mention = await until(async () => one("select title from notifications where user_id = $1 and kind = 'mentioned' order by created_at desc limit 1", [aishaId]));
  check("the person mentioned is notified", /Priya Raman mentioned you on WEB-\d+/.test(mention?.title ?? ""), mention?.title);

  await panel(priya).locator("[data-description]").getByRole("button", { name: "Add a description" }).click();
  await panel(priya).getByLabel("Description", { exact: true }).fill("## Checks\n- Uptime above **99.9%**\n- See [the status page](https://status.example.com)\n\nhttps://www.loom.com/share/0123456789abcdef0123456789abcdef\n\n<script>alert(1)</script>");
  await panel(priya).getByRole("button", { name: "Save description" }).click();
  const desc = panel(priya).locator("[data-description] [data-rich-text]");
  check("the description is shown formatted: heading, list, bold and link", (await seen(desc.getByRole("heading", { name: "Checks" }))) && (await desc.locator("li").count()) === 2 && (await desc.locator("strong").innerText()) === "99.9%" && (await desc.locator('a[href="https://status.example.com"]').count()) === 1);
  check("a Loom link on its own line becomes an embed", (await desc.locator('[data-embed="loom"] iframe[src="https://www.loom.com/embed/0123456789abcdef0123456789abcdef"]').count()) === 1);
  check("markup typed into a description stays text", (await desc.getByText("<script>alert(1)</script>").count()) === 1 && (await priya.locator("[data-description] script").count()) === 0);

  const list = panel(priya).locator('[data-checklist="item"]');
  await list.getByLabel("New checklist line").fill("Compare with last month");
  await list.getByLabel("New checklist line").press("Enter");
  await list.locator("li").first().waitFor();
  await list.getByLabel('Who does "Compare with last month"').selectOption({ label: "Aisha Bello" });
  await priya.waitForLoadState("networkidle");
  await list.getByLabel('Due date of "Compare with last month"').fill(addDays(TODAY, 2));
  await priya.waitForLoadState("networkidle");
  await list.locator("li input[type=checkbox]").first().check();
  const line = await until(async () => {
    const row = await one("select done, assignee_id, due_date from task_checklist_items where task_id = $1 and title = 'Compare with last month'", [sample.id]);
    return row?.done ? row : null;
  });
  check("a checklist line has its own assignee, due date and tick", line?.assignee_id === aishaId && d(line.due_date) === addDays(TODAY, 2), JSON.stringify(line));

  await panel(priya).locator("[data-watchers]").getByRole("button", { name: "Watch", exact: true }).click();
  check("a person can watch a task", await seen(panel(priya).locator("[data-watchers]").getByRole("button", { name: "Stop watching" })));
  await panel(priya).locator("[data-tags]").getByLabel("Add a tag").fill("monitoring");
  await panel(priya).locator("[data-tags]").getByLabel("Add a tag").press("Enter");
  check("tags are added on the task", await seen(panel(priya).locator("[data-tags]").getByText("monitoring", { exact: true })));
  await panel(priya).getByLabel("Type", { exact: true }).selectOption({ label: "Bug" });
  await priya.waitForLoadState("networkidle");
  await go(priya, `/projects/${web.id}?tag=monitoring`);
  check("views can be narrowed to a tag", (await priya.locator(`main a[href*="task=${sample.id}"]`).count()) >= 1 && (await priya.getByRole("link", { name: "Homepage design" }).count()) === 0);
  // A comment from someone else reaches the watcher.
  await go(aisha, `/projects/${web.id}?task=${sample.id}`);
  await panel(aisha).getByLabel("Comment", { exact: true }).fill("Looks fine this month.");
  await panel(aisha).getByRole("button", { name: "Post comment" }).click();
  const watched = await until(async () => one("select title from notifications where user_id = $1 and kind = 'comment' and title like 'Aisha Bello commented%' order by created_at desc limit 1", [priyaId]));
  check("a watcher is told about new comments", Boolean(watched), watched?.title);

  // The client's own title, and tasks hidden until shared.
  const fresh = await one("select client_visible from tasks where id = $1", [sample.id]);
  check("a new task is hidden from the client until someone shares it", fresh.client_visible === false);
  await go(priya, `/projects/${web.id}?task=${sample.id}`);
  await panel(priya).getByLabel(/Show this task to the client/).check();
  await priya.waitForLoadState("networkidle");
  await panel(priya).getByLabel("Title the client sees").fill("Monthly uptime check");
  await panel(priya).getByLabel("Title the client sees").blur();
  await until(async () => (await one("select client_title from tasks where id = $1", [sample.id])).client_title === "Monthly uptime check");
  const client = await login(browser, "client@example.com");
  watch(client, "client", errors);
  await go(client, `/portal/projects/${web.id}`);
  check("the client sees the title written for them, not the team's", (await seen(client.getByText("Monthly uptime check"))) && (await client.getByText("Check the uptime report").count()) === 0);

  // Archive and restore.
  await go(priya, `/projects/${web.id}?task=${sample.id}`);
  await panel(priya).getByRole("button", { name: "Archive", exact: true }).click();
  await until(async () => (await one("select archived_at from tasks where id = $1", [sample.id])).archived_at !== null);
  await go(priya, `/projects/${web.id}`);
  const inViews = (page) => page.locator(`main a[href*="task=${sample.id}"]`).count();
  check("an archived task leaves the views", (await inViews(priya)) === 0);
  await go(client, `/portal/projects/${web.id}`);
  check("and the client portal", (await client.getByText("Monthly uptime check").count()) === 0);
  await go(priya, `/projects/${web.id}/settings`);
  await priya.locator("[data-archived-tasks]").getByRole("button", { name: "Restore" }).first().click();
  await until(async () => (await one("select archived_at from tasks where id = $1", [sample.id])).archived_at === null);
  await go(priya, `/projects/${web.id}`);
  check("and comes back when restored from the project's settings", (await inViews(priya)) >= 1);

  // A private project: only its team, its lead and admins.
  await go(priya, `/projects/${seoId}/settings`);
  const place = priya.locator("[data-project-place]");
  await place.getByLabel(/Private project/).check();
  await place.getByRole("button", { name: "Save folder and privacy" }).click();
  await until(async () => (await one("select is_private from projects where id = $1", [seoId])).is_private === true);
  const owner = await login(browser, "owner@example.com");
  watch(owner, "owner", errors);
  await db.query("delete from project_members where project_id = $1 and user_id = $2", [seoId, aishaId]);
  await go(aisha, `/projects/${seoId}`);
  check("a private project is closed to people who are not on it", await notFound(aisha));
  await go(aisha, "/projects");
  check("it is not in their project list", (await aisha.getByRole("link", { name: "Northwind SEO" }).count()) === 0);
  await go(aisha, "/search?q=Technical+health");
  check("nor in their search results", (await aisha.getByText("Technical health check").count()) === 0);
  await go(aisha, `/projects/${web.id}?task=${health.id}`);
  check("nor can one of its tasks be opened from another project's address", await seen(panel(aisha).getByText("This task is gone")));
  await go(owner, `/projects/${seoId}`);
  check("the owner still sees it", await seen(owner.getByRole("heading", { name: "Northwind SEO" })));
  await go(priya, `/projects/${seoId}/settings`);
  await priya.locator("[data-project-members]").getByLabel("Aisha Bello").check();
  await priya.locator("[data-project-members]").getByRole("button", { name: "Save team" }).click();
  await until(async () => Boolean(await one("select 1 as ok from project_members where project_id = $1 and user_id = $2", [seoId, aishaId])));
  await go(aisha, `/projects/${seoId}`);
  check("adding someone to the team opens it to them", await seen(aisha.getByRole("heading", { name: "Northwind SEO" })));

  // Budget alert and the timer reminder.
  await db.query("update projects set budget_minutes = 600, budget_alert_level = 0 where id = $1", [web.id]);
  const tracked = (await one("select coalesce(sum(minutes), 0)::int as m from time_entries where project_id = $1", [web.id])).m;
  await db.query("insert into time_entries (user_id, project_id, work_date, started_at, ended_at, minutes) values ($1, $2, $3, now() - interval '9 hours', now() - interval '1 hour', $4)", [aishaId, web.id, TODAY, Math.max(0, 500 - tracked)]);
  await db.query("insert into time_entries (user_id, project_id, work_date, started_at, minutes) values ($1, $2, $3, now() - interval '5 hours', 0) on conflict do nothing", [aishaId, web.id, TODAY]);
  const alerts = worker("time_alerts");
  const budget = await one("select title from notifications where kind = 'budget_alert' order by created_at desc limit 1");
  check("the project lead is told when 80% of the hours are used", alerts.status === 0 && /has used 80% of its hours/.test(budget?.title ?? ""), `${budget?.title} ${alerts.stderr.slice(0, 200)}`);
  const timer = await one("select title from notifications where kind = 'timer_running' and user_id = $1 order by created_at desc limit 1", [aishaId]);
  check("a timer left running for four hours earns one reminder", /Your timer has been running for 4 hours/.test(timer?.title ?? ""), timer?.title);
  worker("time_alerts");
  check("neither is sent twice", (await one("select count(*)::int as n from notifications where kind in ('budget_alert', 'timer_running')")).n === 2);

  clickup.close();
  await db.end();
  await finish(browser, errors);
}

main().catch(fail);
