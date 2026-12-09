// Milestone 6, "Automations and API". Covers every "done when" line of the
// specification, in this order:
//
//   1. Admin builds "task overdue -> notify lead" with no code, and it runs.
//   2. An outgoing webhook reaches n8n with a valid signature.
//   3. The incoming webhook from a test form creates a lead.
//   4. The run log shows success and failure, and retry works.
//
// plus the REST API (tokens, scopes, role limits, money left out, rate limit),
// loop protection, who may switch ready-made automations, custom fields on
// clients, projects and tasks, the template library, and the Integrations page.
//
// n8n itself is not installed here. A small HTTP server on this machine plays
// its part: it records what arrives, and the script checks each signature the
// way the API reference tells a receiver to.
//
// Run after: e2e/reset.sh seed
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as L from "./lib.mjs";
const { chromium, BASE, SHOTS, DATABASE_URL, APP_SECRET, MAIL_DIR } = L;
const { check, seen, section, notFound, sleep, until, login, waitForMail, mailCount, finish, fail, watch } = L;

const ROOT = path.join(import.meta.dirname, "..");
const RECEIVER_PORT = 4310;
const STANDIN_PORT = Number(process.env.E2E_STANDIN_PORT || 4311);
const RECEIVER = `http://127.0.0.1:${RECEIVER_PORT}`;
const GOOD_KEY = "re_walkthrough_key_0123456789";
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

// ---- the stand-ins ---------------------------------------------------------------

/** Everything the "n8n" receiver was sent. `plan[path]` holds the statuses to answer with next; after that, 200. */
const received = [];
const plan = {};
const receiver = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const status = plan[req.url]?.length ? plan[req.url].shift() : 200;
    received.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString("utf8"), status });
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: status < 300 }));
  });
});
/** Plays the email provider: it knows one key. */
const standin = http.createServer((req, res) => {
  const ok = req.headers.authorization === `Bearer ${GOOD_KEY}`;
  res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
  res.end(JSON.stringify(ok ? { data: [] } : { name: "validation_error", message: "API key is invalid" }));
});

/** A receiver's check, written from the API reference and not from the app's code. */
function signatureIsValid(secret, rawBody, header, toleranceSeconds = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex");
  return expected.length === (parts.v1 || "").length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}
const arrivals = (pathname, type) => received.filter((r) => r.path === pathname && (!type || r.headers["x-tde-event"] === type));
const waitForArrival = (pathname, type, { after = 0, timeout = 20000 } = {}) => until(() => arrivals(pathname, type)[after], { timeout });

// ---- small helpers ------------------------------------------------------------------

async function api(token, pathname, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.body && !headers["content-type"]) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}/api/v1${pathname}`, { ...init, headers });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: Object.fromEntries(res.headers.entries()) };
}

const go = async (page, url) => {
  await page.goto(BASE + url);
  await page.waitForLoadState("networkidle");
};
/** The box around a form, found by its heading. */
const box = (page, heading) => page.locator("div.rounded-xl, section.rounded-xl", { has: page.getByRole("heading", { name: heading, exact: true }) }).first();
const secretIn = async (scope) => {
  const input = scope.locator("[data-secret] input");
  await input.waitFor({ timeout: 10000 });
  return input.inputValue();
};

async function makeToken(page, { name, role, scopes }) {
  await go(page, "/admin/api");
  const form = box(page, "New service token");
  await form.getByLabel("What it is for").fill(name);
  await form.getByLabel("Acts as the role").selectOption({ label: role });
  await form.getByLabel("Stops working").selectOption("30");
  for (const scope of scopes) await form.locator(`input[name="scopes"][value="${scope}"]`).check();
  await form.getByRole("button", { name: "Create token" }).click();
  return secretIn(form);
}

/** Opens the builder for a new automation and fills in its name. */
async function newAutomation(page, name) {
  await go(page, "/admin/automations/new");
  const b = page.locator("[data-builder]");
  await b.getByLabel("Automation name").fill(name);
  return b;
}
async function addStep(b, kind) {
  const picker = b.locator("select").filter({ has: b.page().locator('option[value="start_automation"]') });
  await picker.selectOption(kind);
  await b.getByRole("button", { name: "Add step" }).click();
  return b.locator(`[data-step="${kind}"]`).last();
}
async function createAndSwitchOn(page, b, name) {
  await b.getByRole("button", { name: "Create automation" }).click();
  await page.waitForURL(/\/admin\/automations\/[0-9a-f-]{36}/, { timeout: 15000 });
  await page.waitForLoadState("networkidle");
  const id = new URL(page.url()).pathname.split("/").pop();
  await page.getByRole("switch", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: switched off`) }).click();
  await page.getByRole("switch", { name: /switched on/ }).first().waitFor({ timeout: 10000 });
  return id;
}
/** The statuses in an automation's run log, newest first, after a reload. */
async function runs(page, id) {
  await go(page, `/admin/automations/${id}`);
  return page.locator("[data-run-log] > li").evaluateAll((items) => items.map((li) => ({ status: li.getAttribute("data-run-status"), text: li.textContent || "" })));
}
const waitForRun = (page, id, test, timeout = 30000) => until(async () => (await runs(page, id)).find(test), { timeout, every: 1500 });

const workerEnv = { ...process.env, NODE_ENV: "production", DATABASE_URL, APP_SECRET, APP_URL: BASE, EMAIL_PROVIDER: "file", MAIL_DIR, WEBHOOK_ALLOW_PRIVATE_HOSTS: "true" };
const workerOnce = (job) => spawnSync("npx", ["tsx", "scripts/worker.ts", "--once", job], { cwd: ROOT, env: workerEnv, encoding: "utf8" });

// ---- the walkthrough --------------------------------------------------------------

