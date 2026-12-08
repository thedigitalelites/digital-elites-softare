// Sales walkthrough: enquiry form, leads, pipeline, deals, quotes hand-over,
// reports, exports, and what each role can see.
// Run after: e2e/reset.sh seed
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "./lib.mjs";
const { chromium, BASE, check, seen, gone, notFound, download, finish, fail } = L;
const iso = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const login = async (browser, email) => {
  const page = await L.login(browser, email);
  return { ctx: page.context(), page };
};

async function enquire(page, { name, email, company, message, trap }) {
  await page.goto(BASE + "/enquiry");
  await page.getByLabel("Your name").waitFor();
  if (name) await page.getByLabel("Your name").fill(name);
  if (email) await page.getByLabel("Email").fill(email);
  if (company) await page.getByLabel(/^Company/).fill(company);
  if (message) await page.getByLabel("What do you need help with?").fill(message);
  if (trap) await page.locator("#enquiry-website").evaluate((el) => { el.value = "http://spam.example"; });
  await page.getByRole("button", { name: "Send enquiry" }).click();
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page, who) => {
    page.on("pageerror", (e) => errors.push(`${who} pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(`${who} console: ${m.text().slice(0, 200)}`); });
  };

  // ---- The enquiry form is off until an admin turns it on
  const anonCtx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const anon = await anonCtx.newPage();
  await anon.goto(BASE + "/enquiry");
  check("enquiry form is a not-found page while switched off", await notFound(anon));

  // ---- Owner: settings
  const { page } = await login(browser, "owner@example.com");
  watch(page, "owner");
  await page.goto(BASE + "/admin/sales");
  await page.getByRole("switch", { name: "Public enquiry form" }).click();
  check("admin can switch the enquiry form on", await seen(page.getByText("The form is on at")));

  const addStage = page.locator("div.rounded-xl", { has: page.getByRole("heading", { name: "Add a stage" }) });
  await addStage.getByLabel("Stage name").fill("Verbal yes");
  await addStage.getByLabel("Chance of winning, %").fill("150");
  await addStage.getByRole("button", { name: "Add stage" }).click();
  check("stage probability over 100 is refused", await seen(addStage.locator(".alert-error", { hasText: "0 to 100" })));
  await addStage.getByLabel("Chance of winning, %").fill("90");
  await addStage.getByRole("button", { name: "Add stage" }).click();
  check("a new pipeline stage is added", await seen(page.locator('ol input[name="name"][value="Verbal yes"]')));

  const addField = page.locator("div.rounded-xl", { has: page.getByRole("heading", { name: "Add a field" }) });
  await addField.getByLabel("Add it to").selectOption("lead");
  await addField.getByLabel("Field name").fill("Budget range");
  await addField.getByLabel("Kind").selectOption("select");
  await addField.getByLabel("Choices, separated by commas").fill("Under 5k, 5k to 15k, Over 15k");
  await addField.getByRole("button", { name: "Add field" }).click();
  check("a custom field is added", await seen(addField.locator(".alert-ok", { hasText: "Budget range added" })));

  // ---- Public enquiry form
  await enquire(anon, {});
  check("enquiry form validates on the server", await seen(anon.locator(".alert-error", { hasText: "Your name is required" })));
  await enquire(anon, { name: "Farah Malik", email: "farah@malikinteriors.example", company: "Malik Interiors", message: "We need a portfolio website with a booking form. Hoping to launch in February." });
  check("a valid enquiry is accepted", await seen(anon.getByText("Thank you. We have your enquiry")));
  await enquire(anon, { name: "Bot Name", email: "bot@spam.example", message: "Buy links", trap: true });
  check("the hidden-field trap answers politely", await seen(anon.getByText("Thank you. We have your enquiry")));
  await enquire(anon, { name: "Second Person", email: "second@example.com", message: "Second enquiry" });
  await anon.getByText("Thank you. We have your enquiry").waitFor();
  await enquire(anon, { name: "Third Person", email: "third@example.com", message: "Third enquiry" });
  await anon.getByText("Thank you. We have your enquiry").waitFor();
  await enquire(anon, { name: "Fourth Person", email: "fourth@example.com", message: "Fourth enquiry" });
  check("a fourth enquiry in ten minutes is rate limited", await seen(anon.locator(".alert-error", { hasText: "several enquiries" })));

  // ---- Leads inbox
  await page.goto(BASE + "/inbox");
  check("sales team is notified of the enquiry", await seen(page.getByText("New website enquiry from Farah Malik")));
  await page.goto(BASE + "/sales/leads");
  await page.getByRole("link", { name: "Farah Malik" }).waitFor();
  check("trapped submission created no lead", (await page.getByRole("link", { name: "Bot Name" }).count()) === 0);
  check("rate-limited submission created no lead", (await page.getByRole("link", { name: "Fourth Person" }).count()) === 0);
  check("leads badge counts new leads", await seen(page.locator('nav[aria-label="Main"] a[href="/sales/leads"]', { hasText: "4" })));
  await page.getByRole("link", { name: "Farah Malik" }).click();
  await page.waitForURL("**/sales/leads/*");
  check("lead page shows the message", await seen(page.getByText("portfolio website with a booking form").first()));
  // The list page stays mounted but hidden after a client-side navigation, so scope to this page's section.
  const leadDetails = page.getByRole("region", { name: "Details" });
  await leadDetails.getByLabel("Budget range").selectOption("5k to 15k");
  await leadDetails.getByRole("button", { name: "Save lead" }).click();
  check("lead saves with a custom field", await seen(leadDetails.locator(".alert-ok", { hasText: "Lead saved" })));
  await page.reload();
  check("custom field value persists", (await page.getByRole("region", { name: "Details" }).getByLabel("Budget range").inputValue()) === "5k to 15k");

  const convert = page.locator("details", { hasText: "Convert to a deal" });
  check("deal name is suggested from the company", (await convert.getByLabel("Deal name").inputValue()) === "Malik Interiors enquiry");
  await convert.getByLabel(/^Value/).fill("not a number");
  await convert.getByRole("button", { name: "Convert to deal" }).click();
  check("a non-numeric value is refused", await seen(convert.locator(".alert-error", { hasText: "Enter the value as a number" })));
  await convert.getByLabel(/^Value/).fill("9,500");
  await convert.getByRole("button", { name: "Convert to deal" }).click();
  await page.waitForURL("**/sales/deals/*");
  const dealUrl = page.url();
  check("converting a lead opens the new deal", await seen(page.getByRole("heading", { name: /Malik Interiors enquiry/ })));
  check("deal carries the value", await seen(page.locator("dd", { hasText: "$9,500" })));
  check("deal links back to its lead", await seen(page.getByRole("link", { name: "lead", exact: true })));
  await page.goto(BASE + "/sales/leads?status=converted");
  check("lead is marked converted", await seen(page.getByRole("link", { name: "Farah Malik" })));
  await page.goto(BASE + "/clients?show=prospects");
  check("the new company is a prospect", await seen(page.getByRole("link", { name: "Malik Interiors" })));
  const prospectUrl = BASE + (await page.getByRole("link", { name: "Lakeside Veterinary Clinic" }).getAttribute("href"));
  await page.goto(BASE + "/clients");
  await page.getByRole("link", { name: "Maple Dental Studio" }).waitFor();
  check("prospects are not listed as clients", (await page.getByRole("link", { name: "Malik Interiors" }).count()) === 0);

  // ---- Promoting a prospect by hand
  await page.goto(BASE + "/clients?show=prospects");
  await page.getByRole("link", { name: "Summit Roofing Co" }).click();
  await page.waitForURL("**/clients/*");
  await page.getByRole("button", { name: "Make this a client now" }).click();
  check("a prospect can be made a client by hand", await seen(page.getByRole("heading", { name: "Portal users" })));
  await page.goto(BASE + "/clients");
  check("the promoted prospect is listed as a client", await seen(page.getByRole("link", { name: "Summit Roofing Co" })));

  // ---- Working a deal
  await page.goto(dealUrl);
  const activity = page.locator("section", { has: page.getByRole("heading", { name: "Activity", exact: true }) });
  await activity.getByLabel("Type").selectOption("call");
  await activity.getByLabel("Summary").fill("Intro call with Farah");
  await activity.getByRole("button", { name: "Log it" }).click();
  check("a call is logged on the deal", await seen(activity.locator("li", { hasText: "Intro call with Farah" })));
  await activity.getByLabel("Type").selectOption("todo");
  await activity.getByLabel("Summary").fill("Send the proposal");
  await activity.getByRole("button", { name: "Log it" }).click();
  check("a to-do needs a due date", await seen(activity.locator(".alert-error", { hasText: "Give the to-do a due date" })));
  await activity.getByLabel("Follow up on").fill(iso(1));
  await activity.getByRole("button", { name: "Add follow-up" }).click();
  check("a follow-up is planned", await seen(activity.getByRole("checkbox", { name: "Mark done: Send the proposal" })));

  await page.getByRole("group", { name: "Stage" }).getByRole("button", { name: /Discovery/ }).click();
  check("stage button moves the deal", await seen(page.getByRole("group", { name: "Stage" }).locator('button[aria-pressed="true"]', { hasText: "Discovery" })));

  const details = page.locator("section", { has: page.getByRole("heading", { name: "Details", exact: true }) });
  await details.getByLabel(/^Value/).fill("10,250.50");
  await details.getByRole("button", { name: "Save deal" }).click();
  check("deal edit saves", await seen(details.locator(".alert-ok", { hasText: "Deal saved" })));
  check("edited value shows to the cent", await seen(page.locator("dd", { hasText: "$10,250.50" })));

  await page.goto(BASE + "/sales/follow-ups");
  const mine = page.getByRole("checkbox", { name: "Mark done: Send the proposal" });
  check("follow-up appears on my list", await seen(mine));
  await mine.click();
  check("ticking a follow-up clears it from the list", await gone(mine));

  // ---- Board
  await page.goto(BASE + "/sales");
  const card = page.getByRole("link", { name: /Malik Interiors enquiry/ });
  await card.waitFor();
  const target = page.locator("section[aria-label^='Negotiation']");
  // The card moves at once and is saved in the background, so wait for the save before reloading.
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.status() === 200);
  await card.dragTo(target);
  await target.getByRole("link", { name: /Malik Interiors enquiry/ }).waitFor({ timeout: 8000 });
  await saved;
  await page.reload();
  check("board drag persists after reload", await seen(page.locator("section[aria-label^='Negotiation']").getByRole("link", { name: /Malik Interiors enquiry/ })));
  await page.screenshot({ path: path.join(L.SHOTS, "w01-pipeline.png") });

  // ---- Won: the handover
  await page.goto(dealUrl);
  const won = page.locator("details", { hasText: "Mark as won" });
  await won.locator("summary").click();
  check("project key is suggested", (await won.getByLabel("Key").inputValue()) === "MIE");
  await won.getByLabel("Key").fill("WEB");
  await won.getByRole("button", { name: "Mark as won" }).click();
  check("a project key already in use is refused", await seen(won.locator(".alert-error", { hasText: "already used" })));
  await page.reload();
  check("a refused handover leaves the deal open", await seen(page.getByRole("group", { name: "Stage" })));
  const won2 = page.locator("details", { hasText: "Mark as won" });
  await won2.locator("summary").click();
  await won2.getByLabel("Time budget in hours").fill("80");
  await won2.getByRole("button", { name: "Mark as won" }).click();
  const projectLink = page.locator("section[aria-label='Outcome']").getByRole("link", { name: "Malik Interiors enquiry" });
  check("winning the deal opens a project", await seen(projectLink));
  await page.screenshot({ path: path.join(L.SHOTS, "w02-deal-won.png"), fullPage: true });
  await projectLink.click();
  await page.waitForURL("**/projects/*");
  const projectUrl = page.url();
  check("project shows the contract value", await seen(page.getByText("Contract value $10,250.50")));
  check("project carries the time budget", await seen(page.getByText(/of 80h budget/)));
  await page.goto(BASE + "/clients");
  check("the prospect became a client", await seen(page.getByRole("link", { name: "Malik Interiors" })));

  // ---- Lost and reopened
  await page.goto(BASE + "/sales");
  await page.getByRole("link", { name: /Website care plan/ }).click();
  await page.waitForURL("**/sales/deals/*");
  const lost = page.locator("details", { hasText: "Mark as lost" });
  await lost.locator("summary").click();
  await lost.getByRole("button", { name: "Mark as lost" }).click();
  check("losing a deal needs a reason", await seen(lost.locator(".alert-error", { hasText: "A reason is required" })));
  await lost.getByLabel("Why was it lost?").fill("Price");
  await lost.getByRole("button", { name: "Mark as lost" }).click();
  check("deal is marked lost with its reason", await seen(page.locator("section[aria-label='Outcome']", { hasText: "Reason: Price" })));
  await page.goto(BASE + "/sales?status=lost");
  check("lost deals are listed with the reason", await seen(page.locator("tr", { hasText: "Website care plan" }).getByText("Price")));
  await page.getByRole("link", { name: /Website care plan/ }).click();
  await page.getByRole("button", { name: "Reopen deal" }).click();
  check("a lost deal can be reopened", await seen(page.getByRole("group", { name: "Stage" })));

  // ---- Contacts, import and export
  await page.goto(BASE + "/sales/contacts");
  const addContact = page.locator("details", { hasText: "Add a contact" });
  await addContact.locator("summary").click();
  await addContact.getByLabel("Name").fill("Sam Rivera");
  await addContact.getByLabel("Email").fill("sam@riverafitness.example");
  await addContact.getByLabel("Company").selectOption("__new");
  await addContact.getByLabel("New company name").fill("Rivera Fitness");
  await addContact.getByRole("button", { name: "Add contact" }).click();
  check("a contact is added with a new company", await seen(page.locator("tr", { hasText: "Sam Rivera" }).getByText("Rivera Fitness")));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tde-import-"));
  const contactsCsv = path.join(dir, "contacts.csv");
  fs.writeFileSync(contactsCsv, [
    "Full Name,E-mail,Job Title,Company",
    'Lena Fischer,lena@fischerbakery.example,Owner,"Fischer Bakery, Ltd"',
    ",missing@name.example,,",
    "Bad Email,not-an-email,,",
    "Dr. Omar Haddad,omar@lakesidevets.example,,Lakeside Veterinary Clinic",
  ].join("\r\n"));
  const importContacts = page.locator("details", { hasText: "Import from a spreadsheet" });
  await importContacts.locator("summary").click();
  await importContacts.getByLabel("CSV file").setInputFiles(contactsCsv);
  await importContacts.getByRole("button", { name: "Import contacts" }).click();
  const importMsg = importContacts.locator(".alert-ok");
  check("contacts import reports what it did", await seen(importMsg.filter({ hasText: "Imported 1 contact. Skipped 3: row 3 has no name; row 4 has an invalid email; row 5 (omar@lakesidevets.example) is already a contact." })), await importMsg.textContent().catch(() => "no message"));
  check("imported contact is listed with its company", await seen(page.locator("tr", { hasText: "Lena Fischer" }).getByText("Fischer Bakery, Ltd")));

  const notCsv = path.join(dir, "contacts.txt");
  fs.writeFileSync(notCsv, "hello");
  await importContacts.getByLabel("CSV file").setInputFiles(notCsv);
  await importContacts.getByRole("button", { name: "Import contacts" }).click();
  check("a non-CSV upload is refused", await seen(importContacts.locator(".alert-error", { hasText: "Save the spreadsheet as CSV" })));

  await page.goto(BASE + "/sales/leads");
  const leadsCsv = path.join(dir, "leads.csv");
  fs.writeFileSync(leadsCsv, "Name;Email;Company;Source\nIvy Chen;ivy@chenlaw.example;Chen Law;Event\nOtto Berg;;Berg Cycles;Event\n");
  const importLeads = page.locator("details", { hasText: "Import from a spreadsheet" });
  await importLeads.locator("summary").click();
  await importLeads.getByLabel("CSV file").setInputFiles(leadsCsv);
  await importLeads.getByRole("button", { name: "Import leads" }).click();
  check("leads import reads a semicolon file", await seen(importLeads.locator(".alert-ok", { hasText: "Imported 2 leads." })));
  check("imported leads reach the inbox", await seen(page.getByRole("link", { name: "Ivy Chen" })));

  const exportContacts = await download(page, "/sales/export/contacts");
  check("contacts export is a CSV download", exportContacts.status === 200 && /text\/csv/.test(exportContacts.type) && /attachment/.test(exportContacts.disposition), JSON.stringify(exportContacts).slice(0, 200));
  check("contacts export holds the data, quoted where needed", exportContacts.body.includes("Name,Email,Phone") && exportContacts.body.includes('"Fischer Bakery, Ltd"') && exportContacts.body.includes("Sam Rivera"));
  const exportDeals = (await download(page, "/sales/export/deals")).body;
  check("deals export includes custom fields and values", /Created,Service/.test(exportDeals) && /Malik Interiors enquiry,Malik Interiors,Farah Malik,Negotiation,Won,10250\.5,USD/.test(exportDeals), exportDeals.split("\r\n").slice(0, 3).join(" | "));
  check("an unknown export is a 404", (await download(page, "/sales/export/users")).status === 404);

  // ---- Reports and search
  await page.goto(BASE + "/sales/reports");
  check("reports show won revenue", await seen(page.locator("dd", { hasText: "$22,250.50" })), "expected 12,000 seeded + 10,250.50");
  await page.screenshot({ path: path.join(L.SHOTS, "w03-reports.png"), fullPage: true });
  await page.goto(BASE + "/search?q=Malik");
  check("search finds deals", await seen(page.locator("section[aria-labelledby='search-deals']").getByRole("link", { name: "Malik Interiors enquiry" })));
  await page.goto(BASE + "/admin/audit");
  check("audit log records the win", await seen(page.getByText(/won the deal D-9 Malik Interiors enquiry/)));

  // ---- Duplicate values give a message, not an error page
  await page.goto(BASE + "/admin/team");
  await page.getByLabel("Name", { exact: true }).fill("Priya Again");
  await page.locator("#tm-email").fill("priya@example.com");
  await page.getByRole("button", { name: "Send invitation" }).click();
  check("a duplicate email is refused with a message", await seen(page.locator(".alert-error", { hasText: "already has an account" })));

  // ---- Permissions: a member without Sales access
  const { page: aisha } = await login(browser, "aisha@example.com");
  await aisha.goto(BASE + "/");
  await aisha.getByRole("heading", { name: /Hello/ }).waitFor();
  await aisha.locator('aside a[href="/projects"]').waitFor();
  check("a Delivery member has no Sales navigation", (await aisha.locator('a[href="/sales"]').count()) === 0);
  await aisha.goto(BASE + "/sales");
  check("a Delivery member: pipeline is not found", await notFound(aisha));
  await aisha.goto(dealUrl);
  check("a Delivery member: deal is not found", await notFound(aisha));
  await aisha.goto(BASE + "/sales/reports");
  check("a Delivery member: reports are not found", await notFound(aisha));
  const refused = await download(aisha, "/sales/export/deals");
  check("a Delivery member: export is a 404 with no data", refused.status === 404 && !refused.body.includes("Malik"));
  await aisha.goto(BASE + "/clients?show=prospects");
  await aisha.getByRole("link", { name: "Maple Dental Studio" }).waitFor();
  check("a Delivery member: prospects are never listed", (await aisha.getByRole("link", { name: "Lakeside Veterinary Clinic" }).count()) === 0);
  await aisha.goto(prospectUrl);
  check("a Delivery member: a prospect's page is not found", await notFound(aisha));
  await page.goto(BASE + "/search?q=Lakeside");
  check("with access, search finds the prospect and its deals", (await seen(page.locator("section[aria-labelledby='search-clients']").getByRole("link", { name: "Lakeside Veterinary Clinic" }))) && (await seen(page.locator("section[aria-labelledby='search-deals']"))));
  await aisha.goto(BASE + "/search?q=Lakeside");
  await aisha.getByText(/0 results for/).waitFor();
  check("a Delivery member: search returns no deals or prospects", (await aisha.locator("main").getByRole("link", { name: /Lakeside/i }).count()) === 0);
  await aisha.goto(projectUrl);
  await aisha.getByRole("heading", { name: "Malik Interiors enquiry" }).waitFor();
  check("a Delivery member: project hides the contract value", (await aisha.getByText(/Contract value/).count()) === 0);
  await aisha.goto(BASE + "/");
  await aisha.getByRole("heading", { name: "Recent activity" }).waitFor();
  check("a Delivery member: home feed shows no deals or prospects", (await aisha.getByText(/the deal|the prospect|the lead/).count()) === 0);

  // ---- A member with Sales access, and a client user
  const { page: tomas } = await login(browser, "tomas@example.com");
  watch(tomas, "tomas");
  await tomas.goto(BASE + "/sales");
  check("a Sales rep sees the pipeline", await seen(tomas.locator("section[aria-label^='Discovery']")));
  await tomas.goto(BASE + "/admin/sales");
  check("a Sales rep cannot open sales settings", await notFound(tomas));
  await tomas.goto(dealUrl);
  await tomas.getByRole("heading", { name: /Malik Interiors enquiry/ }).waitFor();
  check("a Sales rep cannot delete deals", (await tomas.getByRole("button", { name: "Delete deal" }).count()) === 0);

  const { page: client } = await login(browser, "client@example.com");
  await client.goto(BASE + "/sales");
  await client.waitForURL("**/portal**");
  check("client user is sent back to the portal", new URL(client.url()).pathname === "/portal");

  // ---- Changing someone's role
  await page.goto(BASE + "/admin/team");
  await page.getByLabel("Role of Aisha Bello").selectOption({ label: "Sales rep" });
  await page.waitForTimeout(300);
  await page.locator('select[aria-label="Role of Aisha Bello"]:not([disabled])').waitFor();
  await aisha.goto(BASE + "/sales");
  check("a new role takes effect at once", await seen(aisha.locator("section[aria-label^='Discovery']")));

  // ---- Turning the form off again closes the address
  await page.goto(BASE + "/admin/sales");
  await page.getByRole("switch", { name: "Public enquiry form" }).click();
  await page.getByText("The form is off.").waitFor();
  await anon.goto(BASE + "/enquiry");
  check("switching the form off closes its address", await notFound(anon));

  await finish(browser, errors);
})().catch(fail);
