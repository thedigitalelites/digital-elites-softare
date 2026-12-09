// Milestone 5, "Go-live foundation". Covers every "done when" line of the
// specification, in this order:
//
//   1. A new member gets an invite email, sets a password and two-factor
//      sign-in, and sees only what their role allows.
//   2. A Sales rep's responses contain no money fields they have no "$" for,
//      and a role with money switched off receives no amounts at all: pages,
//      the data behind them, search and exports.
//   3. A file uploads to a task and opens with a signed, expiring link.
//   4. The nightly backup runs, and restores on staging.
//
// plus password reset, custom roles and their audit trail, notifications
// (per-event channels, instant email, digest, quiet hours, inbox filters), the
// email screens (sender, domain records, log, do-not-email, bounce webhook).
//
// Run after: e2e/reset.sh seed
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import pg from "pg";
const { Client } = pg;
import * as L from "./lib.mjs";
const { chromium, BASE, OUT, BACKUP_DIR, FILES_DIR, SHOTS, PW, DATABASE_URL, STAGING_DATABASE_URL, APP_SECRET, WEBHOOK_SECRET } = L;
const { check, seen, section, notFound, sleep, until, download, raw, login, signIn, signOut, settled, setUpTwoFactor, nextCode, forgetSecret, waitForMail, mailCount, mailbox, linkIn, finish, fail } = L;

