// Carries on from 01 on the same database: project views, settings, inviting a
// team member and a client user by email, the client portal and its limits,
// and the sign-in lockout.
import path from "node:path";
import { chromium, BASE, SHOTS, check, seen, section, signIn, signOut, readState, waitForMail, linkIn, watch, finish, fail } from "./lib.mjs";
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const { projectUrl, clientUrl } = readState();

async function acceptInvite(page, email, password) {
  const mail = await waitForMail(email, /invited you/);
  const link = linkIn(mail, "/invite/");
  if (!link) throw new Error(`No invitation email arrived for ${email}`);
  await page.goto(link);
  await page.getByLabel("Choose a password").fill(password);
  await page.getByLabel("The same password again").fill(password);
  await page.getByRole("button", { name: "Create my account" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/invite"), { timeout: 15000 });
  return link;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, "page", errors);

  section("Owner signs in with password and code");
  await signIn(page, "owner@example.com", "correct-horse-battery");
  await page.waitForURL(BASE + "/");
  check("the owner signs in with a password and an authenticator code", await seen(page.getByRole("heading", { name: /Hello/ })));

  section("Project views");
  await page.goto(projectUrl + "?view=board");
  const card = page.getByRole("link", { name: /Online booking form/ });
  await card.waitFor();
  const target = page.locator("section[aria-label^='In progress']");
  await card.dragTo(target);
  await target.getByRole("link", { name: /Online booking form/ }).waitFor({ timeout: 8000 });
  await page.reload();
  check("board drag persists after reload", await seen(page.locator("section[aria-label^='In progress']").getByRole("link", { name: /Online booking form/ })));
  const add = page.getByLabel("New task in In review");
  await add.fill("Service page template");
  await add.press("Enter");
  await page.locator("section[aria-label^='In review']").getByRole("link", { name: /Service page template/ }).waitFor();

  await page.goto(projectUrl + "?view=table");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Status of Set up staging site").selectOption({ label: "Done" });
  await page.waitForTimeout(1200);
  await page.reload();
  const statusValue = await page.getByLabel("Status of Set up staging site").evaluate((el) => el.options[el.selectedIndex].text);
  check("table status edit persists", statusValue === "Done", statusValue);
  const today = new Date().toISOString().slice(0, 10);
  // The table saves a field as it changes, so the page must be live before the field is filled.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Due date of Launch checklist").fill(today);
  await page.getByLabel("Due date of Launch checklist").press("Tab");
  await page.waitForLoadState("networkidle");
  await page.reload();
  check("table due date edit persists", (await page.getByLabel("Due date of Launch checklist").inputValue()) === today);

  await page.goto(projectUrl + "?view=calendar");
  await page.getByRole("heading", { level: 3 }).first().waitFor();
  check("calendar shows dated task", await seen(page.getByRole("link", { name: /Launch checklist/ })));

  await page.goto(projectUrl);
  await page.getByLabel("Filter by assignee").selectOption({ label: "Assigned to me" });
  await page.waitForURL(/assignee=/);
  await page.waitForTimeout(800);
  const mine = await page.locator("section li a.font-semibold").allInnerTexts();
  check("assignee filter narrows to my task", mine.length === 1 && mine[0] === "Homepage design", JSON.stringify(mine));

  await page.goto(BASE + "/search?q=WEB-2");
  check("search by task number", await seen(page.getByRole("link", { name: "Online booking form" })));

  section("Project settings");
  await page.goto(projectUrl + "/settings");
  await page.getByLabel("Share with the client portal").check();
  await page.getByLabel("Time budget, in hours").fill("40");
  await page.getByRole("button", { name: "Save project" }).click();
  await page.getByText("Project saved.").waitFor();
  const addStatus = page.locator("form", { has: page.getByRole("button", { name: "Add status" }) });
  await addStatus.getByLabel("Name").fill("Blocked");
  await addStatus.getByRole("button", { name: "Add status" }).click();
  await page.getByText("Status added.").waitFor();
  const todoRow = page.locator("li", { has: page.locator("input[name='name'][value='To do']") });
  await todoRow.getByRole("button", { name: "Delete status" }).click();
  await todoRow.getByRole("button", { name: "Confirm delete" }).click();
  await todoRow.getByRole("alert").waitFor();
  check("in-use status cannot be deleted", /Move them to another status first/.test(await todoRow.getByRole("alert").innerText()));

  section("Invitations");
  await page.goto(BASE + "/admin/team");
  const member = page.getByRole("region", { name: "Invite a team member" });
  await member.getByLabel("Name").fill("Tomas Lind");
  await member.getByLabel("Email").fill("tomas@example.com");
  await member.getByLabel("Role").selectOption({ label: "Delivery member" });
  await member.getByRole("button", { name: "Send invitation" }).click();
  check("a team member is invited by email", await seen(page.getByText("Invitation sent to tomas@example.com")));
  check("the team list shows the invitation is not accepted yet", await seen(page.locator("tr", { hasText: "Tomas Lind" }).getByText(/not accepted/i)));
  await shot(page, "03-team");

  await page.goto(clientUrl);
  const portal = page.locator("div", { has: page.getByRole("heading", { name: "Invite a portal user" }) }).last();
  await portal.getByLabel("Name").fill("Hannah Cole");
  await portal.getByLabel("Email").fill("hannah@mapledental.example");
  await portal.getByRole("button", { name: "Send invitation" }).click();
  check("a client user is invited by email", await seen(page.getByText("Invitation sent to hannah@mapledental.example")));

  await page.goto(BASE + "/timesheet");
  check("timesheet shows tracked time", await seen(page.getByRole("link", { name: "Homepage design" })));
  await page.goto(BASE + "/admin/audit");
  await seen(page.locator("tbody tr"));
  check("audit log has rows", (await page.locator("tbody tr").count()) > 10);

  // A second project for another client, not shared, to test isolation.
  await page.goto(BASE + "/clients");
  await page.getByText("Add a client").click();
  await page.getByLabel("Client name").fill("Northgate Plumbing");
  await page.getByRole("button", { name: "Add client" }).click();
  await page.waitForURL("**/clients/*");
  await page.getByText("Create a project for Northgate Plumbing").click();
  await page.getByLabel("Project name").fill("Local SEO retainer");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL("**/projects/*");
  const otherProjectId = page.url().split("?")[0].split("/").pop();
  const projectId = projectUrl.split("/").pop();

  await signOut(page);
  await page.goto(projectUrl);
  await page.waitForURL("**/login**");
  check("signed-out user is sent to login", true);

  section("The invited team member");
  const tomasLink = await acceptInvite(page, "tomas@example.com", "tomas-own-password");
  await page.waitForURL(BASE + "/");
  check("the invited member chooses a password and lands in the app", await seen(page.getByRole("heading", { name: /Hello, Tomas/ })));
  check("member has no Admin section", (await page.getByRole("link", { name: "Team" }).count()) === 0);
  await page.goto(BASE + "/admin/team");
  check("member gets not-found on admin pages", await seen(page.getByRole("heading", { name: "Nothing here" })));
  await page.goto(BASE + "/");
  await signOut(page);
  await page.goto(tomasLink);
  check("an invitation link works only once", await seen(page.getByText("The link has expired or was already used")));

  section("The invited client user");
  await acceptInvite(page, "hannah@mapledental.example", "hannah-own-password");
  await page.waitForURL("**/portal");
  await page.getByRole("heading", { name: "Your projects" }).waitFor();
  const portalProjects = await page.locator("main ul li a").allInnerTexts();
  check("portal lists only the shared project", portalProjects.length === 1 && /Website redesign/.test(portalProjects[0]), JSON.stringify(portalProjects));
  await shot(page, "04-portal-home");
  await page.locator("main ul li a").first().click();
  await page.waitForURL("**/portal/projects/*");
  await page.getByRole("heading", { name: "Website redesign" }).waitFor();
  const bodyText = await page.locator("main").innerText();
  check("portal shows task names", /Homepage design/.test(bodyText));
  check("portal hides comments, description, time and people", !/shared folder|Hero with booking|Wireframe review|Demo Owner|tracked/.test(bodyText));
  check("portal hides subtasks", !/Reviews section/.test(bodyText));

  await page.goto(BASE + "/portal/projects/" + otherProjectId);
  check("client cannot open another client's project", await seen(page.getByRole("heading", { name: "Nothing here" })));
  for (const p of ["/", "/projects", "/projects/" + projectId, "/clients", "/timesheet", "/admin/team", "/admin/roles", "/admin/email", "/admin/system", "/search?q=home", "/inbox", "/account/notifications"]) {
    await page.goto(BASE + p);
    await page.waitForURL("**/portal", { timeout: 8000 }).catch(() => {});
    check(`client is kept out of ${p}`, page.url() === BASE + "/portal", page.url());
  }
  const cookies = await ctx.cookies();
  check("session cookie is HttpOnly and SameSite=Lax", cookies.some((c) => c.name === "tde_session" && c.httpOnly && c.sameSite === "Lax"));
  await signOut(page);

  section("Lockout");
  let msg = "";
  for (let i = 0; i < 6; i++) {
    await page.getByLabel("Email").fill("tomas@example.com");
    await page.getByLabel("Password").fill("wrong-password-" + i);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator(".alert-error").waitFor();
    msg = await page.locator(".alert-error").innerText();
    await page.waitForTimeout(150);
  }
  await page.getByLabel("Email").fill("tomas@example.com");
  await page.getByLabel("Password").fill("tomas-own-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(1500);
  check("account is locked after repeated failures, even with the right password", new URL(page.url()).pathname === "/login");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password").fill("whatever-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(1200);
  check("unknown email gets the same message", (await page.locator(".alert-error").innerText()) === msg);

  await finish(browser, errors);
})().catch(fail);
