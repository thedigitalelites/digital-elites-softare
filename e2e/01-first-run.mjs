// First run on an empty database: workspace set-up, forced two-factor set-up
// for the owner, then a client, a project and a task worked through its panel.
// Run after: e2e/reset.sh
import path from "node:path";
import { chromium, BASE, SHOTS, check, seen, section, setUpTwoFactor, writeState, watch, finish, fail } from "./lib.mjs";
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, "owner", errors);

  section("Set-up");
  await page.goto(BASE + "/");
  await page.waitForURL("**/setup", { timeout: 15000 });
  check("an empty installation opens the set-up page", true);
  await page.getByLabel("Your name").fill("Demo Owner");
  await page.getByLabel("Your email").fill("Owner@Example.com");
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator(".alert-error").waitFor();
  check("a weak password is refused and the form keeps what was typed", (await page.getByLabel("Your name").inputValue()) === "Demo Owner");
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create workspace" }).click();

  section("The owner must set up two-factor sign-in before anything else");
  await page.waitForURL("**/account/two-factor", { timeout: 15000 });
  check("after set-up the owner is taken to two-factor set-up", true);
  await page.goto(BASE + "/projects");
  await page.waitForURL("**/account/two-factor", { timeout: 15000 });
  check("the app cannot be used until two-factor is on", true);
  await shot(page, "01-two-factor-setup");
  const codes = await setUpTwoFactor(page, "owner@example.com");
  check("ten recovery codes are shown once", codes.length === 10 && codes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)), JSON.stringify(codes));
  writeState({ ownerRecoveryCodes: codes });
  await page.waitForURL(BASE + "/", { timeout: 15000 });
  check("then the home page opens", await seen(page.getByRole("heading", { name: /Hello, Demo/ })));
  await page.goto(BASE + "/setup");
  await page.waitForURL(BASE + "/", { timeout: 15000 });
  check("set-up cannot be run a second time", true);

  section("Client, project and tasks");
  await page.goto(BASE + "/clients");
  await page.getByLabel("Client name").fill("Maple Dental Studio");
  await page.getByLabel("Main contact").fill("Dr. Hannah Cole");
  await page.getByLabel("Contact email").fill("hannah@mapledental.example");
  await page.getByRole("button", { name: "Add client" }).click();
  await page.waitForURL("**/clients/*", { timeout: 15000 });
  await page.getByRole("heading", { name: "Maple Dental Studio" }).waitFor();
  const clientUrl = page.url();
  check("a client is created", true);

  await page.getByText("Create a project for Maple Dental Studio").click();
  await page.getByLabel("Project name").fill("Website redesign");
  await page.getByLabel("Key").fill("WEB");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL("**/projects/*", { timeout: 15000 });
  await page.getByRole("heading", { name: "Website redesign" }).waitFor();
  const projectUrl = page.url().split("?")[0];
  check("a project is created from the client page", true);

  for (const title of ["Homepage design", "Online booking form", "Set up staging site", "Launch checklist"]) {
    const input = page.getByLabel("New task in To do");
    await input.fill(title);
    await input.press("Enter");
    await page.getByRole("link", { name: title, exact: true }).waitFor();
  }
  check("four tasks are added from the list", (await page.locator("section[aria-label^='To do'] li").count()) === 4);

  section("Task panel");
  await page.getByRole("link", { name: "Homepage design", exact: true }).click();
  const panel = page.getByRole("dialog");
  await panel.waitFor();
  await panel.getByLabel("Priority").selectOption("high");
  await panel.getByText("Saved.").waitFor();
  const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  await panel.getByLabel("Due date").fill(due);
  await panel.getByLabel("Estimate").fill("6h");
  await panel.getByLabel("Estimate").press("Enter");
  await page.waitForTimeout(600);
  await panel.getByRole("button", { name: "Add a description" }).click();
  await panel.getByLabel("Description", { exact: true }).fill("Hero with booking button, services, reviews.");
  await panel.getByRole("button", { name: "Save description" }).click();
  await page.waitForTimeout(600);
  await panel.locator("summary", { hasText: "Nobody yet" }).click();
  await panel.getByRole("checkbox", { name: /Demo Owner/ }).check();
  check("the task is assigned", await seen(panel.locator("summary .chip", { hasText: "Demo Owner" })));

  for (const t of ["Hero section", "Reviews section"]) {
    const sub = panel.getByLabel("New subtask name");
    await sub.fill(t);
    await sub.press("Enter");
    await panel.getByRole("link", { name: t, exact: true }).waitFor();
  }
  await panel.getByRole("checkbox", { name: /Mark "Hero section" as done/ }).click();
  check("subtasks are added and ticked", await seen(panel.getByRole("checkbox", { name: /Mark "Hero section" as not done/ })));

  await panel.getByRole("textbox", { name: "Comment" }).fill("First pass is in the shared folder.");
  await panel.getByRole("button", { name: "Post comment" }).click();
  check("a comment is posted", await seen(panel.getByText("First pass is in the shared folder.")));

  await panel.getByRole("button", { name: "Start timer" }).click();
  await panel.getByRole("button", { name: "Stop timer" }).first().waitFor();
  await page.waitForTimeout(1500);
  const topTimer = page.locator("header").getByRole("button", { name: "Stop timer" });
  check("a running timer shows in the top bar", await topTimer.isVisible());
  await topTimer.click();
  await panel.getByRole("button", { name: "Start timer" }).waitFor();

  await panel.getByText("Add time by hand").click();
  await panel.getByRole("textbox", { name: "Time", exact: true }).fill("abc");
  await panel.getByRole("button", { name: "Log time" }).click();
  check("a duration that is not a duration is refused", await seen(panel.locator(".alert-error")));
  await panel.getByRole("textbox", { name: "Time", exact: true }).fill("1h 30m");
  await panel.getByRole("textbox", { name: "Note" }).fill("Wireframe review");
  await panel.getByRole("button", { name: "Log time" }).click();
  check("time is logged by hand", await seen(panel.getByText("Wireframe review")));

  await panel.evaluate((el) => el.scrollTo(0, 0));
  const late = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  await panel.getByLabel("Start date").fill(late);
  check("a start date after the due date is refused", await seen(panel.getByText("The due date is before the start date.")));
  await panel.getByLabel("Start date").fill("");
  await shot(page, "02-task-panel");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  check("Escape closes the panel", true);

  writeState({ projectUrl, clientUrl });
  await finish(browser, errors);
})().catch(fail);