const ROOT = path.join(import.meta.dirname, "..");
/** One migration per milestone; a backup records how many had been applied. */
const MIGRATIONS = JSON.parse(fs.readFileSync(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8")).entries.length;
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const money = (cents) => {
  const whole = Math.round(cents / 100).toLocaleString("en-US");
  return [`$${whole}`, `${whole}.00`, String(cents)];
};
/** The data a page is built from, as the browser's router receives it. */
const flight = (page, url) =>
  page.evaluate(async (u) => {
    const r = await fetch(u, { headers: { RSC: "1" } });
    return { status: r.status, type: r.headers.get("content-type") || "", body: await r.text() };
  }, url);
/** A page's HTML and its router data together. */
async function everything(page, url) {
  const html = await download(page, url);
  const data = await flight(page, url);
  return { status: html.status, dataType: data.type, text: `${html.body}\n${data.body}` };
}
// A money field with a number in it, as it appears in page data (quotes are escaped where the data is embedded in HTML).
const MONEY_KEYS = /\\?"(amount|contractValue|hourlyRate|costRate|total|subtotal|amountPaid|balance|weighted)\\?"\s*:\s*-?\d/;
const changeRole = async (page, name, role) => {
  await page.goto(BASE + "/admin/team");
  await page.getByLabel(`Role of ${name}`).selectOption({ label: role });
  await page.waitForTimeout(300);
  await page.locator(`select[aria-label="Role of ${name}"]:not([disabled])`).waitFor();
};
const env = {
  ...process.env,
  NODE_ENV: "production",
  DATABASE_URL,
  STAGING_DATABASE_URL,
  APP_SECRET,
  BACKUP_DRIVER: "local",
  BACKUP_DIR,
  FILES_DRIVER: "local",
  FILES_DIR,
};
const runScript = (script, args = [], extra = {}) => {
  const r = spawnSync("node", ["--import", "tsx", path.join("scripts", script), ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
};

// A 1x1 PNG and a small PDF to upload.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

(async () => {
  const db = new Client({ connectionString: DATABASE_URL });
  await db.connect();
  const one = async (text, params = []) => (await db.query(text, params)).rows[0];
  const all = async (text, params = []) => (await db.query(text, params)).rows;
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page, who) => L.watch(page, who, errors);

  // =========================================================================
  section("1. Invitation by email, password, two-factor, and a role-limited view");
  // =========================================================================
  const owner = await login(browser, "owner@example.com");
  watch(owner, "owner");
  check("the owner had to set up two-factor sign-in at first sign-in", (await one("select totp_enabled_at from users where email = 'owner@example.com'")).totp_enabled_at !== null);

  await owner.goto(BASE + "/admin/team");
  const invite = owner.getByRole("region", { name: "Invite a team member" });
  await invite.getByLabel("Name").fill("Noor Hassan");
  await invite.getByLabel("Email").fill("noor@example.com");
  await invite.getByLabel("Role").selectOption({ label: "External accountant" });
  await invite.getByRole("button", { name: "Send invitation" }).click();
  check("the admin sends an invitation from the Team page", await seen(owner.getByText("Invitation sent to noor@example.com")));
  check("the person is listed as invited, not accepted", await seen(owner.locator("tr", { hasText: "Noor Hassan" }).getByText(/not accepted/i)));

  const inviteMail = await waitForMail("noor@example.com", /invited you/);
  const inviteLink = linkIn(inviteMail, "/invite/");
  check("an invitation email arrives", Boolean(inviteMail) && Boolean(inviteLink), JSON.stringify(mailbox().map((m) => m.subject)));
  const inviteRow = await one("select stream, status, html, entity_type from email_messages where to_address = 'noor@example.com' and template = 'invite'");
  check("the email went out on the transactional stream, from the configured sender", /suite@example\.test/.test(inviteMail.from) && inviteRow.stream === "transactional" && inviteRow.status === "sent" && inviteRow.entity_type === "user", JSON.stringify(inviteRow).slice(0, 200));
  check("the email is branded: name, green, a button and a plain-text copy", inviteMail.html.includes("#04EA86") && /Accept the invitation/.test(inviteMail.html) && inviteMail.text.includes(inviteLink));
  check("the email says the link lasts 72 hours and names the role", /72 hours/.test(inviteMail.text) && /External accountant/.test(inviteMail.text));
  const token = await one("select t.expires_at, t.token_hash from auth_tokens t join users u on u.id = t.user_id where u.email = 'noor@example.com' and t.kind = 'invite'");
  const hoursLeft = (new Date(token.expires_at) - Date.now()) / 3_600_000;
  check("the link expires 72 hours after it is sent", hoursLeft > 71.9 && hoursLeft <= 72, String(hoursLeft));
  check("only a hash of the link is stored", !inviteLink.includes(token.token_hash) && /^[0-9a-f]{64}$/.test(token.token_hash));

  const noorCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const noor = await noorCtx.newPage();
  watch(noor, "noor");
  await noor.goto(inviteLink);
  check("the link opens a welcome page that asks only for a password", (await seen(noor.getByRole("heading", { name: "Welcome, Noor" }))) && (await seen(noor.getByLabel("Choose a password"))));
  await noor.getByLabel("Choose a password").fill("short");
  await noor.getByLabel("The same password again").fill("short");
  await noor.getByRole("button", { name: "Create my account" }).click();
  check("a weak password is refused", await seen(noor.locator(".alert-error")));
  await noor.getByLabel("Choose a password").fill("noor-first-password");
  await noor.getByLabel("The same password again").fill("noor-first-password");
  await noor.getByRole("button", { name: "Create my account" }).click();
  await noor.waitForURL("**/account/two-factor", { timeout: 20000 });
  check("after the password, a role that reaches Finance must set up two-factor sign-in", await seen(noor.getByRole("button", { name: "Set up two-factor sign-in" })));
  await noor.goto(BASE + "/finance");
  await noor.waitForURL("**/account/two-factor");
  check("nothing else opens until two-factor is on", true);
  const noorCodes = await setUpTwoFactor(noor, "noor@example.com");
  await settled(noor);
  check("recovery codes are shown once, then the app opens", noorCodes.length === 10 && new URL(noor.url()).pathname === "/");
  await shot(noor, "m5-01-accountant-home");

  // Only what the External accountant role allows.
  const nav = (await noor.locator("aside").innerText()).replace(/\s+/g, " ");
  check("the navigation shows Finance and Clients, and no Projects, Sales or Admin", /Invoices/.test(nav) && /Clients/.test(nav) && !/Projects|My tasks|Pipeline|Leads|Team|Roles|Audit log/.test(nav), nav);
  for (const [label, p] of [["projects", "/projects"], ["the pipeline", "/sales"], ["contacts", "/sales/contacts"], ["the team page", "/admin/team"], ["roles", "/admin/roles"], ["the audit log", "/admin/audit"], ["email settings", "/admin/email"], ["backups", "/admin/system"], ["HR reports", "/people/reports"]]) {
    await noor.goto(BASE + p);
    check(`the accountant cannot open ${label}`, await notFound(noor));
  }
  await noor.goto(BASE + "/finance");
  check("the accountant can read invoices", await seen(noor.getByRole("link", { name: "INV-0001" })));
  await noor.getByRole("link", { name: "INV-0003" }).click();
  await noor.waitForURL("**/finance/invoices/*");
  await noor.locator("article.doc-sheet").waitFor();
  const controls = noor.locator("main button:not([disabled])").filter({ hasNotText: /Print/ });
  const open = await controls.evaluateAll((buttons) => buttons.filter((b) => !b.closest("fieldset[disabled]")).map((b) => b.textContent.trim()));
  check("but every control that changes an invoice is switched off, with a note saying why", (await seen(noor.getByText("Your role can view this invoice but not change it."))) && open.length === 0, JSON.stringify(open));
  const paymentsCsv = await download(noor, "/finance/export/payments");
  check("exports follow the role too: no export permission, no file", paymentsCsv.status === 404);
  await noor.goto(BASE + "/account/notifications");
  check("the accountant can choose their own notifications", await seen(noor.getByRole("button", { name: "Save notification settings" })));

  // The link is single-use, and signing in again takes password and code.
  const anonCtx = await browser.newContext();
  const anon = await anonCtx.newPage();
  await anon.goto(inviteLink);
  check("the invitation link works only once", await seen(anon.getByText("The link has expired or was already used")));
  await signOut(noor);
  await noor.goto(BASE + "/login");
  await noor.getByLabel("Email").fill("noor@example.com");
  await noor.getByLabel("Password").fill("noor-first-password");
  await noor.getByRole("button", { name: "Sign in" }).click();
  await noor.waitForURL("**/login/verify");
  check("signing in asks for a code after the password", await seen(noor.getByLabel("Code")));
  await noor.goto(BASE + "/finance");
  await noor.waitForURL("**/login**");
  check("the password alone opens nothing", new URL(noor.url()).pathname.startsWith("/login"));
  await noor.goto(BASE + "/login/verify");
  await noor.getByLabel("Code").fill("000000");
  await noor.getByRole("button", { name: "Verify and sign in" }).click();
  check("a wrong code is refused", await seen(noor.locator(".alert-error", { hasText: "That code is not right" })));
  await noor.getByLabel("Code").fill(await nextCode("noor@example.com"));
  await noor.getByRole("button", { name: "Verify and sign in" }).click();
  await settled(noor);
  check("the right code signs in", new URL(noor.url()).pathname === "/");
  await signOut(noor);
  const recover = async (code) => {
    await noor.goto(BASE + "/login");
    await noor.getByLabel("Email").fill("noor@example.com");
    await noor.getByLabel("Password").fill("noor-first-password");
    await noor.getByRole("button", { name: "Sign in" }).click();
    await noor.waitForURL("**/login/verify");
    await noor.getByLabel("Code").fill(code);
    await noor.getByRole("button", { name: "Verify and sign in" }).click();
  };
  await recover(noorCodes[0].toLowerCase());
  await settled(noor);
  check("a recovery code signs in when the phone is not to hand", new URL(noor.url()).pathname === "/");
  await signOut(noor);
  await recover(noorCodes[0]);
  check("each recovery code works once", await seen(noor.locator(".alert-error", { hasText: "That code is not right" })));
  check("recovery codes are stored hashed", (await all("select code_hash from recovery_codes r join users u on u.id = r.user_id where u.email = 'noor@example.com'")).every((r) => /^[0-9a-f]{64}$/.test(r.code_hash)));
  check("the authenticator secret is encrypted in the database", /^v1\./.test((await one("select totp_secret from users where email = 'noor@example.com'")).totp_secret));

  // An invitation that has expired, and a new one.
  await owner.goto(BASE + "/admin/team");
  await invite.getByLabel("Name").fill("Lena Fischer");
  await invite.getByLabel("Email").fill("lena@example.com");
  await invite.getByLabel("Role").selectOption({ label: "Delivery member" });
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await owner.getByText("Invitation sent to lena@example.com").waitFor();
  const lenaFirst = linkIn(await waitForMail("lena@example.com", /invited you/), "/invite/");
  // Three days cannot pass inside a walkthrough, so the expiry date is moved into the past.
  await db.query("update auth_tokens set expires_at = now() - interval '1 minute' where kind = 'invite' and user_id = (select id from users where email = 'lena@example.com')");
  await anon.goto(lenaFirst);
  check("an invitation past its 72 hours no longer works", await seen(anon.getByText("The link has expired or was already used")));
  const before = mailCount();
  await owner.reload();
  await owner.locator("tr", { hasText: "Lena Fischer" }).getByRole("button", { name: "Send a new invitation" }).click();
  check("the admin sends a new invitation", await seen(owner.getByText("A new invitation is on its way to lena@example.com")));
  const lenaSecond = linkIn(await waitForMail("lena@example.com", /invited you/, { after: before }), "/invite/");
  await anon.goto(lenaSecond);
  check("the new link works and the old one stays dead", (await seen(anon.getByRole("heading", { name: "Welcome, Lena" }))) && lenaSecond !== lenaFirst);
  await anon.getByLabel("Choose a password").fill("lena-own-password");
  await anon.getByLabel("The same password again").fill("lena-own-password");
  await anon.getByRole("button", { name: "Create my account" }).click();
  await settled(anon);
  check("a Delivery member is not asked for two-factor, and lands in the app", new URL(anon.url()).pathname === "/" && (await seen(anon.getByRole("heading", { name: /Hello, Lena/ }))));
  await anon.goto(BASE + "/account/two-factor");
  check("two-factor is optional for them: it is offered, not forced", await seen(anon.getByRole("button", { name: "Set up two-factor sign-in" })));

  // =========================================================================
  section("Password reset by email");
  // =========================================================================
  const second = await login(browser, "lena@example.com", "lena-own-password"); // a second signed-in session, to see it end
  const reset = await (await browser.newContext()).newPage();
  await reset.goto(BASE + "/login");
  await reset.getByRole("link", { name: /Forgot/i }).click();
  await reset.waitForURL("**/forgot");
  check("the sign-in page links to the reset form", await seen(reset.locator("#forgot-email")));
  // A fresh load: after a click the previous page stays in the document, hidden, with fields of the same name.
  await reset.goto(BASE + "/forgot");
  await reset.getByLabel("Email").fill("nobody-here@example.com");
  await reset.getByRole("button", { name: "Email me a reset link" }).click();
  const reply = await reset.locator(".alert-ok").innerText();
  const mailBefore = mailCount();
  await reset.reload();
  await reset.getByLabel("Email").fill("lena@example.com");
  await reset.getByRole("button", { name: "Email me a reset link" }).click();
  check("the reply is the same whether or not the address has an account", (await reset.locator(".alert-ok").innerText()) === reply && /If that address has an account/.test(reply));
  const resetMail = await waitForMail("lena@example.com", /Reset your/, { after: mailBefore });
  const resetLink = linkIn(resetMail, "/reset/");
  check("a reset email arrives, and none goes to the unknown address", Boolean(resetLink) && !mailbox().some((m) => /nobody-here/.test(m.to)));
  check("the reset email says the link lasts 60 minutes", /60 minutes/.test(resetMail.text));
  await reset.goto(BASE + "/forgot");
  await reset.getByLabel("Email").fill("lena@example.com");
  await reset.getByRole("button", { name: "Email me a reset link" }).click();
  await reset.locator(".alert-ok").waitFor();
  await sleep(2500);
  check("asking again straight away sends no second email, so the form cannot flood an inbox", (await one("select count(*)::int as n from email_messages where to_address = 'lena@example.com' and template = 'password_reset'")).n === 1);
  await reset.goto(resetLink);
  await reset.getByLabel("New password", { exact: true }).fill("lena-new-password-2");
  await reset.getByLabel("The same password again").fill("lena-new-password-3");
  await reset.getByRole("button", { name: "Set new password" }).click();
  check("two different passwords are refused", await seen(reset.locator(".alert-error", { hasText: "do not match" })));
  await reset.getByLabel("The same password again").fill("lena-new-password-2");
  await reset.getByRole("button", { name: "Set new password" }).click();
  await reset.waitForURL("**/login?reset=1");
  check("after the reset the person is sent to sign in", await seen(reset.getByText("Your password is changed")));
  await second.goto(BASE + "/my-tasks");
  await second.waitForURL("**/login**");
  check("the reset signs the person out everywhere", true);
  await reset.goto(BASE + "/login");
  await reset.getByLabel("Email").fill("lena@example.com");
  await reset.getByLabel("Password").fill("lena-own-password");
  await reset.getByRole("button", { name: "Sign in" }).click();
  check("the old password no longer works", await seen(reset.locator(".alert-error")));
  await signIn(reset, "lena@example.com", "lena-new-password-2");
  check("the new password does", new URL(reset.url()).pathname === "/");
  await anon.goto(resetLink);
  check("a reset link works only once", await seen(anon.getByText("The link has expired or was already used")));

  // An admin can reset someone's two-factor set-up.
  await owner.goto(BASE + "/admin/team");
  const noorRow = owner.locator("tr", { hasText: "Noor Hassan" });
  check("the team list shows who has two-factor on", await seen(noorRow.getByText(/^On$/)));
  await noorRow.getByRole("button", { name: "Reset two-factor" }).click();
  await noorRow.getByRole("button", { name: /Confirm: remove their two-factor/ }).click();
  check("an admin resets a person's two-factor set-up, and the list shows it is required again", await seen(owner.locator("tr", { hasText: "Noor Hassan" }).getByText("Required, not set up")));
  forgetSecret("noor@example.com");
  await signIn(noor, "noor@example.com", "noor-first-password");
  check("that person sets it up again at their next sign-in", (await one("select totp_enabled_at from users where email = 'noor@example.com'")).totp_enabled_at !== null && new URL(noor.url()).pathname === "/");

  // =========================================================================
  section("2. Roles: money is held back on the server, not just hidden on screen");
  // =========================================================================
  const deals = await all("select id, title, amount from deals where amount is not null");
  const maple = await one("select id from clients where name = 'Maple Dental Studio'");
  const harbor = await one("select id from clients where name = 'Harbor Physiotherapy'");
  const bigDeal = deals.find((d) => d.title.startsWith("Patient booking app"));
  const dealMoney = deals.flatMap((d) => money(Number(d.amount)));
  const invoiceMoney = (await all("select total from invoices")).flatMap((i) => money(Number(i.total)));
  const salesPages = ["/sales", "/sales?view=table", `/sales/deals/${bigDeal.id}`, "/sales/reports", "/sales/follow-ups", `/clients/${harbor.id}`, "/search?q=Patient", "/"];
  const leaks = async (page, urls, forbidden) => {
    const found = [];
    for (const url of urls) {
      const got = await everything(page, url);
      for (const value of forbidden) if (got.text.includes(value)) found.push(`${url}: ${value}`);
      if (MONEY_KEYS.test(got.text)) found.push(`${url}: a money field (${got.text.match(MONEY_KEYS)[0]})`);
    }
    return found;
  };

  // The control: the owner's responses do carry the amounts, so the checks below are not empty.
  const ownerPipeline = await everything(owner, "/sales");
  check("control: the owner's pipeline data carries deal values", ownerPipeline.text.includes("$18,000") && /x-component/.test(ownerPipeline.dataType), ownerPipeline.dataType);
  check("control: and money fields with numbers in them", MONEY_KEYS.test(ownerPipeline.text), "no amount field found in the owner's data");

  // The built-in Sales rep: "$" on deals and quotes, none on the client record, no invoices at all.
  const tomas = await login(browser, "tomas@example.com");
  watch(tomas, "tomas");
  const repPipeline = await everything(tomas, "/sales");
  check("the Sales rep sees deal values, as the roles table gives them", repPipeline.text.includes("$18,000"));
  const repClient = await everything(tomas, `/clients/${maple.id}`);
  check("the Sales rep's client record carries no invoice amounts", repClient.status === 200 && invoiceMoney.every((v) => !repClient.text.includes(v)), invoiceMoney.filter((v) => repClient.text.includes(v)).join(" "));
  check("nor contract value, hourly rate or cost fields", !/Contract value|Hourly rate|contractValue|hourlyRate|costRate/.test(repClient.text));
  await tomas.goto(`${BASE}/clients/${maple.id}`);
  await tomas.getByRole("heading", { name: "Maple Dental Studio" }).waitFor();
  check("on screen the client record shows no invoices or billing section", (await tomas.getByRole("link", { name: /INV-000/ }).count()) === 0 && (await tomas.getByText(/Billing details/).count()) === 0);
  for (const [label, p] of [["invoices", "/finance"], ["finance reports", "/finance/reports"], ["projects", "/projects"], ["pay and HR reports", "/people/reports"]]) {
    await tomas.goto(BASE + p);
    check(`the Sales rep cannot open ${label}`, await notFound(tomas));
  }
  for (const p of ["/finance/export/invoices", "/finance/export/payments", "/sales/export/deals", "/people/export/employees"]) {
    const r = await download(tomas, p);
    check(`the Sales rep's request for ${p} returns no data`, r.status === 404 && !/\d{3,}/.test(r.body.replace(/404/g, "")), `${r.status}`);
  }
  const repSearch = await everything(tomas, "/search?q=INV");
  check("search gives the Sales rep no invoices", invoiceMoney.every((v) => !repSearch.text.includes(v)) && !/INV-000\d/.test(repSearch.text));

  // A copy of the role with "see money" switched off.
  await owner.goto(BASE + "/admin/roles");
  await owner.getByRole("link", { name: "Sales rep", exact: true }).click();
  await owner.waitForURL("**/admin/roles/*");
  check("a built-in role is shown read-only", (await owner.getByRole("button", { name: "Save role" }).count()) === 0 && (await owner.locator('input[name="p:deals:edit"]').first().isDisabled()));
  await owner.getByLabel("Name for the new role").fill("Sales rep, no deal values");
  await owner.getByRole("button", { name: "Create the copy" }).click();
  await owner.getByRole("button", { name: "Save role" }).waitFor();
  // The page just left stays in the document, hidden, so everything is looked up inside the form that can be saved.
  const roleForm = owner.locator("form", { has: owner.getByRole("button", { name: "Save role" }) });
  check("the admin copies it", await seen(roleForm.getByLabel("Role name")));
  check("the copy starts with the same permissions", (await roleForm.locator('input[name="m:deals"]').isChecked()) && (await roleForm.locator('input[name="p:deals:edit"]').isChecked()) && !(await roleForm.locator('input[name="p:deals:delete"]').isChecked()));
  check("a team role can never be given the right to change settings", await roleForm.locator('input[name="p:settings:edit"]').isDisabled());
  await roleForm.locator('input[name="m:deals"]').uncheck();
  await roleForm.getByRole("button", { name: "Save role" }).click();
  check("and adjusts it: see money off for deals", await seen(roleForm.locator(".alert-ok", { hasText: "Saved" })));
  const noMoneyRoleUrl = owner.url();
  await shot(owner, "m5-02-role-editor");
  await changeRole(owner, "Tomas Lind", "Sales rep, no deal values");

  const found = await leaks(tomas, salesPages, dealMoney);
  check("with see money off, no page or page data holds a deal value or a money field", found.length === 0, found.slice(0, 6).join(" | "));
  await tomas.goto(BASE + "/sales");
  await tomas.locator("section[aria-label^='Discovery']").waitFor();
  check("the pipeline still works: deals are listed by name", (await seen(tomas.getByRole("link", { name: /Patient booking app/ }))) && (await tomas.getByText(/\$\s?\d/).count()) === 0);
  await tomas.goto(`${BASE}/sales/deals/${bigDeal.id}`);
  await tomas.getByRole("heading", { name: /Patient booking app/ }).waitFor();
  const dealText = await tomas.locator("main").innerText();
  check("the deal page leaves the value out: no amount, no weighted amount, no value field", !/\$\s?\d/.test(dealText) && !/deal value|weighted at/.test(dealText) && (await tomas.getByLabel(/^Value/).count()) === 0, dealText.slice(0, 200));
  await tomas.goto(BASE + "/sales/reports");
  check("reports show counts and hide every amount", (await seen(tomas.getByText(/Hidden/).first())) && (await tomas.getByText(/\$\s?\d/).count()) === 0);
  await shot(tomas, "m5-03-reports-no-money");
  // Editing a deal without seeing its value must not wipe the value.
  await tomas.goto(`${BASE}/sales/deals/${bigDeal.id}`);
  const details = tomas.getByRole("region", { name: "Details" });
  await details.getByLabel("Deal name").fill("Patient booking app, phase 2 (renamed)");
  await details.getByRole("button", { name: "Save deal" }).click();
  await tomas.getByRole("heading", { name: /renamed/ }).waitFor();
  const afterEdit = await one("select title, amount from deals where id = $1", [bigDeal.id]);
  check("editing a deal without seeing its value saves the change and leaves the value as it was", /renamed/.test(afterEdit.title) && Number(afterEdit.amount) === Number(bigDeal.amount), JSON.stringify(afterEdit));

  // A role that can export, with money off: the file has no value column.
  await owner.goto(BASE + "/admin/roles");
  await owner.getByRole("link", { name: "Sales lead", exact: true }).click();
  await owner.waitForURL("**/admin/roles/*");
  await owner.getByLabel("Name for the new role").fill("Sales lead, no values");
  await owner.getByRole("button", { name: "Create the copy" }).click();
  await owner.getByRole("button", { name: "Save role" }).waitFor();
  await roleForm.locator('input[name="m:deals"]').uncheck();
  await roleForm.locator('input[name="m:clients"]').uncheck();
  await roleForm.getByRole("button", { name: "Save role" }).click();
  await roleForm.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  await changeRole(owner, "Tomas Lind", "Sales lead, no values");
  await tomas.goto(BASE + "/sales");
  await tomas.waitForURL("**/account/two-factor");
  check("a role change that brings invoices within reach asks for two-factor before anything else", (await download(tomas, "/sales/export/deals")).status === 404);
  await setUpTwoFactor(tomas, "tomas@example.com");
  const ownerCsv = await download(owner, "/sales/export/deals");
  const tomasCsv = await download(tomas, "/sales/export/deals");
  check("control: the owner's deals export has a Value column with amounts", ownerCsv.status === 200 && /Value/.test(ownerCsv.body.split("\n")[0]) && /18000/.test(ownerCsv.body));
  check("the same export for a role without see money has no value column and no amounts", tomasCsv.status === 200 && /Patient booking app/.test(tomasCsv.body) && !/Value|Currency/.test(tomasCsv.body.split("\n")[0]) && deals.every((d) => !tomasCsv.body.includes(String(Number(d.amount) / 100))), tomasCsv.body.split("\n").slice(0, 3).join(" | "));

  // The built-in Delivery lead: sees the pipeline, never the money.
  await changeRole(owner, "Aisha Bello", "Delivery lead");
  const aisha = await login(browser, "aisha@example.com");
  watch(aisha, "aisha");
  const leadLeaks = await leaks(aisha, ["/sales", "/sales?view=table", `/sales/deals/${bigDeal.id}`, `/clients/${harbor.id}`], dealMoney);
  check("the Delivery lead sees the pipeline with no amounts in the page or its data", leadLeaks.length === 0, leadLeaks.slice(0, 5).join(" | "));
  const project = await one("select p.id from projects p join clients c on c.id = p.client_id where c.name = 'Maple Dental Studio'");
  const leadProject = await everything(aisha, `/projects/${project.id}`);
  check("and the project without its contract value", leadProject.status === 200 && !leadProject.text.includes("$12,000") && !/contractValue"\s*:\s*\d/.test(leadProject.text));
  const ownerProject = await everything(owner, `/projects/${project.id}`);
  check("control: the owner's project shows the contract value", ownerProject.text.includes("$12,000"));
  await changeRole(owner, "Aisha Bello", "Delivery member");

  // Guard rails on roles themselves, and the audit trail.
  await owner.goto(noMoneyRoleUrl);
  await changeRole(owner, "Tomas Lind", "Sales rep, no deal values");
  await owner.goto(noMoneyRoleUrl);
  await owner.getByRole("button", { name: "Delete role" }).click();
  await owner.getByRole("button", { name: "Confirm delete" }).click();
  check("a role someone holds cannot be deleted", await seen(owner.getByText(/1 person holds this role/)));
  await owner.goto(BASE + "/admin/team");
  check("nobody can change their own role", (await owner.locator('select[aria-label="Role of Demo Owner"]').count()) === 0);
  const priya = await login(browser, "priya@example.com");
  await priya.goto(BASE + "/admin/team");
  check("an admin cannot change the owner or make someone an admin", (await priya.locator('select[aria-label="Role of Demo Owner"]').count()) === 0 && (await priya.locator('select[aria-label="Role of Aisha Bello"] option', { hasText: /^Admin$/ }).count()) === 0);
  const aishaId = (await one("select id from users where email = 'aisha@example.com'")).id;
  await priya.goto(`${BASE}/people/${aishaId}`);
  await priya.getByRole("heading", { name: "Aisha Bello" }).waitFor();
  const priyaData = await flight(priya, `/people/${aishaId}`);
  check("Admin has no pay access: an employee record arrives without a pay section or pay figures", (await seen(priya.getByRole("region", { name: "Employment" }))) && (await priya.getByRole("region", { name: "Pay" }).count()) === 0 && !/\$\s?\d/.test(await priya.locator("main").innerText()) && !MONEY_KEYS.test(priyaData.body));
  await owner.goto(`${BASE}/people/${aishaId}`);
  check("control: the owner sees the same person's pay", await seen(owner.getByRole("region", { name: "Pay" }).getByText(/\$\d/).first()));
  await owner.goto(BASE + "/admin/audit");
  check("every permission change is in the audit log", (await seen(owner.getByText(/changed what the role Sales rep, no deal values allows: .*money/i))) && (await seen(owner.getByText(/changed the role of Tomas Lind from Sales rep to Sales rep, no deal values/))) && (await seen(owner.getByText(/created the role Sales lead, no values as a copy of Sales lead/))));
  check("and so are invitations and two-factor resets", (await seen(owner.getByText(/invited Noor Hassan as External accountant/))) && (await seen(owner.getByText(/two-factor/i).first())));
  await changeRole(owner, "Tomas Lind", "Sales rep");

  // =========================================================================
  section("3. Files: upload to a task, open through a signed link");
  // =========================================================================
  await aisha.goto(`${BASE}/projects/${project.id}`);
  await aisha.getByLabel("New task in To do").fill("Brand guide for sign-off");
  await aisha.getByLabel("New task in To do").press("Enter");
  await aisha.getByRole("link", { name: "Brand guide for sign-off", exact: true }).click();
  const panel = aisha.getByRole("dialog");
  await panel.waitFor();
  const files = panel.locator('[data-attachments="task"]');
  await files.scrollIntoViewIfNeeded();
  await files.getByLabel("Choose files to attach").setInputFiles([
    { name: "logo.png", mimeType: "image/png", buffer: PNG },
    { name: "Brand guide.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  check("two files upload to the task", (await seen(files.getByRole("link", { name: "logo.png", exact: true }))) && (await seen(files.getByRole("link", { name: "Brand guide.pdf", exact: true }))));
  const png = await one("select id, storage_key, size, sha256, content_type from files where name = 'logo.png'");
  check("the file is recorded with its size, type and checksum", Number(png.size) === PNG.length && png.content_type === "image/png" && png.sha256 === crypto.createHash("sha256").update(PNG).digest("hex"));
  check("the bytes are in private storage, outside anything the web server serves", fs.existsSync(path.join(FILES_DIR, png.storage_key)) && !FILES_DIR.includes(`${path.sep}public`));

  // Opening: the app checks access, then redirects to a link that is signed and expires.
  const hop = await raw(aisha, `/api/files/${png.id}`);
  const signed = new URL(hop.headers.location || "/", BASE);
  const secondsLeft = Number(signed.searchParams.get("exp")) - Date.now() / 1000;
  check("opening a file redirects to a signed link that expires in five minutes", hop.status === 302 && signed.searchParams.has("sig") && secondsLeft <= 300 && secondsLeft > 240, `${hop.status} ${hop.headers.location}`);
  const opened = await raw(null, signed.toString());
  check("the signed link returns the file, byte for byte", opened.status === 200 && Buffer.compare(opened.buffer, PNG) === 0 && opened.headers["content-type"] === "image/png", `${opened.status} ${opened.headers["content-type"]}`);
  check("the link itself is the permission: it works without a session, like a link to a bucket", opened.status === 200);
  const tampered = new URL(signed);
  tampered.searchParams.set("key", png.storage_key.replace("logo.png", "other.png"));
  const longer = new URL(signed);
  longer.searchParams.set("exp", String(Number(signed.searchParams.get("exp")) + 86400));
  const unsigned = new URL(signed);
  unsigned.searchParams.delete("sig");
  check("a link changed to point at another file, to last longer, or without its signature is refused", (await raw(null, tampered.toString())).status === 403 && (await raw(null, longer.toString())).status === 403 && (await raw(null, unsigned.toString())).status === 403);
  // A correctly signed link whose time has passed, made here with the walkthrough's own app secret.
  const key = Buffer.from(crypto.hkdfSync("sha256", APP_SECRET, "tde-suite", "files", 32));
  const sign = (l) => crypto.createHmac("sha256", key).update([l.key, l.exp, l.name, l.type, l.inline].join("\n")).digest("base64url");
  const linkFor = (l) => `${BASE}/api/files/local?${new URLSearchParams({ ...l, sig: sign(l) }).toString()}`;
  const stillGood = { key: png.storage_key, exp: String(Math.floor(Date.now() / 1000) + 60), name: "logo.png", type: "image/png", inline: "1" };
  check("control: a link signed the same way with time left works", (await raw(null, linkFor(stillGood))).status === 200);
  check("an expired link is refused even with a valid signature", (await raw(null, linkFor({ ...stillGood, exp: String(Math.floor(Date.now() / 1000) - 5) }))).status === 403);

  // Who may ask for a link at all.
  const anonFile = await raw(null, `/api/files/${png.id}`);
  check("without signing in, the app gives out no link", anonFile.status === 404 && !anonFile.headers.location);
  check("a Sales rep, who has no access to projects, gets no link", (await raw(tomas, `/api/files/${png.id}`)).status === 404);
  const client = await login(browser, "client@example.com");
  check("a client user gets no link, even for their own project's task", (await raw(client, `/api/files/${png.id}`)).status === 404);
  const taskId = (await one("select entity_id from files where id = $1", [png.id])).entity_id;
  const upload = (page, name, body) => raw(page, `/api/files/upload?entity=task&id=${taskId}&name=${encodeURIComponent(name)}`, { method: "POST", body, headers: { "content-type": "application/octet-stream" } });
  check("control: the task's own member can upload this way", (await upload(aisha, "note.txt", Buffer.from("hello"))).status === 201);
  const refusedUpload = await upload(tomas, "x.txt", Buffer.from("x"));
  check("the Sales rep cannot upload to that task either", refusedUpload.status === 404 && (await one("select count(*)::int as n from files where name = 'x.txt'")).n === 0, String(refusedUpload.status));
  check("uploading needs a signed-in person", (await upload(null, "x.txt", Buffer.from("x"))).status === 401);
  const crossSite = await raw(aisha, `/api/files/upload?entity=task&id=${taskId}&name=y.txt`, { method: "POST", body: Buffer.from("y"), headers: { origin: "https://evil.example" } });
  check("an upload sent from another site is refused", crossSite.status === 403);

  // Preview, versions, types, size limit.
  await files.getByRole("button", { name: "Preview logo.png" }).click();
  const preview = aisha.getByRole("dialog", { name: "Preview of logo.png" });
  check("an image previews in the page", (await seen(preview.locator("img"))) && (await preview.locator("img").evaluate((img) => new Promise((resolve) => (img.complete ? resolve(img.naturalWidth > 0) : (img.onload = () => resolve(true), img.onerror = () => resolve(false)))))));
  await preview.getByRole("button", { name: "Close" }).click();
  const follow = async (page, url) => raw(null, new URL((await raw(page, url)).headers.location || "/", BASE).toString());
  const pdfOpen = await follow(aisha, `/api/files/${(await one("select id from files where name = 'Brand guide.pdf'")).id}`);
  check("a PDF opens in the browser, in a new tab", pdfOpen.status === 200 && pdfOpen.headers["content-type"] === "application/pdf" && /^inline/.test(pdfOpen.headers["content-disposition"]) && (await files.getByRole("link", { name: "Brand guide.pdf", exact: true }).getAttribute("target")) === "_blank", `${pdfOpen.status} ${pdfOpen.headers["content-type"]} ${pdfOpen.headers["content-disposition"]}`);
  await shot(aisha, "m5-04-task-files");
  await files.getByLabel("Choose files to attach").setInputFiles([{ name: "logo.png", mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.from("v2")]) }]);
  check("uploading the same name again adds version 2", await seen(files.locator(".chip", { hasText: "v2" })));
  await files.locator("summary", { hasText: "1 earlier version" }).click();
  const versions = await all("select id, version, size from files where name = 'logo.png' order by version");
  const v1 = await follow(aisha, `/api/files/${versions[0].id}?download=1`);
  check("and the earlier version is kept and still downloads", versions.length === 2 && (await seen(files.getByRole("link", { name: "Download logo.png version 1" }))) && Buffer.compare(v1.buffer, PNG) === 0 && /^attachment/.test(v1.headers["content-disposition"]), `${versions.length} ${v1.status}`);
  await files.getByLabel("Choose files to attach").setInputFiles([{ name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>document.title='ran'</script>") }]);
  await files.getByRole("link", { name: "page.html", exact: true }).waitFor();
  const html = await follow(aisha, `/api/files/${(await one("select id from files where name = 'page.html'")).id}`);
  check("a web page or script is only ever downloaded, never shown", html.headers["content-type"] === "application/octet-stream" && /^attachment/.test(html.headers["content-disposition"]) && html.headers["x-content-type-options"] === "nosniff", JSON.stringify(html.headers).slice(0, 300));

  await owner.goto(BASE + "/admin/system");
  check("the admin page shows where files are kept and how much is stored", (await seen(owner.getByText(/files stored/))) && (await seen(owner.getByLabel("Largest file, in MB"))));
  check("the limit starts at 100 MB", (await owner.getByLabel("Largest file, in MB").inputValue()) === "100");
  await owner.getByLabel("Largest file, in MB").fill("1");
  await owner.getByRole("button", { name: "Save limit" }).click();
  await owner.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  await aisha.reload();
  await aisha.getByRole("dialog").locator('[data-attachments="task"]').waitFor();
  await aisha.waitForLoadState("networkidle");
  await aisha.getByRole("dialog").locator('[data-attachments="task"]').getByLabel("Choose files to attach").setInputFiles([{ name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(1024 * 1024 + 2000, 7) }]);
  check("a file over the configured limit is refused, with the limit named", await seen(aisha.getByRole("alert").filter({ hasText: "larger than the 1 MB limit" })));
  check("and nothing of it is kept", (await one("select count(*)::int as n from files where name = 'big.bin'")).n === 0);
  await owner.reload();
  await owner.getByLabel("Largest file, in MB").fill("100");
  await owner.getByRole("button", { name: "Save limit" }).click();
  await owner.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  check("the limit is put back to 100 MB", (await one("select max_upload_mb from workspace")).max_upload_mb === 100);

  // Other records, the Drive link, removing.
  await owner.goto(`${BASE}/clients/${maple.id}`);
  const clientFiles = owner.locator('[data-attachments="client"]');
  await owner.waitForLoadState("networkidle"); // the file chooser must be live before a file is handed to it
  await clientFiles.getByLabel("Choose files to attach").setInputFiles([{ name: "Signed agreement.pdf", mimeType: "application/pdf", buffer: PDF }]);
  check("files attach to other records too, here a client", await seen(clientFiles.getByRole("link", { name: "Signed agreement.pdf" })));
  const drive = owner.locator("form", { has: owner.getByLabel("Google Drive folder address") });
  if (!(await drive.isVisible())) await owner.getByText(/Link a Google Drive folder|Change the link/).first().click();
  await owner.getByLabel("Google Drive folder address").fill("https://example.com/not-drive");
  await drive.getByRole("button", { name: "Save link" }).click();
  check("only a Google Drive address is accepted as the folder link", await seen(owner.getByText(/Paste the address of a Google Drive folder/)));
  await owner.getByLabel("Google Drive folder address").fill("https://drive.google.com/drive/folders/1AbCdEfGhIjK");
  await drive.getByRole("button", { name: "Save link" }).click();
  const driveLink = owner.getByRole("link", { name: "Open the Google Drive folder" });
  check("the client's Drive folder opens from the record", (await seen(driveLink)) && (await driveLink.getAttribute("href")) === "https://drive.google.com/drive/folders/1AbCdEfGhIjK");
  await clientFiles.getByRole("button", { name: "Remove" }).click();
  await clientFiles.getByRole("button", { name: "Confirm remove" }).click();
  await clientFiles.getByRole("link", { name: "Signed agreement.pdf", exact: true }).waitFor({ state: "detached" });
  const removed = await one("select count(*)::int as n from files where name = 'Signed agreement.pdf'");
  check("removing a file takes it out of the record and out of storage", removed.n === 0 && !fs.readdirSync(path.join(FILES_DIR, "client"), { recursive: true }).some((f) => String(f).includes("Signed-agreement")));
  await owner.goto(BASE + "/admin/audit");
  check("uploads and removals are in the audit log", (await seen(owner.getByText(/logo\.png/).first())) && (await seen(owner.getByText(/Signed agreement\.pdf/).first())));

  // =========================================================================
  section("Notifications: channels per event, instant email, digest, quiet hours");
  // =========================================================================
  // The time on the clock in Karachi, some minutes from now, as a time field takes it.
  const clock = (offsetMinutes) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + offsetMinutes * 60000));
  const taskTitle = "Brand guide for sign-off";
  const assign = async (name, on) => {
    await owner.goto(`${BASE}/projects/${project.id}`);
    await owner.getByRole("link", { name: taskTitle, exact: true }).click();
    const p = owner.getByRole("dialog");
    await p.waitFor();
    await p.locator("section[aria-labelledby='assignees-title'] summary").click();
    const box = p.getByRole("checkbox", { name: new RegExp(name) });
    if (on) await box.check();
    else await box.uncheck();
    await owner.waitForTimeout(700);
  };
  const saveNotifications = async (page, change) => {
    await page.goto(BASE + "/account/notifications");
    await page.getByRole("button", { name: "Save notification settings" }).waitFor();
    await change(page);
    await page.getByRole("button", { name: "Save notification settings" }).click();
    await page.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  };

  await aisha.goto(BASE + "/account/notifications");
  check("each person chooses per event: in the app, by email, and browser push", (await seen(aisha.getByLabel("Assigned to me: in the app"))) && (await seen(aisha.getByLabel("Assigned to me: by email"))) && (await seen(aisha.getByLabel("Assigned to me: browser push"))));
  check("quiet hours start at 22:00 to 08:00", (await aisha.getByLabel("Quiet hours from").inputValue()) === "22:00" && (await aisha.getByLabel("Until").inputValue()) === "08:00");
  check("events of modules that are not built yet are not offered", (await aisha.getByText("Message received").count()) === 0 && (await aisha.getByText("Meeting booked").count()) === 0);
  check("without push keys on the server, push says so instead of failing", await seen(aisha.getByText(/Browser push is not set up on the server yet/)));
  await aisha.getByLabel("Your time zone").fill("Mars/Olympus");
  await aisha.getByRole("button", { name: "Save notification settings" }).click();
  check("a time zone that does not exist is refused", await seen(aisha.locator(".alert-error", { hasText: "time zone" })));

  // Instant email, with quiet hours off so the time of day does not matter.
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Your time zone").fill("Asia/Karachi");
    await page.getByLabel("Hold emails and pushes during quiet hours").uncheck();
    await page.getByLabel("Assigned to me: by email").selectOption("instant");
  });
  let mark = mailCount();
  await assign("Aisha Bello", true);
  const instant = await waitForMail("aisha@example.com", /assigned you/, { after: mark });
  check("an assignment set to email straight away arrives within seconds", Boolean(instant) && /Brand guide for sign-off/.test(instant.subject));
  check("the email links back to the task", Boolean(linkIn(instant, "/projects/")));
  await aisha.goto(BASE + "/inbox");
  check("and is in the notification centre, unread", await seen(aisha.locator("li", { hasText: /assigned you .*Brand guide for sign-off/ }).getByText("(unread)")));

  // Quiet hours: nothing is emailed while they last; the inbox still updates.
  await assign("Aisha Bello", false);
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Hold emails and pushes during quiet hours").check();
    await page.getByLabel("Quiet hours from").fill(clock(-60));
    await page.getByLabel("Until").fill(clock(120));
  });
  mark = mailCount();
  const unreadBefore = (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and kind = 'assigned'")).n;
  await assign("Aisha Bello", true);
  await sleep(5000);
  const held = await one("select n.deliver_after, n.email_done_at from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and kind = 'assigned' order by n.created_at desc limit 1");
  const waitMinutes = (new Date(held.deliver_after) - Date.now()) / 60000;
  check("during quiet hours the email is held until they end", !mailbox().slice(mark).some((m) => /aisha@/.test(m.to) && /assigned you/.test(m.subject)) && held.email_done_at === null && waitMinutes > 100 && waitMinutes <= 121, `${waitMinutes} done=${held.email_done_at} mails=${JSON.stringify(mailbox().slice(mark).map((m) => [m.to, m.subject]))}`);
  check("while the app's inbox updates at once", (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and kind = 'assigned'")).n === unreadBefore + 1);

  // A channel switched off entirely.
  await assign("Aisha Bello", false);
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Hold emails and pushes during quiet hours").uncheck();
    await page.getByLabel("Assigned to me: in the app").uncheck();
    await page.getByLabel("Assigned to me: by email").selectOption("off");
    await page.getByLabel("Assigned to me: browser push").uncheck();
  });
  const countBefore = (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and kind = 'assigned'")).n;
  await assign("Aisha Bello", true);
  check("an event with every channel off raises nothing", (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and kind = 'assigned'")).n === countBefore);

  // The daily digest, at the person's chosen time. The worker looks once a minute; the same job
  // is run on demand here so the walkthrough does not wait for the minute to come round.
  const runDigests = () => runScript("worker.ts", ["--once", "digests"]);
  const digestsTo = (address, from) => mailbox().slice(from).filter((m) => m.to.includes(address) && /Your daily digest/.test(m.html));
  // Whether today's digest went out when the worker started depends on the time of day the walkthrough
  // runs at. Either way this part starts clean: nothing left waiting for a digest, and none recorded for today.
  await db.query("update notifications set email_done_at = now() where email_mode = 'digest' and email_done_at is null and user_id = (select id from users where email = 'aisha@example.com')");
  await db.query("update users set last_digest_on = null where email = 'aisha@example.com'");
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Comment on my item: by email").selectOption("digest");
    await page.getByLabel("Daily digest at").fill(clock(10));
  });
  mark = mailCount();
  await owner.goto(`${BASE}/projects/${project.id}`);
  await owner.getByRole("link", { name: taskTitle, exact: true }).click();
  await owner.getByRole("dialog").getByRole("textbox", { name: "Comment" }).fill("Please check the logo spacing.");
  await owner.getByRole("dialog").getByRole("button", { name: "Post comment" }).click();
  await owner.getByRole("dialog").getByText("Please check the logo spacing.").waitFor();
  runDigests();
  await sleep(3000);
  check("before the chosen time no digest is sent", digestsTo("aisha@", mark).length === 0 && !mailbox().slice(mark).some((m) => /aisha@/.test(m.to) && /commented on/.test(m.subject)));
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Daily digest at").fill(clock(-1));
    await page.getByLabel("Hold emails and pushes during quiet hours").check();
    await page.getByLabel("Quiet hours from").fill(clock(-60));
    await page.getByLabel("Until").fill(clock(120));
  });
  runDigests();
  await sleep(3000);
  check("nor during quiet hours, even when the time has come", digestsTo("aisha@", mark).length === 0);
  await saveNotifications(aisha, async (page) => {
    await page.getByLabel("Hold emails and pushes during quiet hours").uncheck();
  });
  const digestRun = runDigests();
  const digest = await until(() => digestsTo("aisha@", mark)[0], { timeout: 20000 });
  check("once the time has come, the comment arrives in one digest email", Boolean(digest) && /commented on/.test(digest.text) && /1 update/.test(digest.subject), digest ? digest.subject : digestRun.out.slice(0, 300));
  check("no separate email was sent for the comment", !mailbox().slice(mark).some((m) => /aisha@/.test(m.to) && /commented on/.test(m.subject)));
  runDigests();
  await sleep(3000);
  check("the digest goes out once a day", digestsTo("aisha@", mark).length === 1 && (await one("select last_digest_on::text as d from users where email = 'aisha@example.com'")).d !== null);

  // The notification centre: filters by module, unread only, mark all read.
  await aisha.goto(BASE + "/inbox");
  const inbox = aisha.locator("main");
  check("the inbox filters by module", (await seen(inbox.getByRole("link", { name: /^Projects/ }))) && (await seen(inbox.getByRole("link", { name: /^Sales/ }))) && (await seen(inbox.getByRole("link", { name: /^Finance/ }))) && (await seen(inbox.getByRole("link", { name: /^People/ }))));
  await inbox.getByRole("link", { name: /^People/ }).click();
  await aisha.waitForURL(/module=people/);
  check("a module with nothing in it says so", await seen(inbox.getByText("Nothing yet")));
  await inbox.getByRole("link", { name: /^Projects/ }).click();
  await aisha.waitForURL(/module=projects/);
  await inbox.locator("li").first().waitFor();
  check("a module filter lists that module's notifications", (await inbox.locator("li", { hasText: "Brand guide for sign-off" }).count()) > 0);
  await inbox.getByRole("link", { name: "Show unread only" }).click();
  await aisha.waitForURL(/show=unread/);
  await inbox.locator("li").first().waitFor();
  const unreadCount = await inbox.locator("li").count();
  await inbox.getByRole("button", { name: "Mark Projects as read" }).click();
  check("mark as read clears the unread list for that module", unreadCount > 0 && (await seen(inbox.getByText("Nothing unread"))));
  await aisha.reload();
  await aisha.locator('aside a[href="/inbox"]').waitFor();
  const badge = Number(((await aisha.locator('aside a[href="/inbox"]').innerText()).match(/\d+/) || ["0"])[0]);
  check("and the navigation badge shows what is still unread", badge === (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'aisha@example.com' and n.read_at is null and n.in_app")).n, String(badge));
  // Someone with unread items in several modules, to use "mark all".
  await owner.goto(BASE + "/inbox");
  const ownerInbox = owner.locator("main");
  const unreadOwner = (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'owner@example.com' and n.read_at is null and n.in_app")).n;
  await ownerInbox.getByRole("button", { name: "Mark all as read" }).click();
  await ownerInbox.getByRole("button", { name: "Mark all as read" }).waitFor({ state: "detached" });
  check("mark all as read leaves nothing unread", unreadOwner > 0 && (await one("select count(*)::int as n from notifications n join users u on u.id = n.user_id where u.email = 'owner@example.com' and n.read_at is null and n.in_app")).n === 0);

  // =========================================================================
  section("Email: sender, sending domain, log, do-not-email, bounces");
  // =========================================================================
  await owner.goto(BASE + "/admin/email");
  check("the email page says whether email is being sent", await seen(owner.locator('[data-email-ready="true"]')));
  await owner.getByLabel("Sender name").fill("The Digital Elites");
  await owner.getByLabel("Address for invitations and notifications").fill("notifications@mail.example.test");
  await owner.getByLabel("Address for campaigns").fill("notifications@mail.example.test");
  await owner.getByRole("button", { name: "Save sender settings" }).click();
  check("transactional and marketing email must use different addresses", await seen(owner.locator(".alert-error", { hasText: "different address" })));
  await owner.getByLabel("Address for campaigns").fill("news@updates.example.test");
  await owner.getByLabel("Replies go to").fill("hello@example.test");
  await owner.getByRole("button", { name: "Save sender settings" }).click();
  await owner.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  mark = mailCount();
  await owner.getByRole("button", { name: "Send me a test email" }).click();
  const test = await waitForMail("owner@example.com", /Test email/, { after: mark });
  check("a test email goes out from the saved sender, with the reply address", Boolean(test) && test.from === "The Digital Elites <notifications@mail.example.test>" && test.replyTo === "hello@example.test", test ? `${test.from} / ${test.replyTo}` : "none");

  await owner.getByRole("textbox", { name: "Sending domain" }).fill("not a domain");
  await owner.getByRole("button", { name: "Get the DNS records" }).click();
  check("a sending domain must be a domain name", await seen(owner.locator(".alert-error", { hasText: "Enter a domain name" })));
  await owner.getByRole("textbox", { name: "Sending domain" }).fill("mail.example.test");
  await owner.getByRole("button", { name: /Get the DNS records|Change the domain/ }).click();
  const records = owner.locator("[data-dns-records]");
  check("the domain screen lists the DNS records to add, DMARC included", (await seen(records.locator("tr", { hasText: "DMARC" }).getByText("_dmarc.mail.example.test"))) && (await seen(records.getByText("v=DMARC1; p=none; rua=mailto:dmarc@mail.example.test"))));
  await owner.getByRole("button", { name: "Check records" }).click();
  check("the check button looks the records up and reports what is missing", (await seen(records.locator("tr", { hasText: "DMARC" }).getByText("Missing"), 20000)) && (await seen(owner.getByText(/Last checked/))));
  await shot(owner, "m5-05-email-settings");

  const log = owner.locator("[data-email-log]");
  check("every email is in the log with its kind and status", (await seen(log.locator("tr", { hasText: "noor@example.com" }).getByText("Invitation").first())) && (await seen(log.locator("tr", { hasText: "Test email" }).getByText(/sent/i))));
  check("the text of a sent email is not kept", (await one("select count(*)::int as n from email_messages where status = 'sent' and (html is not null or text is not null)")).n === 0);
  const noorId = (await one("select id from users where email = 'noor@example.com'")).id;
  await owner.goto(`${BASE}/people/${noorId}`);
  const history = owner.locator("[data-email-history]");
  await history.locator("summary").click();
  check("and on the record of the person it went to", await seen(history.getByText(/invited you/)));

  // A bounce reported by the provider puts the address on the do-not-email list.
  const bounced = await one("select provider_id, to_address from email_messages where to_address = 'lena@example.com' and template = 'invite' order by created_at desc limit 1");
  const post = async (payload, { secret = WEBHOOK_SECRET, age = 0 } = {}) => {
    const body = JSON.stringify(payload);
    const id = `msg_${crypto.randomBytes(6).toString("hex")}`;
    const timestamp = String(Math.floor(Date.now() / 1000) - age);
    const signature = `v1,${crypto.createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
    return owner.context().request.post(`${BASE}/api/webhooks/email`, { data: body, headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature } });
  };
  const bounce = { type: "email.bounced", data: { email_id: bounced.provider_id, to: ["lena@example.com"], bounce: { type: "Permanent", subType: "General", message: "Mailbox does not exist" } } };
  const forged = await post(bounce, { secret: `whsec_${Buffer.from("someone-elses-secret-0123456789ab").toString("base64")}` });
  const stale = await post(bounce, { age: 3600 });
  check("a bounce report with a wrong signature, or an old one replayed, is refused", forged.status() === 401 && stale.status() === 401 && (await one("select count(*)::int as n from email_suppressions")).n === 0);
  const soft = await post({ type: "email.bounced", data: { email_id: bounced.provider_id, to: ["lena@example.com"], bounce: { type: "Transient", message: "Mailbox full" } } });
  check("a temporary bounce does not block the address", soft.status() === 200 && (await one("select count(*)::int as n from email_suppressions")).n === 0);
  const accepted = await post(bounce);
  check("a signed permanent bounce is accepted", accepted.status() === 200);
  await owner.goto(BASE + "/admin/email");
  check("the address is on the do-not-email list as bounced", await seen(owner.locator("li", { hasText: "lena@example.com" }).getByText(/Bounced/)));
  check("and the email is marked bounced in the log", await seen(log.locator("tr", { hasText: "lena@example.com" }).getByText("bounced").first()));
  const complaint = await post({ type: "email.complained", data: { email_id: "unknown-id", to: ["Grumpy@Example.com"] } });
  await owner.reload();
  check("a spam complaint blocks the address too", complaint.status() === 200 && (await seen(owner.locator("li", { hasText: "grumpy@example.com" }).getByText(/Marked as spam/))));
  await owner.getByLabel("Stop emailing an address").fill("manual@example.com");
  await owner.getByRole("button", { name: "Add", exact: true }).click();
  check("an admin can block an address by hand", await seen(owner.locator("li", { hasText: "manual@example.com" }).getByText(/Added by hand/)));
  mark = mailCount();
  await owner.goto(BASE + "/admin/team");
  await invite.getByLabel("Name").fill("Blocked Person");
  await invite.getByLabel("Email").fill("manual@example.com");
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await owner.getByText("Invitation sent to manual@example.com").waitFor();
  const suppressed = await until(async () => (await one("select status from email_messages where to_address = 'manual@example.com' order by created_at desc limit 1"))?.status === "suppressed", { timeout: 15000 });
  check("nothing is sent to a blocked address: the email is stopped and marked", suppressed && !mailbox().slice(mark).some((m) => /manual@/.test(m.to)));
  await owner.goto(BASE + "/admin/email");
  check("and the log says why", await seen(log.locator("tr", { hasText: "manual@example.com" }).getByText(/do-not-email list/)));
  await owner.locator("li", { hasText: "lena@example.com" }).getByRole("button", { name: "Allow again" }).click();
  await owner.locator("li", { hasText: "lena@example.com" }).getByRole("button", { name: "Confirm" }).click();
  check("and allow one again", await L.gone(owner.locator("li", { hasText: "lena@example.com" })));

  // =========================================================================
  section("4. The nightly backup runs, and restores on staging");
  // =========================================================================
  const health = await owner.context().request.get(`${BASE}/api/health`);
  check("the health address answers for uptime monitors", health.status() === 200 && (await health.json()).ok === true);
  await owner.goto(BASE + "/admin/system");
  check("the admin page shows the background worker is running", await seen(owner.locator('[data-worker-alive="true"]')));
  const nightly = await one("select job, period::text, detail from job_runs where job = 'nightly-backup'");
  const firstRun = await one("select status, location, size_bytes, sha256 from backup_runs order by started_at asc limit 1");
  const day = nightly ? nightly.period : "";
  check("the nightly backup ran by itself after the worker started", Boolean(nightly) && firstRun.status === "ok" && Number(firstRun.size_bytes) > 10000, JSON.stringify(firstRun));
  check("the backup file and its manifest are in the backup store", fs.existsSync(path.join(BACKUP_DIR, "daily", `tde-${day}.dump`)) && fs.existsSync(path.join(BACKUP_DIR, "daily", `tde-${day}.json`)));
  check("the page shows the run as done, with its size", (await seen(owner.locator('[data-backup-ok="true"]'))) && (await seen(owner.locator("[data-backup-runs] tr", { hasText: "Done" }))));
  check("it does not run twice in one night", (await one("select count(*)::int as n from backup_runs")).n === 1);

  // Old backups are pruned by the retention rule when the next one is taken.
  for (const name of ["daily/tde-2026-01-05.dump", "daily/tde-2026-01-05.json", "weekly/tde-2026-01-04.dump", "weekly/tde-2026-01-04.json"]) {
    fs.mkdirSync(path.dirname(path.join(BACKUP_DIR, name)), { recursive: true });
    fs.writeFileSync(path.join(BACKUP_DIR, name), "old");
  }
  const recentWeekly = `weekly/tde-${new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10)}.dump`;
  fs.writeFileSync(path.join(BACKUP_DIR, recentWeekly), "kept");
  await owner.getByRole("button", { name: "Back up now" }).click();
  await owner.getByText(/Requested/).waitFor();
  const second2 = await until(async () => (await one("select count(*)::int as n from backup_runs where status = 'ok'")).n >= 2, { timeout: 30000 });
  check("Back up now takes a backup within seconds", second2);
  const lastRun = await one("select pruned, sha256, size_bytes from backup_runs order by started_at desc limit 1");
  check("backups older than 30 days, and weekly ones older than 6 months, are removed; a 100-day-old weekly copy is kept", lastRun.pruned === 4 && !fs.existsSync(path.join(BACKUP_DIR, "daily/tde-2026-01-05.dump")) && !fs.existsSync(path.join(BACKUP_DIR, "weekly/tde-2026-01-04.dump")) && fs.existsSync(path.join(BACKUP_DIR, recentWeekly)), JSON.stringify(lastRun));
  const manifest = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, "daily", `tde-${day}.json`), "utf8"));
  const dumpBytes = fs.readFileSync(path.join(BACKUP_DIR, "daily", `tde-${day}.dump`));
  check("the manifest records the checksum, the migrations and the row counts", manifest.sha256 === crypto.createHash("sha256").update(dumpBytes).digest("hex") && manifest.sha256 === lastRun.sha256 && manifest.migrations === MIGRATIONS && manifest.counts.users === (await one("select count(*)::int as n from users")).n && manifest.counts.files === (await one("select count(*)::int as n from files")).n, JSON.stringify(manifest));
  await owner.reload();
  await shot(owner, "m5-06-backups");

  // Restore into the staging database and check it against the manifest.
  const overLive = runScript("restore.ts", ["--to", DATABASE_URL]);
  check("the restore refuses to write over the live database", overLive.code !== 0 && /live database/.test(overLive.out), overLive.out.slice(0, 200));
  const damagedDir = fs.mkdtempSync(path.join(os.tmpdir(), "tde-damaged-"));
  fs.cpSync(BACKUP_DIR, damagedDir, { recursive: true });
  const damagedFile = path.join(damagedDir, "daily", `tde-${day}.dump`);
  const bytes = fs.readFileSync(damagedFile);
  bytes[bytes.length - 20] ^= 0xff;
  fs.writeFileSync(damagedFile, bytes);
  const damaged = runScript("restore.ts", [], { BACKUP_DIR: damagedDir });
  const stagingBefore = new Client({ connectionString: STAGING_DATABASE_URL });
  await stagingBefore.connect();
  const untouched = (await stagingBefore.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'")).rows[0].n;
  await stagingBefore.end();
  check("a damaged backup file is caught by its checksum before anything is restored", damaged.code !== 0 && /does not match the checksum/.test(damaged.out) && untouched === 0, damaged.out.slice(0, 300));
  const restored = runScript("restore.ts");
  console.log(restored.out.split("\n").filter((l) => l.trim()).map((l) => `      ${l}`).join("\n"));
  check("the backup restores into the staging database and matches its manifest", restored.code === 0 && /RESTORE OK/.test(restored.out), restored.out.slice(-400));
  const staging = new Client({ connectionString: STAGING_DATABASE_URL });
  await staging.connect();
  const stagingRow = (await staging.query("select (select count(*)::int from users) as users, (select count(*)::int from tasks) as tasks, (select count(*)::int from files) as files, (select name from users where email = 'noor@example.com') as noor, (select count(*)::int from drizzle.__drizzle_migrations) as migrations")).rows[0];
  await staging.end();
  const liveRow = await one("select (select count(*)::int from users) as users, (select count(*)::int from tasks) as tasks");
  check("staging holds the same people, tasks, files and migrations as the backup", stagingRow.users === manifest.counts.users && stagingRow.tasks === manifest.counts.tasks && stagingRow.files === manifest.counts.files && stagingRow.noor === "Noor Hassan" && stagingRow.migrations === MIGRATIONS && liveRow.users >= stagingRow.users, JSON.stringify(stagingRow));

  // The restored copy is a working suite: start the app on it and sign in.
  const stagingPort = String(Number(new URL(BASE).port) + 1);
  const stagingApp = spawn("node", [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", stagingPort, "-H", "127.0.0.1"], {
    cwd: ROOT,
    env: { ...env, DATABASE_URL: STAGING_DATABASE_URL, APP_URL: `http://127.0.0.1:${stagingPort}`, EMAIL_PROVIDER: "", BACKUP_DRIVER: "", FILES_DIR: path.join(OUT, "staging-files") },
    stdio: ["ignore", fs.openSync(path.join(OUT, "staging.log"), "a"), fs.openSync(path.join(OUT, "staging.log"), "a")],
  });
  fs.writeFileSync(path.join(OUT, "staging.pid"), String(stagingApp.pid));
  try {
    const STAGING = `http://127.0.0.1:${stagingPort}`;
    const up = await until(async () => fetch(`${STAGING}/api/health`).then((r) => r.ok, () => false), { timeout: 30000, every: 500 });
    check("the app starts on the restored staging database", up);
    const sPage = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await sPage.goto(`${STAGING}/login`);
    await sPage.getByLabel("Email").fill("owner@example.com");
    await sPage.getByLabel("Password").fill(PW);
    await sPage.getByRole("button", { name: "Sign in" }).click();
    await sPage.waitForURL("**/login/verify");
    await sPage.getByLabel("Code").fill(await nextCode("owner@example.com"));
    await sPage.getByRole("button", { name: "Verify and sign in" }).click();
    await settled(sPage);
    check("the owner signs in on staging with the same password and authenticator", new URL(sPage.url()).pathname === "/");
    await sPage.goto(`${STAGING}/admin/team`);
    check("staging shows the people invited before the backup", (await seen(sPage.locator("tr", { hasText: "Noor Hassan" }))) && (await seen(sPage.locator("tr", { hasText: "Lena Fischer" }))));
    await sPage.goto(`${STAGING}/projects/${project.id}`);
    check("and the task with its files listed", await seen(sPage.getByRole("link", { name: taskTitle, exact: true })));
    await sPage.goto(`${STAGING}/admin/email`);
    check("staging sends no email", await seen(sPage.locator('[data-email-ready="false"]')));
    await sPage.goto(`${STAGING}/admin/audit`);
    check("the audit log came across too, up to the request for this backup", await seen(sPage.getByText(/asked for a backup now/).first()));
  } finally {
    stagingApp.kill();
    fs.rmSync(path.join(OUT, "staging.pid"), { force: true });
  }

  // The command-line reset for an owner who has lost phone and codes.
  const cli = runScript("reset-two-factor.ts", ["noor@example.com"]);
  check("a locked-out person's two-factor can be reset from the server", cli.code === 0 && (await one("select totp_enabled_at, totp_secret from users where email = 'noor@example.com'")).totp_enabled_at === null, cli.out.slice(0, 200));

  await db.end();
  await finish(browser, errors);
})().catch(fail);
