// Employee walkthrough: directory, a person's own record, leave requests and
// decisions, balances by year, attendance, HR records and pay, checklists,
// settings, reports, exports, and what each role can see.
// Run after: e2e/reset.sh seed
import * as L from "./lib.mjs";
const { chromium, BASE, check, seen, notFound, download, login, setUpTwoFactor, finish, fail } = L;
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s + "T00:00:00Z") + n * 86400000));
const weekday = (s) => new Date(s + "T00:00:00Z").getUTCDay();
const next = (from, dow) => { let d = addDays(from, 1); while (weekday(d) !== dow) d = addDays(d, 1); return d; };
const today = iso(new Date());


async function requestLeave(page, { start, end, half, type, reason }) {
  await page.goto(BASE + "/leave");
  const form = page.locator("details", { hasText: "Request time off" });
  if (!(await form.getAttribute("open") !== null)) await form.locator("summary").click();
  if (type) await form.getByLabel("Kind of leave").selectOption({ label: type });
  if (half) await form.getByLabel("Half a day only").check();
  await form.getByLabel(half ? "Day" : "First day", { exact: true }).fill(start);
  if (!half) await form.getByLabel("Last day").fill(end);
  if (reason) await form.getByLabel("Note for your manager").fill(reason);
  await form.getByRole("button", { name: "Send request" }).click();
  return form;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page, who) => {
    page.on("pageerror", (e) => errors.push(`${who} pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(`${who} console: ${m.text().slice(0, 200)}`); });
  };

  // ---- A team member: directory and their own record
  const aisha = await login(browser, "aisha@example.com");
  watch(aisha, "aisha");
  await aisha.goto(BASE + "/people");
  check("everyone sees the directory with job titles", (await seen(aisha.locator("tr", { hasText: "Tomas Lind" }).getByText("Account manager"))) && (await seen(aisha.locator("tr", { hasText: "Aisha Bello" }).getByText("Designer"))));
  check("the directory offers no HR reports to a member", (await aisha.getByRole("link", { name: "Reports" }).count()) === 0);
  const tomasHref = await aisha.getByRole("link", { name: "Tomas Lind" }).getAttribute("href");
  await aisha.getByRole("link", { name: "My record" }).click();
  await aisha.waitForURL("**/people/*");
  await aisha.reload();
  const aishaUrl = aisha.url();
  check("a person sees their own leave, checklists and pay", (await seen(aisha.getByRole("region", { name: /Leave in/ }))) && (await seen(aisha.getByRole("region", { name: "Checklists" }).getByText("3 of 6 done"))) && (await seen(aisha.getByRole("region", { name: "Pay" }).getByText("$28"))));
  check("a person cannot edit their own employment or see HR notes", (await aisha.getByRole("region", { name: "Employment" }).count()) === 0 && (await aisha.getByText("HR notes").count()) === 0);
  const contact = aisha.getByRole("region", { name: "Contact" });
  if ((await contact.locator("details").getAttribute("open")) === null) await contact.locator("summary").click();
  await contact.getByLabel("Phone", { exact: true }).fill("+1 555 0147");
  await contact.getByLabel("Emergency contact").fill("Sam Bello, brother");
  await contact.getByRole("button", { name: "Save contact details" }).click();
  check("a person updates their own contact details", await seen(contact.locator(".alert-ok", { hasText: "Saved" })));
  await aisha.getByRole("checkbox", { name: "Introduce to the team" }).click();
  check("a person can tick their own checklist steps", await seen(aisha.getByText("4 of 6 done")));
  await aisha.goto(BASE + "/people");
  check("the phone shows in the directory", await seen(aisha.locator("tr", { hasText: "Aisha Bello" }).getByText("+1 555 0147")));

  await aisha.goto(BASE + tomasHref);
  await aisha.getByRole("heading", { name: "Tomas Lind" }).waitFor();
  check("a colleague's record shows only public details", (await aisha.getByRole("region", { name: "Pay" }).count()) === 0 && (await aisha.getByRole("region", { name: /Leave in/ }).count()) === 0 && (await aisha.getByRole("region", { name: "Checklists" }).count()) === 0 && (await aisha.getByText("Maria Lind").count()) === 0 && (await aisha.getByText(/\$3,200|\$2,900/).count()) === 0);

  // ---- Leave: requesting
  await aisha.goto(BASE + "/leave");
  check("balances show the allowance and what is waiting", await seen(aisha.locator("dl > div", { hasText: "Annual leave" }).getByText(/of 20 days, 2 days waiting/)));
  const saturday = next(today, 6);
  let form = await requestLeave(aisha, { start: saturday, half: true });
  check("leave on a non-working day is refused", await seen(form.locator(".alert-error", { hasText: "no working days" })));
  const seededStart = next(addDays(next(today, 1), 7), 1);
  form = await requestLeave(aisha, { start: seededStart, end: addDays(seededStart, 4) });
  check("overlapping leave is refused", await seen(form.locator(".alert-error", { hasText: "overlaps these dates" })), seededStart);
  const far = next(addDays(today, 42), 1);
  form = await requestLeave(aisha, { start: far, end: addDays(far, 6) });
  check("a week off counts five working days", await seen(form.locator(".alert-ok", { hasText: "Request sent for 5 days" })), far);
  if (today < "2026-12-20" && today.startsWith("2026")) {
    form = await requestLeave(aisha, { start: "2026-12-23", end: "2026-12-27" });
    check("a public holiday and a weekend inside the dates are not counted", await seen(form.locator(".alert-ok", { hasText: "Request sent for 2 days" })));
  }
  const wed = next(addDays(today, 70), 3);
  form = await requestLeave(aisha, { start: wed, half: true, type: "Sick leave" });
  check("a half day can be requested", await seen(form.locator(".alert-ok", { hasText: "Request sent for half a day" })));
  check("a member has no approval or everyone tabs", (await aisha.getByRole("link", { name: /To approve/ }).count()) === 0 && (await aisha.getByRole("link", { name: /Everyone/ }).count()) === 0);
  await aisha.goto(BASE + "/leave?show=all");
  await aisha.getByRole("heading", { name: /What you have left/ }).waitFor();
  check("asking for everyone's leave still shows only their own", (await aisha.locator("tr", { hasText: "Family visit" }).count()) === 0);
  await aisha.goto(BASE + "/leave?show=away");
  check("the team can see who is away, without the kind or reason", (await seen(aisha.locator("li", { hasText: "Tomas Lind" }))) && (await aisha.getByText("Family visit").count()) === 0 && (await aisha.getByText("Annual leave").count()) === 0);

  // ---- Leave: deciding
  const tomas = await login(browser, "tomas@example.com");
  await tomas.goto(BASE + "/leave?show=decide");
  await tomas.getByRole("heading", { name: "Time off" }).waitFor();
  check("a colleague who is not the manager has nothing to approve", (await tomas.locator("tr", { hasText: "Aisha Bello" }).count()) === 0);

  // The seeded admin does the HR work in this walkthrough. Pay and leave approval belong to
  // Ops / Finance / HR, not to Admin, so the owner gives her that role first.
  const owner = await login(browser, "owner@example.com");
  watch(owner, "owner");
  await owner.goto(BASE + "/admin/team");
  await owner.getByLabel("Role of Priya Raman").selectOption({ label: "Ops / Finance / HR" });
  await owner.waitForTimeout(300);
  await owner.locator('select[aria-label="Role of Priya Raman"]:not([disabled])').waitFor();
  const priya = await login(browser, "priya@example.com");
  watch(priya, "priya");
  await priya.goto(BASE + "/leave?show=decide");
  const pendingRows = priya.locator("tbody tr", { hasText: "Aisha Bello" });
  await pendingRows.first().waitFor();
  const pendingCount = await pendingRows.count();
  check("the manager sees the requests and the badge counts them", pendingCount >= 3 && (await seen(priya.locator('aside a[href="/leave"]', { hasText: String(pendingCount) }))), String(pendingCount));
  const moving = priya.locator("tbody tr", { hasText: "Moving flat" });
  await moving.getByRole("button", { name: "Reject" }).click();
  await moving.getByRole("button", { name: "Reject" }).click();
  check("rejecting leave needs a reason", await seen(moving.locator(".alert-error", { hasText: "Say why" })));
  await moving.getByLabel(/Reason for rejecting/).fill("Launch week, please pick other days");
  await moving.getByRole("button", { name: "Reject" }).click();
  await priya.locator("tbody tr", { hasText: "Moving flat" }).waitFor({ state: "detached" });
  await priya.locator("tbody tr", { hasText: "5 days" }).getByRole("button", { name: "Approve" }).click();
  await priya.locator("tbody tr", { hasText: "5 days" }).waitFor({ state: "detached" });
  check("decided requests leave the queue", (await priya.locator("tbody tr", { hasText: "Aisha Bello" }).count()) === pendingCount - 2);
  await requestLeave(priya, { start: next(addDays(today, 90), 2), end: next(addDays(today, 90), 2) });
  await priya.goto(BASE + "/leave?show=decide");
  await priya.getByRole("heading", { name: "Time off" }).waitFor();
  await priya.waitForLoadState("networkidle");
  check("nobody is offered their own request to approve", (await priya.locator("tbody tr", { hasText: "Priya Raman" }).count()) === 0);

  await aisha.goto(BASE + "/leave");
  check("the person sees the decisions and the reason", (await seen(aisha.locator("tr", { hasText: "Launch week, please pick other days" }).getByText("Rejected"))) && (await seen(aisha.locator("tr", { hasText: "5 days" }).getByText("Approved"))));
  const farYear = far.slice(0, 4);
  if (farYear !== today.slice(0, 4)) {
    check("leave next year does not touch this year's balance", await seen(aisha.locator("dl > div", { hasText: "Annual leave" }).locator("dd").first().getByText("20 days")));
    await aisha.getByRole("navigation", { name: "Year" }).getByRole("link", { name: farYear }).click();
    await aisha.getByRole("heading", { name: `What you have left in ${farYear}` }).waitFor();
  }
  check("approved leave comes off the balance of its year", await seen(aisha.locator("dl > div", { hasText: "Annual leave" }).locator("dd").first().getByText("15 days")));
  await aisha.goto(BASE + "/leave?year=1999");
  check("a year out of range falls back to this year", await seen(aisha.getByRole("heading", { name: `What you have left in ${today.slice(0, 4)}` })));
  await aisha.goto(BASE + "/leave");
  const half = aisha.locator("tr", { hasText: "half a day" });
  await half.getByRole("button", { name: "Cancel" }).click();
  await half.getByRole("button", { name: "Confirm" }).click();
  check("a person can cancel a request that is still waiting", await seen(aisha.locator("tr", { hasText: "half a day" }).getByText("Cancelled")));
  await aisha.goto(BASE + "/inbox");
  check("the person is notified of the decision", await seen(aisha.getByText(/Your leave from .* was (approved|rejected)/).first()));

  // ---- Attendance
  await aisha.goto(BASE + "/attendance");
  await aisha.getByRole("button", { name: "Check in" }).click();
  check("checking in shows the open check-in", (await seen(aisha.getByText(/Checked in since/))) && (await seen(aisha.getByRole("button", { name: "Check out" }))));
  check("an open check-in is marked in the log", await seen(aisha.locator("tbody tr").first().getByText("Not checked out")));
  await aisha.getByRole("button", { name: "Check out" }).click();
  check("checking out closes it", (await seen(aisha.getByText("You are not checked in."))) && (await aisha.locator("tbody tr").first().getByText("Not checked out").count()) === 0);
  const second = await aisha.context().newPage();
  await second.goto(BASE + "/attendance");
  await second.getByRole("button", { name: "Check in" }).waitFor();
  await aisha.getByRole("button", { name: "Check in" }).click();
  await aisha.getByRole("button", { name: "Check out" }).waitFor();
  await second.getByRole("button", { name: "Check in" }).click();
  check("a second check-in from a stale tab is refused", await seen(second.getByRole("alert").filter({ hasText: "already checked in" })));
  await second.close();
  await aisha.getByRole("button", { name: "Check out" }).click();
  await aisha.getByText("You are not checked in.").waitFor();
  check("a member cannot correct hours or see everyone", (await aisha.getByText("Correct the hours").count()) === 0 && (await aisha.getByRole("link", { name: "Everyone" }).count()) === 0);
  const tomasId = tomasHref.split("/").pop();
  await aisha.goto(`${BASE}/attendance?who=${tomasId}`);
  check("asking for a colleague's attendance shows their own instead", await seen(aisha.getByText(/Your own record is below/)));

  await priya.goto(BASE + "/attendance?show=everyone");
  check("HR sees attendance for everyone", (await seen(priya.locator("tr", { hasText: "Tomas Lind" }))) && (await seen(priya.locator("tr", { hasText: "Aisha Bello" }))));
  await priya.goto(`${BASE}/attendance?who=${aishaUrl.split("/").pop()}`);
  const firstRow = priya.locator("tbody tr").first();
  await firstRow.getByLabel(/Hours worked on/).fill("7.5");
  await firstRow.getByRole("button", { name: "Set" }).click();
  check("HR corrects the hours of an entry", (await seen(priya.locator("tbody tr").first().getByText("7h 30m"))) && (await seen(priya.locator("tbody tr").first().getByText("corrected"))));

  const entries = await priya.locator("tbody tr").count();
  const last = priya.locator("tbody tr").last();
  await last.getByRole("button", { name: "Delete" }).click();
  await last.getByRole("button", { name: "Confirm" }).click();
  await priya.waitForFunction((n) => document.querySelectorAll("main tbody tr").length === n - 1, entries).catch(() => {});
  check("HR deletes an attendance entry", (await priya.locator("tbody tr").count()) === entries - 1, String(entries));

  // ---- HR on a record
  await priya.goto(aishaUrl);
  const employment = priya.getByRole("region", { name: "Employment" });
  await employment.getByLabel("Department").fill("Design");
  await employment.getByLabel("HR notes").fill("Probation review due in March");
  await employment.getByRole("button", { name: "Save employment details" }).click();
  check("HR saves employment details and notes", await seen(employment.locator(".alert-ok", { hasText: "Saved" })));
  const pay = priya.getByRole("region", { name: "Pay" });
  await pay.locator("summary").click();
  await pay.getByLabel(/^Pay \(/).fill("30");
  await pay.getByLabel("Paid", { exact: true }).selectOption("hour");
  await pay.getByRole("button", { name: "Add pay record" }).click();
  check("HR adds a pay record, which becomes the current one", await seen(pay.locator("tr", { hasText: "$30" }).getByText("Current")));
  await priya.goto(BASE + tomasHref);
  const lists = priya.getByRole("region", { name: "Checklists" });
  await lists.getByLabel("Checklist").selectOption({ label: "Leaver (offboarding)" });
  await lists.getByRole("button", { name: "Start checklist" }).click();
  check("HR starts a checklist for someone", await seen(lists.getByText("0 of 5 done")));
  await aisha.goto(aishaUrl);
  await aisha.getByRole("region", { name: "Pay" }).waitFor();
  check("the employee sees the new pay but never the HR notes", (await seen(aisha.getByRole("region", { name: "Pay" }).getByText("$30"))) && (await aisha.getByText("Probation review").count()) === 0);

  // ---- Settings
  await owner.goto(BASE + "/admin/people");
  const addType = owner.locator("div.rounded-xl", { has: owner.getByRole("heading", { name: "Add a kind of leave" }) });
  await addType.getByLabel("Name").fill("Study leave");
  await addType.getByLabel("Days a year").fill("12.3");
  await addType.getByRole("button", { name: "Add leave type" }).click();
  check("an allowance must be in whole or half days", await seen(addType.locator(".alert-error", { hasText: "whole or half days" })));
  await addType.getByLabel("Days a year").fill("5");
  await addType.getByRole("button", { name: "Add leave type" }).click();
  check("a kind of leave is added", await seen(owner.locator('ul input[name="name"][value="Study leave"]')));
  const week = owner.locator("form", { hasText: "Days that are not working days" });
  for (const d of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await week.getByLabel(d).check();
  await week.getByRole("button", { name: "Save working week" }).click();
  check("the week must keep a working day", await seen(week.locator(".alert-error", { hasText: "At least one day" })));
  for (const d of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await week.getByLabel(d).uncheck();
  await week.getByRole("button", { name: "Save working week" }).click();
  check("the working week saves", await seen(week.locator(".alert-ok", { hasText: "Saved" })));
  const holiday = owner.locator("form", { has: owner.getByRole("button", { name: "Add holiday" }) });
  const year = today.slice(0, 4);
  await holiday.getByLabel("Date").fill(`${year}-12-25`);
  await holiday.getByLabel("Name").fill("Duplicate");
  await holiday.getByRole("button", { name: "Add holiday" }).click();
  check("two holidays on one date are refused", await seen(holiday.locator(".alert-error", { hasText: "already a holiday" })));
  const addList = owner.locator("div.rounded-xl", { has: owner.getByRole("heading", { name: "Add a checklist" }) });
  await addList.getByLabel("Name").fill("Contractor start");
  await addList.getByLabel("Steps, one per line").fill("Sign the agreement\nShare brand files");
  await addList.getByRole("button", { name: "Add checklist" }).click();
  check("a checklist template is added", await seen(owner.locator("details", { hasText: "Contractor start" }).getByText(/2 steps/)));

  // ---- Reports, exports and access
  await priya.goto(BASE + "/people/reports");
  check("HR reports show headcount and leave", (await seen(priya.locator("dd", { hasText: /^4$/ }))) && (await seen(priya.getByRole("heading", { name: /Leave in/ }))));
  const employeesCsv = await download(priya, "/people/export/employees");
  check("the employee export has the team and no pay or private details", employeesCsv.status === 200 && employeesCsv.body.includes("Aisha Bello,aisha@example.com,Designer,Design") && !/Sam Bello|2800|3200|Probation/.test(employeesCsv.body), employeesCsv.body.slice(0, 300));
  const farYear2 = far.slice(0, 4);
  const leaveCsv = await download(priya, `/people/export/leave?year=${farYear2}`);
  check("the leave export lists a year of requests with working days", /Aisha Bello,Annual leave,.*,5,Approved,Priya Raman/.test(leaveCsv.body), leaveCsv.body.slice(0, 400));
  const thisYearCsv = await download(priya, "/people/export/leave");
  check("the export defaults to this year", /Tomas Lind,Annual leave,.*,3,Approved/.test(thisYearCsv.body) && (farYear2 === today.slice(0, 4) || !thisYearCsv.body.includes(`${farYear2}-`)), thisYearCsv.body.slice(0, 400));
  await priya.goto(BASE + "/leave?show=all");
  await priya.getByRole("navigation", { name: "Year" }).getByRole("link", { name: farYear2 }).click();
  check("HR can look at everyone's leave for another year", await seen(priya.locator("tbody tr", { hasText: "Aisha Bello" }).filter({ hasText: "5 days" }).getByText("Approved")));
  for (const [label, path] of [["HR reports", "/people/reports"], ["people settings", "/admin/people"]]) {
    await aisha.goto(BASE + path);
    check(`a Delivery member: ${label} not found`, await notFound(aisha));
  }
  check("a Delivery member: export is a 404", (await download(aisha, "/people/export/employees")).status === 404);

  const client = await login(browser, "client@example.com");
  for (const path of ["/people", "/leave", "/attendance", aishaUrl.replace(BASE, "")]) {
    await client.goto(BASE + path);
    await client.waitForURL("**/portal**");
  }
  check("a client user is kept out of every People page", new URL(client.url()).pathname === "/portal");
  check("a client user cannot download exports", (await download(client, "/people/export/employees")).status === 404);

  // ---- A manager without an HR role
  await owner.goto(aishaUrl);
  const ownerEmployment = owner.getByRole("region", { name: "Employment" });
  check("nobody can be chosen as their own manager", (await ownerEmployment.getByLabel("Manager").locator("option", { hasText: "Aisha Bello" }).count()) === 0);
  await ownerEmployment.getByLabel("Manager").selectOption({ label: "Tomas Lind" });
  await ownerEmployment.getByRole("button", { name: "Save employment details" }).click();
  await ownerEmployment.locator(".alert-ok", { hasText: "Saved" }).waitFor();
  const managed = next(addDays(today, 120), 4);
  await requestLeave(aisha, { start: managed, end: managed, reason: "Dentist and errands" });
  await aisha.locator(".alert-ok").first().waitFor();
  await tomas.goto(BASE + "/leave?show=decide");
  const managedRow = tomas.locator("tbody tr", { hasText: "Dentist and errands" });
  check("a new manager sees their report's request to approve", await seen(managedRow));
  await tomas.goto(aishaUrl);
  await tomas.getByRole("heading", { name: "Aisha Bello" }).waitFor();
  check("a manager sees leave balances but not pay, checklists or employment", (await seen(tomas.getByRole("region", { name: /Leave in/ }))) && (await tomas.getByRole("region", { name: "Pay" }).count()) === 0 && (await tomas.getByRole("region", { name: "Checklists" }).count()) === 0 && (await tomas.getByRole("region", { name: "Employment" }).count()) === 0 && (await tomas.getByText("Sam Bello").count()) === 0);
  await tomas.goto(BASE + "/leave?show=decide");
  await tomas.locator("tbody tr", { hasText: "Dentist and errands" }).getByRole("button", { name: "Approve" }).click();
  await tomas.locator("tbody tr", { hasText: "Dentist and errands" }).waitFor({ state: "detached" });
  await aisha.goto(BASE + "/leave");
  check("the manager's approval reaches the person", await seen(aisha.locator("tr", { hasText: "Dentist and errands" }).getByText("Approved")));
  await tomas.goto(BASE + "/attendance?show=everyone");
  check("a manager without an HR role cannot see everyone's attendance", (await tomas.locator("tr", { hasText: "Aisha Bello" }).count()) === 0 && (await tomas.getByRole("link", { name: "Everyone" }).count()) === 0);

  await owner.goto(BASE + "/admin/team");
  await owner.getByLabel("Role of Tomas Lind").selectOption({ label: "Ops / Finance / HR" });
  await owner.waitForTimeout(300);
  await owner.locator('select[aria-label="Role of Tomas Lind"]:not([disabled])').waitFor();
  await tomas.goto(aishaUrl);
  await tomas.waitForURL("**/account/two-factor");
  check("a role that reaches People records must set up two-factor sign-in first", true);
  await setUpTwoFactor(tomas, "tomas@example.com");
  await tomas.goto(aishaUrl);
  check("the HR role opens records and pay", (await seen(tomas.getByRole("region", { name: "Pay" }).getByText("$30"))) && (await seen(tomas.getByRole("region", { name: "Employment" }))));
  await tomas.goto(BASE + "/admin/people");
  check("Ops can read the People settings but not change them", (await seen(tomas.getByText(/Your role can view .* but not change it/))) && (await tomas.locator("fieldset[disabled]").count()) > 0);
  await owner.goto(BASE + "/admin/audit");
  check("the audit log records pay changes without the amount", (await seen(owner.getByText("added a pay record for Aisha Bello"))) && (await owner.getByText(/\$30\b/).count()) === 0);

  await finish(browser, errors);
})().catch(fail);