async function main() {
  await new Promise((resolve) => receiver.listen(RECEIVER_PORT, "127.0.0.1", resolve));
  await new Promise((resolve) => standin.listen(STANDIN_PORT, "127.0.0.1", resolve));
  const browser = await chromium.launch();
  const errors = [];
  const priya = await login(browser, "priya@example.com");
  watch(priya, "admin", errors);
  const owner = await login(browser, "owner@example.com");
  watch(owner, "owner", errors);

  // Tokens used to look things up and to drive the API checks further down.
  const ownerToken = await makeToken(owner, { name: "Walkthrough: everything", role: "Admin", scopes: ["projects:write", "sales:write", "clients:read", "finance:read", "people:read", "events:read"] });
  const projects = (await api(ownerToken, "/projects")).json.data;
  const web = projects.find((p) => p.key === "WEB");
  const webTasks = (await api(ownerToken, `/projects/${web.id}/tasks?done=false`)).json.data;

  // ===================================================================================
  section('1. Admin builds "task overdue -> notify lead" with no code, and it runs');

  await go(priya, `/projects/${web.id}/settings`);
  await priya.getByLabel("Project lead", { exact: true }).selectOption({ label: "Aisha Bello" });
  await priya.getByRole("button", { name: "Save project" }).click();
  check("a project can be given a lead", await seen(priya.locator(".alert-ok", { hasText: /saved/i })));

  // An open task that fell due yesterday, by the workspace's clock (the seed uses Asia/Karachi).
  const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(Date.now() - 86_400_000));
  const victim = webTasks[0];
  const dated = await api(ownerToken, `/tasks/${victim.id}`, { method: "PATCH", body: JSON.stringify({ due_date: yesterday }) });
  check("the task under test is open and was due yesterday", dated.status === 200 && dated.json.data.due_date === yesterday && dated.json.data.done === false, dated.text.slice(0, 200));

  const overdueName = "Task overdue: notify the lead";
  let b = await newAutomation(priya, overdueName);
  check("the builder opens on a date trigger for tasks", (await b.getByLabel("This automation starts when").inputValue()) === "date_reached" && (await b.getByLabel("Kind of record").inputValue()) === "task");
  await b.getByLabel("Date", { exact: true }).selectOption("due_date");
  await b.getByLabel("Number of days").fill("1");
  await b.getByLabel("Before, on or after the date").selectOption("after");
  await b.getByLabel("At what time").fill("00:00");
  await b.getByRole("button", { name: "Add a condition" }).click();
  await b.getByLabel("Condition 1: field").selectOption("task.done");
  await b.getByLabel("Condition 1: comparison").selectOption("equals");
  await b.getByLabel("Condition 1: value").selectOption("no");
  const notify = await addStep(b, "notify");
  await notify.getByLabel("Who to notify").selectOption("project_lead");
  await notify.getByLabel("Insert a field into Notification").selectOption("task.ref");
  const message = notify.getByLabel("Notification", { exact: true });
  check("a merge field is inserted from a menu, not typed", (await message.inputValue()) === "{{task.ref}}");
  await message.fill("{{task.ref}} {{task.titel}} is overdue.");
  await b.getByRole("button", { name: "Create automation" }).click();
  check("a mistyped merge field is refused on saving, with the step named", await seen(priya.getByText(/Step 1: \{\{task\.titel\}\} is not a field this trigger can fill in/)), (await priya.locator("main").innerText()).slice(-300));
  check("(nothing was created by the refused save)", /\/admin\/automations\/new$/.test(new URL(priya.url()).pathname));
  await message.fill("{{task.ref}} {{task.title}} is overdue. It was due {{task.due_date}}.");
  const summary = await b.locator("[data-summary]").innerText();
  check("the builder says in words what it will do", /1 day after a task's due date, at 00:00, if Task: Done is "no"\. Then: notify people\./.test(summary), summary);
  await shot(priya, "07-builder-task-overdue");
  const overdueId = await createAndSwitchOn(priya, b, overdueName);
  check("the automation is created switched off, then switched on by the admin", true);

  // The worker checks date triggers about once a minute. Nothing here pokes it.
  const ran = await waitForRun(priya, overdueId, (r) => r.status === "succeeded" && r.text.includes(victim.ref), 100000);
  check("the worker ran it by itself for the overdue task", Boolean(ran), JSON.stringify(await runs(priya, overdueId)).slice(0, 300));
  check("the run log names the trigger, the task and who was told", Boolean(ran) && /1 day after a task's due date/.test(ran.text) && /Notified Aisha Bello\./.test(ran.text), ran?.text.slice(0, 300));
  await shot(priya, "07-run-log-success");

  const aisha = await login(browser, "aisha@example.com");
  watch(aisha, "delivery member", errors);
  await go(aisha, "/inbox");
  const expected = `${victim.ref} ${victim.title} is overdue. It was due`;
  check("the project lead finds the notification in her inbox, merge fields filled in", await seen(aisha.getByText(expected, { exact: false })), (await aisha.locator("main").innerText()).slice(0, 300));
  check("no braces reached the reader", !(await aisha.locator("main").innerText()).includes("{{"));

  const before = (await runs(priya, overdueId)).length;
  const once = workerOnce("automations");
  check("the worker's one-off command runs", once.status === 0, (once.stderr || once.stdout || "").slice(-300));
  check("a second pass on the same day does not notify twice", (await runs(priya, overdueId)).length === before, `${before} runs before`);
  const done = await api(ownerToken, `/tasks/${victim.id}`, { method: "PATCH", body: JSON.stringify({ status: "Done" }) });
  check("(the task is then finished through the API)", done.status === 200 && done.json.data.done === true, done.text.slice(0, 200));

  // ===================================================================================
  section("2. An outgoing webhook reaches n8n with a valid signature");

  await go(priya, "/admin/api");
  let form = box(priya, "New endpoint");
  await form.getByLabel("Name", { exact: true }).fill("n8n");
  await form.getByLabel("Address to send to").fill("not a url");
  await form.getByRole("button", { name: "Add endpoint" }).click();
  check("an address that is not a web address is refused", await seen(form.locator(".alert-error", { hasText: /full web address|https/ })));
  await form.getByLabel("Address to send to").fill(`${RECEIVER}/webhook/tde`);
  for (const type of ["task.updated", "lead.created"]) await form.locator(`input[name="events"][value="${type}"]`).check();
  await form.getByRole("button", { name: "Add endpoint" }).click();
  const signingSecret = await secretIn(form);
  check("the signing secret is shown once, when the endpoint is made", /^whsec_[A-Za-z0-9_-]{32}$/.test(signingSecret), signingSecret.slice(0, 8));
  // A fresh load: after a click, the page just left stays in the document, hidden, with the secret still on it.
  const endpointUrl = BASE + (await priya.locator('[data-endpoint="n8n"] a').first().getAttribute("href"));
  await priya.goto(endpointUrl);
  await priya.waitForLoadState("networkidle");
  check("the secret is not on the endpoint's page afterwards", !(await priya.content()).includes(signingSecret));

  await priya.getByRole("button", { name: "Send a test event" }).click();
  check("a test event is answered by the receiver", await seen(priya.getByRole("status").filter({ hasText: "The endpoint answered 200" })));
  const ping = await waitForArrival("/webhook/tde", "test.ping");
  check("the test event arrives with a valid signature", Boolean(ping) && signatureIsValid(signingSecret, ping.body, ping.headers["x-tde-signature"]), JSON.stringify(ping?.headers).slice(0, 200));

  // A real event: change a task's priority through the screens' own code path (the API uses the same operation).
  const subject = webTasks[1];
  const changed = await api(ownerToken, `/tasks/${subject.id}`, { method: "PATCH", body: JSON.stringify({ priority: subject.priority === "urgent" ? "high" : "urgent" }) });
  check("(a task is changed)", changed.status === 200);
  const update = await waitForArrival("/webhook/tde", "task.updated");
  const updateBody = update ? JSON.parse(update.body) : {};
  check("the change reaches the receiver within seconds, by itself", Boolean(update));
  check("its signature is valid", Boolean(update) && signatureIsValid(signingSecret, update.body, update.headers["x-tde-signature"]));
  check("the signature fails for a changed body, a wrong secret and an old timestamp", Boolean(update) && !signatureIsValid(signingSecret, `${update.body} `, update.headers["x-tde-signature"]) && !signatureIsValid("whsec_wrong", update.body, update.headers["x-tde-signature"]) && !signatureIsValid(signingSecret, update.body, update.headers["x-tde-signature"], -1));
  check("the body says what changed and carries the record", updateBody.type === "task.updated" && updateBody.record_id === subject.id && updateBody.changes?.priority?.from === subject.priority && updateBody.record?.task?.ref === subject.ref && updateBody.record?.project?.key === "WEB", update?.body.slice(0, 300));
  check("the event and delivery ids are in the headers", update?.headers["x-tde-event"] === "task.updated" && /^[0-9a-f-]{36}$/.test(update?.headers["x-tde-delivery"] || ""));
  check("amounts are left out by default: the project's agreed fee is not in what was sent", Boolean(update) && !("contract_value" in (updateBody.record?.project || {})) && !/contract_value|12000/.test(update.body), update?.body.slice(0, 200));

  form = priya.locator("section", { has: priya.getByRole("heading", { name: "Settings", exact: true }) });
  await form.locator('input[name="includeMoney"]').check();
  await form.getByRole("button", { name: "Save changes" }).click();
  check("an endpoint can be set to receive amounts", await seen(form.locator(".alert-ok", { hasText: "Saved" })));
  await api(ownerToken, `/tasks/${subject.id}`, { method: "PATCH", body: JSON.stringify({ priority: subject.priority }) });
  const withMoney = await waitForArrival("/webhook/tde", "task.updated", { after: 1 });
  check("with amounts switched on, the agreed fee is sent as a decimal", Boolean(withMoney) && JSON.parse(withMoney.body).record?.project?.contract_value === "12000.00", withMoney?.body.slice(0, 300));
  await form.locator('input[name="includeMoney"]').uncheck();
  await form.getByRole("button", { name: "Save changes" }).click();
  await seen(form.locator(".alert-ok", { hasText: "Saved" }));

  await priya.reload();
  await priya.waitForLoadState("networkidle");
  const delivered = await priya.locator('[data-deliveries] tr[data-delivery-status="delivered"]').count();
  check("each delivery is listed with its answer", delivered >= 3, `${delivered} delivered rows`);
  await shot(priya, "07-endpoint-deliveries");

  // ===================================================================================
  section("3. The incoming webhook from a test form creates a lead");

  await go(priya, "/admin/api");
  form = box(priya, "New incoming webhook");
  await form.getByLabel("Where the data comes from").fill("Website contact form");
  await form.getByRole("button", { name: "Add incoming webhook" }).click();
  await seen(form.locator(".alert-ok", { hasText: "Website contact form" }));
  const hookAddress = await priya.getByLabel("Address of Website contact form").inputValue();
  check("the source gets its own long, random address", /\/api\/hooks\/whk_[A-Za-z0-9_-]{32}$/.test(hookAddress), hookAddress.replace(/whk_.*/, "whk_…"));

  const leadFlow = "Website form: create a lead";
  b = await newAutomation(priya, leadFlow);
  await b.getByLabel("This automation starts when").selectOption("webhook_received");
  await b.getByLabel("Incoming webhook").selectOption({ label: "Website contact form" });
  const makeLead = await addStep(b, "create_lead");
  check("the lead's fields are pre-filled from the incoming data", (await makeLead.getByLabel("Name", { exact: true }).inputValue()) === "{{payload.name}}" && (await makeLead.getByLabel("Email", { exact: true }).inputValue()) === "{{payload.email}}");
  await makeLead.getByLabel("Source").fill("Website form");
  const leadFlowId = await createAndSwitchOn(priya, b, leadFlow);

  // The test form posts the way a browser form does: application/x-www-form-urlencoded.
  const posted = await fetch(hookAddress, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ name: "Ada Hart", email: "Ada@Example.com", phone: "+1 555 0199", company: "Hart & Co", message: "We need a new website before March." }).toString(),
  });
  check("the form post is accepted", posted.status === 202, `${posted.status} ${await posted.text()}`);
  const leadRun = await waitForRun(priya, leadFlowId, (r) => r.status === "succeeded");
  check("the automation ran and says it created the lead", Boolean(leadRun) && /Created the lead Ada Hart\./.test(leadRun.text), leadRun?.text.slice(0, 300));
  const leads = (await api(ownerToken, "/leads?status=new")).json.data;
  const ada = leads.find((l) => l.name === "Ada Hart");
  check("the lead exists with what the form sent", Boolean(ada) && ada.email === "ada@example.com" && ada.company === "Hart & Co" && ada.source === "Website form" && /new website before March/.test(ada.message) && ada.phone === "+1 555 0199", JSON.stringify(ada));
  await go(priya, "/sales/leads");
  check("the lead is in the leads list", await seen(priya.getByRole("link", { name: "Ada Hart" })));
  await shot(priya, "07-lead-from-webhook");
  const leadEvent = await waitForArrival("/webhook/tde", "lead.created");
  check("and the new lead is announced to n8n in turn, signed", Boolean(leadEvent) && signatureIsValid(signingSecret, leadEvent.body, leadEvent.headers["x-tde-signature"]) && JSON.parse(leadEvent.body).record?.lead?.name === "Ada Hart", leadEvent?.body.slice(0, 200));
  await go(owner, "/admin/audit");
  check("the audit log says which automation made the lead", await seen(owner.getByText(`Automation: ${leadFlow}`).first()));

  const json = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Ben Okafor", email: "ben@example.com" }) });
  check("JSON is accepted too", json.status === 202);
  check("a second lead follows", Boolean(await until(async () => (await api(ownerToken, "/leads?status=new")).json.data.find((l) => l.name === "Ben Okafor"), { timeout: 20000, every: 1000 })));
  const wrong = await fetch(hookAddress.replace(/.{6}$/, "AAAAAA"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("a wrong address is answered as not found", wrong.status === 404);
  const garbage = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json" }, body: "not json" });
  check("a body that cannot be read is refused", garbage.status === 422);
  const huge = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ blob: "x".repeat(300 * 1024) }) });
  check("a body over the size limit is refused", huge.status === 413);
  const viaGet = await fetch(hookAddress);
  check("the address only takes posts", viaGet.status === 405);

  // Signing: once required, an unsigned call is refused and a signed one accepted.
  await go(priya, "/admin/api");
  await priya.goto(BASE + (await priya.locator('[data-source="Website contact form"] a').first().getAttribute("href")));
  await priya.waitForLoadState("networkidle");
  const signBox = priya.locator("section", { has: priya.getByRole("heading", { name: "Signature", exact: true }) });
  await signBox.getByRole("button", { name: "Require a signature" }).click();
  const sourceSecret = await secretIn(signBox);
  const body = JSON.stringify({ name: "Cleo Marsh", email: "cleo@example.com" });
  const unsigned = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json" }, body });
  const badly = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json", "x-signature": crypto.createHmac("sha256", "wrong").update(body).digest("hex") }, body });
  const signed = await fetch(hookAddress, { method: "POST", headers: { "content-type": "application/json", "x-signature": `sha256=${crypto.createHmac("sha256", sourceSecret).update(body).digest("hex")}` }, body });
  check("with signing required, unsigned and wrongly signed calls are refused and a signed one accepted", unsigned.status === 401 && badly.status === 401 && signed.status === 202, `${unsigned.status} ${badly.status} ${signed.status}`);
  await priya.reload();
  await priya.waitForLoadState("networkidle");
  const receipts = await priya.locator("[data-receipts] > li").evaluateAll((items) => items.map((li) => li.getAttribute("data-receipt-status")));
  check("the source's log shows accepted and refused calls", receipts.filter((s) => s === "accepted").length >= 3 && receipts.filter((s) => s === "rejected").length >= 3, receipts.join(","));
  await shot(priya, "07-incoming-log");

  // ===================================================================================
  section("4. The run log shows success and failure, and retry works");

  await go(priya, "/admin/api");
  form = box(priya, "New endpoint");
  await form.getByLabel("Name", { exact: true }).fill("Flaky receiver");
  await form.getByLabel("Address to send to").fill(`${RECEIVER}/flaky`);
  await form.getByRole("button", { name: "Add endpoint" }).click();
  const flakySecret = await secretIn(form);

  const callFlow = "New lead: tell the flaky receiver";
  b = await newAutomation(priya, callFlow);
  await b.getByLabel("This automation starts when").selectOption("record_created");
  await b.getByLabel("Kind of record").selectOption("lead");
  await b.getByRole("button", { name: "Add a condition" }).click();
  await b.getByLabel("Condition 1: field").selectOption("lead.source");
  await b.getByLabel("Condition 1: comparison").selectOption("contains");
  await b.getByLabel("Condition 1: value").fill("retry test");
  const call = await addStep(b, "call_webhook");
  await call.getByLabel("Send to").selectOption({ label: "Flaky receiver" });
  const callFlowId = await createAndSwitchOn(priya, b, callFlow);

  // (a) A failure the request itself causes: answered 400, so it is not tried again by itself.
  plan["/flaky"] = [400];
  const first = await api(ownerToken, "/leads", { method: "POST", body: JSON.stringify({ name: "Dana Reyes", email: "dana@example.com", source: "Retry test A" }) });
  check("(a lead is created through the API)", first.status === 201 && first.json.data.name === "Dana Reyes", first.text.slice(0, 200));
  await go(owner, "/admin/audit");
  check("the audit log names the service token that made it", await seen(owner.locator("tr, li", { hasText: "added the lead Dana Reyes" }).filter({ hasText: "API token: Walkthrough: everything" }).first()));
  const failedRun = await waitForRun(priya, callFlowId, (r) => r.status === "failed" && r.text.includes("Dana Reyes"));
  check("a failed run is shown as failed, with what went wrong", Boolean(failedRun) && /Flaky receiver: The endpoint answered 400\./.test(failedRun.text), failedRun?.text.slice(0, 300));
  check("the log offers a retry from the failed step", await seen(priya.getByRole("button", { name: "Retry from the failed step" })));
  await shot(priya, "07-run-log-failure");
  await go(owner, "/inbox");
  check("people who manage settings are told about the failure", await seen(owner.getByText(`The automation "${callFlow}" failed`, { exact: false })));
  const conditionSkipped = (await runs(priya, callFlowId)).filter((r) => /Ada Hart|Ben Okafor|Cleo Marsh/.test(r.text)).length;
  check("leads that do not meet the condition started no run", conditionSkipped === 0);

  const attemptsBefore = arrivals("/flaky").length;
  await go(priya, `/admin/automations/${callFlowId}`);
  await priya.getByRole("button", { name: "Retry from the failed step" }).click();
  check("the retry is written into the run's log straight away", await seen(priya.getByText("asked for a retry. Carrying on from step 1.", { exact: false })));
  const retried = await waitForRun(priya, callFlowId, (r) => r.status === "succeeded" && r.text.includes("Dana Reyes"));
  check("after the retry the same run succeeds", Boolean(retried) && /asked for a retry\. Carrying on from step 1\./.test(retried.text) && /Sent to Flaky receiver, which answered 200\./.test(retried.text), retried?.text.slice(0, 400));
  const flakyCalls = arrivals("/flaky");
  check("the retry sent the same delivery again, signed afresh", flakyCalls.length === attemptsBefore + 1 && flakyCalls.at(-1).headers["x-tde-delivery"] === flakyCalls.at(-2).headers["x-tde-delivery"] && flakyCalls.at(-1).body === flakyCalls.at(-2).body && signatureIsValid(flakySecret, flakyCalls.at(-1).body, flakyCalls.at(-1).headers["x-tde-signature"]), `${flakyCalls.length} calls`);
  check("the run log now shows both a failure and a success", (await runs(priya, callFlowId)).some((r) => r.status === "succeeded") && /answered 400/.test(retried?.text || ""));
  await shot(priya, "07-run-log-retried");

  // (b) A failure that may pass: answered 503, so the run tries again by itself after a minute.
  plan["/flaky"] = [503];
  await api(ownerToken, "/leads", { method: "POST", body: JSON.stringify({ name: "Eli Novak", email: "eli@example.com", source: "Retry test B" }) });
  const retrying = await waitForRun(priya, callFlowId, (r) => r.status === "retrying" && r.text.includes("Eli Novak"));
  check("a passing failure is shown as trying again, with when", Boolean(retrying) && /answered 503\. Trying again in 1 minute \(attempt 1 of 5\)/.test(retrying.text), retrying?.text.slice(0, 300));
  const recovered = await waitForRun(priya, callFlowId, (r) => r.status === "succeeded" && r.text.includes("Eli Novak"), 100000);
  check("and succeeds by itself on the next try", Boolean(recovered) && /which answered 200/.test(recovered.text), recovered?.text.slice(0, 300));

  // (c) Outgoing subscriptions retry too, and can be sent again by hand.
  plan["/webhook/tde"] = [500];
  const beforeUpdates = arrivals("/webhook/tde", "task.updated").length;
  await api(ownerToken, `/tasks/${subject.id}`, { method: "PATCH", body: JSON.stringify({ title: `${subject.title} (checked)` }) });
  await waitForArrival("/webhook/tde", "task.updated", { after: beforeUpdates });
  await priya.goto(endpointUrl);
  await priya.waitForLoadState("networkidle");
  const pending = priya.locator('[data-deliveries] tr[data-delivery-status="pending"]').first();
  check("a delivery the receiver refused with 500 is kept and marked for another try", (await seen(pending)) && /500/.test(await pending.innerText()), (await priya.locator("[data-deliveries]").innerText()).slice(0, 300));
  const again = await waitForArrival("/webhook/tde", "task.updated", { after: beforeUpdates + 1, timeout: 100000 });
  check("it is delivered on the next try, with the same delivery id", Boolean(again) && again.status === 200 && again.headers["x-tde-delivery"] === arrivals("/webhook/tde", "task.updated")[beforeUpdates].headers["x-tde-delivery"]);

  // Loop protection: two automations that set each other off are stopped, not left to spin.
  const mk = async (name, field, target, value) => {
    const builder = await newAutomation(priya, name);
    await builder.getByLabel("This automation starts when").selectOption("field_changed");
    await builder.getByLabel("Kind of record").selectOption("task");
    await builder.getByLabel("Field", { exact: true }).selectOption(field);
    const step = await addStep(builder, "update_field");
    await step.getByLabel("Field on the task").selectOption(`task.${target}`);
    await step.getByLabel("Set it to", { exact: true }).fill(value);
    return createAndSwitchOn(priya, builder, name);
  };
  const pingId = await mk("Loop A: title changes description", "title", "description", "{{task.description}}+");
  const pongId = await mk("Loop B: description changes title", "description", "title", "{{task.title}}!");
  const loopTask = webTasks[2];
  await api(ownerToken, `/tasks/${loopTask.id}`, { method: "PATCH", body: JSON.stringify({ title: "Loop test" }) });
  const stopped = await until(async () => [...(await runs(priya, pingId)), ...(await runs(priya, pongId))].find((r) => r.status === "failed" && /usually means a loop/.test(r.text)), { timeout: 40000, every: 2000 });
  check("a loop between two automations is stopped and reported", Boolean(stopped), JSON.stringify(await runs(priya, pingId)).slice(0, 300));
  await sleep(4000);
  const settledTitle = (await api(ownerToken, `/tasks/${loopTask.id}`)).json.data.title;
  await sleep(4000);
  const laterTitle = (await api(ownerToken, `/tasks/${loopTask.id}`)).json.data.title;
  check("and the task stops changing", settledTitle === laterTitle && /^Loop test!{1,4}$/.test(laterTitle), `${settledTitle} / ${laterTitle}`);
  for (const id of [pingId, pongId]) {
    await go(priya, `/admin/automations/${id}`);
    await priya.getByRole("switch").first().click();
    await priya.getByRole("switch", { name: /switched off/ }).first().waitFor();
  }

  // ===================================================================================
  section("The REST API: tokens, scopes, roles, money, limits");

  const me = await api(ownerToken, "/me");
  check("a token can ask who it is", me.status === 200 && me.json.data.token.kind === "service" && me.json.data.role === "Admin" && me.json.data.acting_as === null && me.json.data.allowed.projects.actions.includes("create"), me.text.slice(0, 300));
  check("its powers never include what the API does not offer", !("settings" in me.json.data.allowed) && !("pay" in me.json.data.allowed) && !("audit" in me.json.data.allowed));
  check("answers carry rate-limit headers", me.headers["x-ratelimit-limit"] === "100" && Number(me.headers["x-ratelimit-remaining"]) >= 0);
  check("no token, a made-up token and a malformed header are all refused", (await api(null, "/me")).status === 401 && (await api(`tde_svc_${"A".repeat(43)}`, "/me")).status === 401 && (await api("nonsense", "/projects")).status === 401);

  const webFull = await api(ownerToken, `/projects/${web.id}`);
  check("an Admin token receives the project's agreed fee", webFull.status === 200 && webFull.json.data.contract_value === "12000.00" && webFull.json.data.lead_id !== null, webFull.text.slice(0, 300));

  const memberToken = await makeToken(owner, { name: "Walkthrough: delivery member", role: "Delivery member", scopes: ["projects:write", "sales:read", "clients:read", "finance:read", "events:read"] });
  const webPlain = await api(memberToken, `/projects/${web.id}`);
  check("a Delivery member token gets the same project with no money keys at all", webPlain.status === 200 && webPlain.json.data.name === web.name && !("contract_value" in webPlain.json.data) && !("hourly_rate" in webPlain.json.data) && !/12000|contract_value|hourly_rate/.test(webPlain.text), webPlain.text.slice(0, 300));
  const memberDeals = await api(memberToken, "/deals");
  const memberInvoices = await api(memberToken, "/invoices");
  check("scopes cannot add what the role lacks: deals and invoices stay closed to it", memberDeals.status === 403 && memberInvoices.status === 403 && /role behind this token/.test(memberDeals.json.error.message), `${memberDeals.status} ${memberInvoices.status}`);
  const made = await api(memberToken, `/projects/${web.id}/tasks`, { method: "POST", body: JSON.stringify({ title: "Made through the API", due_date: "2027-01-15", priority: "high", status: "In progress" }) });
  check("it creates a task where its role and scope allow", made.status === 201 && made.json.data.title === "Made through the API" && made.json.data.status === "In progress" && made.json.data.due_date === "2027-01-15" && /^WEB-\d+$/.test(made.json.data.ref), made.text.slice(0, 300));
  const bad = await api(memberToken, `/projects/${web.id}/tasks`, { method: "POST", body: JSON.stringify({ title: "", due_date: "tomorrow" }) });
  check("a bad body is refused with a reason", bad.status === 422 && bad.json.error.code === "invalid");
  check("unknown and malformed ids are answered as not found", (await api(memberToken, "/tasks/00000000-0000-4000-8000-000000000000")).status === 404 && (await api(memberToken, "/tasks/1%20or%201=1")).status === 404);

  const readOnly = await makeToken(owner, { name: "Walkthrough: read-only sales", role: "Sales rep", scopes: ["sales:read"] });
  const deals = await api(readOnly, "/deals?limit=2");
  check("a read-only Sales rep token lists deals, a page at a time", deals.status === 200 && deals.json.data.length === 2 && typeof deals.json.next_cursor === "string", deals.text.slice(0, 200));
  const page2 = await api(readOnly, `/deals?limit=2&cursor=${deals.json.next_cursor}`);
  check("the cursor gives the next page", page2.status === 200 && page2.json.data.length >= 1 && page2.json.data[0].id !== deals.json.data[0].id);
  const noWrite = await api(readOnly, "/leads", { method: "POST", body: JSON.stringify({ name: "Should not exist" }) });
  const noProjects = await api(readOnly, "/projects");
  check("it cannot write, and cannot read outside its scope", noWrite.status === 403 && /sales:write/.test(noWrite.json.error.message) && noProjects.status === 403 && /projects:read/.test(noProjects.json.error.message), `${noWrite.status} ${noProjects.status}`);
  check("nothing was created by the refused call", !(await api(ownerToken, "/leads")).json.data.some((l) => l.name === "Should not exist"));

  const feed = await api(memberToken, "/events?limit=200");
  const types = new Set(feed.json.data.map((e) => e.type));
  check("the event feed shows a Delivery member task events and no sales or finance ones", feed.status === 200 && types.has("task.updated") && ![...types].some((t) => /^(lead|deal|invoice|payment|contact|webhook)\./.test(t)), [...types].join(","));
  const fullFeed = await api(ownerToken, "/events?limit=200");
  check("an Admin token sees lead events in the same feed, in order", fullFeed.json.data.some((e) => e.type === "lead.created") && fullFeed.json.data.every((e, i, all) => i === 0 || e.sequence > all[i - 1].sequence));
  const after = await api(ownerToken, `/events?after=${fullFeed.json.last_sequence}`);
  check("asking after the last sequence returns only what is new", after.status === 200 && after.json.data.length === 0 && after.json.more === false);

  // Personal token: acts as its owner, follows the owner's role, and can be revoked by an admin.
  const tomas = await login(browser, "tomas@example.com");
  watch(tomas, "sales rep", errors);
  await go(tomas, "/account/api-tokens");
  await tomas.getByLabel("What it is for").fill("Tomas's script");
  for (const scope of ["sales:read", "sales:write", "finance:read", "projects:read"]) await tomas.locator(`input[name="scopes"][value="${scope}"]`).check();
  await tomas.getByRole("button", { name: "Create token" }).click();
  const personal = await secretIn(tomas.locator("main, body").first());
  check("a team member makes a personal token under their account", /^tde_pat_/.test(personal));
  const asTomas = await api(personal, "/me");
  check("it acts as that person, within their role", asTomas.status === 200 && asTomas.json.data.acting_as?.name === "Tomas Lind" && asTomas.json.data.role === "Sales rep" && !("invoices" in asTomas.json.data.allowed), asTomas.text.slice(0, 300));
  check("ticking a scope did not open invoices to a Sales rep", (await api(personal, "/invoices")).status === 403);
  const byTomas = await api(personal, "/leads", { method: "POST", body: JSON.stringify({ name: "Faye Lin", email: "faye@example.com" }) });
  check("what it creates is recorded against the person", byTomas.status === 201);
  await go(owner, "/admin/audit");
  check("the audit log names the person behind a personal token", await seen(owner.locator("tr, li", { hasText: "added the lead Faye Lin" }).filter({ hasText: "Tomas Lind" }).first()));
  await go(owner, "/admin/api");
  check("admins see everyone's personal tokens, never the token itself", (await seen(owner.locator('[data-token="Tomas\'s script"]'))) && !(await owner.content()).includes(personal));
  await owner.locator('[data-token="Tomas\'s script"]').getByRole("button", { name: "Revoke" }).click();
  await owner.locator('[data-token="Tomas\'s script"]').getByRole("button", { name: "Confirm revoke" }).click();
  await seen(owner.locator('[data-token="Tomas\'s script"]', { hasText: "Revoked" }));
  check("a revoked token stops working at once", (await api(personal, "/me")).status === 401);

  // Rate limit: 100 a minute in the walkthrough. 210 calls must cross it whichever minute they fall in.
  const limited = await makeToken(owner, { name: "Walkthrough: rate limit", role: "Delivery member", scopes: ["projects:read"] });
  const statuses = [];
  let retryAfter = null;
  for (let i = 0; i < 210; i++) {
    const r = await api(limited, "/me");
    statuses.push(r.status);
    if (r.status === 429) retryAfter = r.headers["retry-after"];
  }
  check("past the limit, calls are refused with 429 and a Retry-After", statuses.includes(429) && statuses.includes(200) && Number(retryAfter) >= 1 && Number(retryAfter) <= 60, `${statuses.filter((s) => s === 429).length} refused, retry-after ${retryAfter}`);
  check("one token's limit does not touch another's", (await api(memberToken, "/me")).status === 200);

  // ===================================================================================
  section("Who may do what with automations");

  check("a Delivery member has no Automations page and no link to it", (await aisha.goto(BASE + "/admin/automations").then(() => notFound(aisha))) && (await aisha.locator('aside a[href="/admin/automations"]').count()) === 0);
  await go(owner, "/admin/team");
  await owner.getByLabel("Role of Tomas Lind").selectOption({ label: "Sales lead" });
  await owner.waitForTimeout(400);
  await owner.locator('select[aria-label="Role of Tomas Lind"]:not([disabled])').waitFor();
  // A lead's role may require two-factor sign-in; if it does, set it up before carrying on.
  await tomas.goto(BASE + "/");
  await L.settled(tomas);
  if (new URL(tomas.url()).pathname === "/account/two-factor") await L.setUpTwoFactor(tomas, "tomas@example.com");
  await go(tomas, "/admin/automations");
  const visible = await tomas.locator("[data-automation]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-automation")));
  check("a Sales lead sees only the ready-made Sales automations", visible.length >= 2 && visible.includes("New lead alert") && !visible.includes(overdueName) && !visible.includes(leadFlow) && !visible.includes("Overdue task reminder"), visible.join(" | "));
  check("with no way to build or change one", (await tomas.getByRole("link", { name: "New automation" }).count()) === 0 && (await tomas.goto(BASE + "/admin/automations/new").then(() => notFound(tomas))) && (await tomas.goto(`${BASE}/admin/automations/${overdueId}`).then(() => notFound(tomas))));
  await go(tomas, "/admin/automations");
  await tomas.getByRole("switch", { name: /^New lead alert: switched off/ }).click();
  check("but can switch a ready-made one on", await seen(tomas.getByRole("switch", { name: /^New lead alert: switched on/ })));
  await api(ownerToken, "/leads", { method: "POST", body: JSON.stringify({ name: "Gus Tran", company: "Tran Dental", source: "Referral" }) });
  await go(tomas, "/inbox");
  check("the ready-made alert then reaches the Sales lead", Boolean(await until(async () => { await tomas.reload(); return seen(tomas.getByText("New lead: Gus Tran Tran Dental. Source: Referral.", { exact: false }), 1500); }, { timeout: 20000, every: 500 })));
  check("the API and Integrations pages stay closed to a Sales lead", (await tomas.goto(BASE + "/admin/api").then(() => notFound(tomas))) && (await tomas.goto(BASE + "/admin/integrations").then(() => notFound(tomas))) && (await tomas.goto(BASE + "/admin/templates").then(() => notFound(tomas))));

  // ===================================================================================
  section("Custom fields on every main record");

  await go(priya, "/admin/custom-fields");
  const addField = async (entity, label, type, options) => {
    const f = box(priya, "New field");
    await f.getByLabel("Add it to").selectOption(entity);
    await f.getByLabel("Field name").fill(label);
    await f.getByLabel("Kind").selectOption(type);
    if (options) await f.getByLabel("Choices, separated by commas").fill(options);
    await f.getByRole("button", { name: "Add field" }).click();
    return seen(f.locator(".alert-ok", { hasText: `${label} added` }));
  };
  const addedAll = [
    await addField("client", "Retainer", "money"),
    await addField("client", "Channels", "multi_select", "Email, Social, Search"),
    await addField("client", "Account manager", "person"),
    await addField("project", "Staging site", "url"),
    await addField("task", "QA owner", "person"),
    await addField("task", "Signed-off file", "file"),
    await addField("employee", "T-shirt size", "select", "S, M, L"),
  ];
  check("fields of the new kinds are added to clients, projects, tasks and employees", addedAll.every(Boolean), addedAll.join(","));
  const f = box(priya, "New field");
  await f.getByLabel("Add it to").selectOption("lead");
  await f.getByLabel("Field name").fill("Brief");
  await f.getByLabel("Kind").selectOption("file");
  await f.getByRole("button", { name: "Add field" }).click();
  check("a file field is refused where there are no attachments", await seen(f.locator(".alert-error", { hasText: /no attachments/ })));

  const clients = (await api(ownerToken, "/clients")).json.data;
  const maple = clients.find((c) => c.name === "Maple Dental Studio");
  await go(priya, `/clients/${maple.id}`);
  let card = priya.locator('[data-custom-fields="client"]');
  await card.locator("summary").click();
  await card.getByLabel("Retainer").fill("1,500.00");
  await card.getByLabel("Email", { exact: true }).check();
  await card.getByLabel("Search", { exact: true }).check();
  await card.getByLabel("Account manager").selectOption({ label: "Priya Raman" });
  await card.getByRole("button", { name: "Save", exact: true }).click();
  check("an admin fills in a client's custom fields", await seen(card.locator(".alert-ok", { hasText: "Saved" })));
  await go(priya, `/clients/${maple.id}`);
  const shown = await priya.locator('[data-custom-fields="client"] dl').innerText();
  check("money, multi-select and person values are shown as people read them", /\$1,500/.test(shown) && /Email, Search/.test(shown) && /Priya Raman/.test(shown), shown);
  await shot(priya, "07-client-custom-fields");

  await aisha.goto(`${BASE}/clients/${maple.id}`);
  await aisha.waitForLoadState("networkidle");
  const aishaHtml = await aisha.content();
  check("a role without money sight gets the other fields but not the money one: not its label, not its value", /Channels/.test(aishaHtml) && /Email, Search/.test(aishaHtml) && !/Retainer/.test(aishaHtml) && !/1,500/.test(aishaHtml));
  const viaAdmin = (await api(ownerToken, `/clients/${maple.id}`)).json.data.custom_fields;
  const viaMember = (await api(memberToken, `/clients/${maple.id}`)).json.data.custom_fields;
  check("the API follows the same rule", viaAdmin.Retainer === "1500.00" && viaAdmin.Channels.join() === "Email,Search" && !("Retainer" in viaMember) && viaMember.Channels.join() === "Email,Search", JSON.stringify([viaAdmin, viaMember]));

  await go(priya, `/projects/${web.id}/settings`);
  card = priya.locator('[data-custom-fields="project"]');
  await card.locator("summary").click();
  await card.getByLabel("Staging site").fill("javascript:alert(1)");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  check("a link field refuses what is not a web address", await seen(card.locator(".alert-error", { hasText: /web address/ })));
  await card.getByLabel("Staging site").fill("https://staging.mapledental.example");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  check("and saves one that is", await seen(card.locator(".alert-ok", { hasText: "Saved" })));

  await go(priya, `/projects/${web.id}?task=${made.json.data.id}`);
  card = priya.locator('[data-custom-fields="task"]');
  await card.locator("summary").click();
  await card.getByLabel("QA owner").selectOption({ label: "Aisha Bello" });
  await card.getByRole("button", { name: "Save", exact: true }).click();
  check("a task's custom field is set in the task panel", await seen(card.locator(".alert-ok", { hasText: "Saved" })));
  const taskApi = (await api(memberToken, `/tasks/${made.json.data.id}`)).json.data;
  check("and comes back from the API under its label", typeof taskApi.custom_fields?.["QA owner"] === "string", JSON.stringify(taskApi.custom_fields));

  // ===================================================================================
  section("Templates with merge fields");

  await go(priya, "/admin/templates");
  let nt = box(priya, "New template");
  await nt.getByLabel("Kind").selectOption("email");
  await nt.getByLabel("Template name").fill("Thanks for getting in touch");
  await nt.getByRole("button", { name: "Create template" }).click();
  await priya.waitForURL(/\/admin\/templates\/[0-9a-f-]{36}/);
  await priya.waitForLoadState("networkidle");
  const emailTemplateUrl = priya.url();
  await priya.getByLabel("Subject").fill("Thanks, {{lead.name}}");
  await priya.getByLabel("Message", { exact: true }).fill("Hello {{lead.name}},\n\nThank you for writing to {{workspace.name}} about {{lead.company}}. We will reply within one working day.\n\n{{lead.nickname}}");
  await priya.getByRole("button", { name: "Save template" }).click();
  await seen(priya.locator(".alert-ok", { hasText: "Saved" }));
  await priya.goto(emailTemplateUrl);
  await priya.waitForLoadState("networkidle");
  const preview = await priya.locator("[data-template-preview]").innerText();
  check("the preview fills merge fields with sample records", /Thanks, Ada Hart/.test(preview) && /Thank you for writing to .+ about Hart & Co\./.test(preview) && !preview.includes("{{"), preview.slice(0, 200));
  check("and warns about a merge field that does not exist", await seen(priya.locator(".alert-error", { hasText: "{{lead.nickname}}" })));
  await priya.getByLabel("Message", { exact: true }).fill("Hello {{lead.name}},\n\nThank you for writing to {{workspace.name}} about {{lead.company}}. We will reply within one working day.");
  await priya.getByRole("button", { name: "Save template" }).click();
  await seen(priya.locator(".alert-ok", { hasText: "Saved" }));

  const mailFlow = "New lead: thank them by email";
  b = await newAutomation(priya, mailFlow);
  await b.getByLabel("This automation starts when").selectOption("record_created");
  await b.getByLabel("Kind of record").selectOption("lead");
  await b.getByRole("button", { name: "Add a condition" }).click();
  await b.getByLabel("Condition 1: field").selectOption("lead.email");
  await b.getByLabel("Condition 1: comparison").selectOption("is_not_empty");
  const mailStep = await addStep(b, "send_email");
  await mailStep.getByLabel("Send to").selectOption("record");
  await mailStep.getByLabel("What to send").selectOption({ label: "Template: Thanks for getting in touch" });
  const mailFlowId = await createAndSwitchOn(priya, b, mailFlow);
  const mailsBefore = mailCount();
  await api(ownerToken, "/leads", { method: "POST", body: JSON.stringify({ name: "Hana Ito", email: "hana@example.com", company: "Ito Studio" }) });
  const mail = await waitForMail("hana@example.com", /Thanks, Hana Ito/, { after: mailsBefore });
  check("an automation emails a lead from the template, merge fields filled in", Boolean(mail) && /Thank you for writing to .+ about Ito Studio\./.test(mail.text) && !mail.text.includes("{{"), mail?.text.slice(0, 200));
  const mailRun = await waitForRun(priya, mailFlowId, (r) => r.status === "succeeded" && r.text.includes("Hana Ito"));
  check("and logs who it was queued to", Boolean(mailRun) && /Queued an email to hana@example\.com\./.test(mailRun.text));

  await go(priya, "/admin/templates");
  nt = box(priya, "New template");
  await nt.getByLabel("Kind").selectOption("task_list");
  await nt.getByLabel("Template name").fill("Launch checks");
  await nt.getByRole("button", { name: "Create template" }).click();
  await priya.waitForURL(/\/admin\/templates\/[0-9a-f-]{36}/);
  await priya.waitForLoadState("networkidle");
  for (const [i, [title, days]] of [["Proofread every page of {{project.name}}", "2"], ["Test the forms for {{client.name}}", "5"]].entries()) {
    await priya.getByRole("button", { name: "Add a task" }).click();
    await priya.getByLabel(`Name of task ${i + 1}`).fill(title);
    await priya.getByLabel("Due in days").nth(i).fill(days);
  }
  await priya.getByRole("button", { name: "Save template" }).click();
  check("a task list template is saved with its rows", await seen(priya.locator(".alert-ok", { hasText: "Saved" })));
  await go(priya, `/projects/${web.id}/settings`);
  const tft = priya.locator("section", { has: priya.getByRole("heading", { name: "Add tasks from a template" }) });
  await tft.getByLabel("Task list template").selectOption({ label: "Launch checks (2 tasks)" });
  await tft.getByRole("button", { name: "Add these tasks" }).click();
  check("its tasks are added to a project", await seen(tft.locator(".alert-ok", { hasText: /Added 2 tasks from "Launch checks": WEB-\d+, WEB-\d+\./ })));
  const fromTemplate = (await api(ownerToken, `/projects/${web.id}/tasks`)).json.data.filter((t) => /Proofread every page of|Test the forms for/.test(t.title));
  const inDays = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(Date.now() + n * 86_400_000));
  check("with merge fields filled in and due dates counted from today", fromTemplate.length === 2 && fromTemplate.some((t) => t.title === `Proofread every page of ${web.name}` && t.due_date === inDays(2)) && fromTemplate.some((t) => t.title === "Test the forms for Maple Dental Studio" && t.due_date === inDays(5)), JSON.stringify(fromTemplate.map((t) => [t.title, t.due_date])));

  await go(priya, "/admin/templates");
  nt = box(priya, "New template");
  await nt.getByLabel("Kind").selectOption("project");
  await nt.getByLabel("Template name").fill("Small website");
  await nt.getByRole("button", { name: "Create template" }).click();
  await priya.waitForURL(/\/admin\/templates\/[0-9a-f-]{36}/);
  await priya.waitForLoadState("networkidle");
  await priya.getByLabel("Lists, separated by commas").fill("Design, Build");
  await priya.getByRole("button", { name: "Add a task" }).click();
  await priya.getByLabel("Name of task 1").fill("Wireframes for {{client.name}}");
  await priya.getByLabel("Due in days").first().fill("7");
  await priya.locator("[data-template-row] select").first().selectOption("Design");
  await priya.getByRole("button", { name: "Save template" }).click();
  await seen(priya.locator(".alert-ok", { hasText: "Saved" }));
  await go(priya, "/projects");
  const create = priya.locator("details", { hasText: "Create a project" });
  if (!(await create.getAttribute("open"))) await create.locator("summary").click();
  await create.getByLabel("Project name").fill("Template trial");
  await create.getByLabel("Key").fill("TPL");
  await create.getByLabel("Client").selectOption({ label: "Maple Dental Studio" });
  await create.getByLabel("Start from a template").selectOption({ label: "Small website" });
  await create.getByRole("button", { name: "Create project" }).click();
  await priya.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const tplId = new URL(priya.url()).pathname.split("/").pop();
  const tplTasks = (await api(ownerToken, `/projects/${tplId}/tasks`)).json.data;
  check("a project made from a project template starts with its dated task", tplTasks.length === 1 && tplTasks[0].title === "Wireframes for Maple Dental Studio" && tplTasks[0].due_date === inDays(7) && tplTasks[0].ref === "TPL-1", JSON.stringify(tplTasks));

  // ===================================================================================
  section("The Integrations page");

  await go(priya, "/admin/integrations");
  const count = await priya.locator("[data-integration]").count();
  check("every service in the specification is listed with how it connects", count >= 24 && (await seen(priya.locator('[data-integration="stripe"]', { hasText: "Not built yet" }))) && (await seen(priya.locator('[data-integration="stripe"]', { hasText: "Milestone 10" }))), `${count} listed`);
  const resend = priya.locator('[data-integration="resend"]');
  check("email delivery says the server is in test mode here", await seen(resend.getByText("Test mode on the server")));
  await resend.getByLabel("API key for Resend").fill("sk_not_a_resend_key");
  await resend.getByRole("button", { name: "Connect" }).click();
  check("a key of the wrong shape is refused before it is sent anywhere", await seen(resend.locator(".alert-error", { hasText: 're_' })));
  await resend.getByLabel("API key for Resend").fill("re_wrong_key_0123456789");
  await resend.getByRole("button", { name: "Connect" }).click();
  check("a key the provider refuses is not stored", (await seen(resend.locator(".alert-error", { hasText: "refused the key" }))) && (await resend.locator("[data-connection-status]").count()) === 0);
  await resend.getByLabel("API key for Resend").fill(GOOD_KEY);
  await resend.getByRole("button", { name: "Connect" }).click();
  check("a key the provider accepts connects the service", (await seen(resend.locator(".alert-ok", { hasText: "is connected" }))) && (await seen(resend.locator('[data-connection-status="connected"]', { hasText: "re_…6789" }))));
  check("the key itself is never sent back to the browser", !(await priya.content()).includes(GOOD_KEY));
  await resend.getByRole("button", { name: "Check the connection" }).click();
  check("the connection can be checked", await seen(resend.getByRole("status").filter({ hasText: "the connection works" })));
  await priya.reload();
  await priya.waitForLoadState("networkidle");
  await priya.locator('[data-integration="resend"] details summary').click();
  check("with a log of what happened to it", await seen(priya.locator("[data-integration-log]", { hasText: "The key was accepted by the provider" })));
  await shot(priya, "07-integrations");
  await priya.locator('[data-integration="resend"]').getByRole("button", { name: "Disconnect" }).click();
  await priya.locator('[data-integration="resend"]').getByRole("button", { name: "Confirm disconnect" }).click();
  check("and disconnected, which deletes the stored key", (await seen(priya.locator('[data-integration="resend"]').getByText("Test mode on the server"))) && (await priya.locator('[data-integration="resend"] [data-connection-status]').count()) === 0);
  await go(aisha, "/admin/integrations");
  check("the page is closed to roles without settings access", await notFound(aisha));

  await go(priya, "/admin/api/reference");
  check("the API reference documents the calls and the signature", (await seen(priya.getByText("POST /projects/{id}/tasks"))) && (await seen(priya.getByText("X-TDE-Signature", { exact: false }).first())));
  await go(priya, "/admin/automations");
  const listed = await priya.locator(`[data-automation="${overdueName}"]`).innerText();
  const flaky = await priya.locator(`[data-automation="${callFlow}"]`).innerText();
  check("the list of automations shows each one's last run and how many failed", /Succeeded/.test(listed) && /\b[1-9]\d*\b/.test(listed.replace(overdueName, "")) && /Succeeded/.test(flaky), `${listed} | ${flaky}`.replace(/\s+/g, " "));
  await shot(priya, "07-automations-list");
  await go(priya, "/admin/api");
  const n8nRow = await priya.locator('[data-endpoint="n8n"]').innerText();
  check("the list of endpoints shows each one's last delivery", /Delivered/.test(n8nRow) && !/Nothing sent yet/.test(n8nRow), n8nRow.replace(/\s+/g, " "));
  await shot(priya, "07-api-and-webhooks");

  receiver.close();
  standin.close();
  await finish(browser, errors);
}

main().catch(fail);
