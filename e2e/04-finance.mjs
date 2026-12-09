// Finance walkthrough: quotes, invoices from time and fixed fees, numbering,
// payments, expense claims and approval, reports, exports, the client's own
// invoices, and what each role can see.
// Run after: e2e/reset.sh seed
import path from "node:path";
import * as L from "./lib.mjs";
const { chromium, BASE, SHOTS, check, seen, notFound, download, login, setUpTwoFactor, finish, fail } = L;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page, who) => {
    page.on("pageerror", (e) => errors.push(`${who} pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(`${who} console: ${m.text().slice(0, 200)}`); });
  };
  const page = await login(browser, "owner@example.com");
  watch(page, "owner");
  const title = () => page.locator("h1.page-title");

  // ---- Settings
  await page.goto(BASE + "/admin/finance");
  await page.getByLabel("Usual tax rate, %").fill("150");
  await page.getByRole("button", { name: "Save settings" }).click();
  check("a tax rate over 100 is refused", await seen(page.locator(".alert-error", { hasText: "percentage from 0 to 100" })));
  await page.getByLabel("Usual tax rate, %").fill("15");
  await page.getByLabel("Tax or registration number").fill("TX-778899");
  await page.getByRole("button", { name: "Save settings" }).click();
  check("finance settings save", await seen(page.locator(".alert-ok", { hasText: "Settings saved" })));
  check("the next invoice number is shown", await seen(page.getByText("INV-0004")));

  // ---- Quote from a deal
  await page.goto(BASE + "/sales");
  await page.getByRole("link", { name: /Lead-generation site and landing pages/ }).click();
  await page.waitForURL("**/sales/deals/*");
  const newQuote = page.locator("details", { hasText: "New quote for this deal" });
  await newQuote.locator("summary").click();
  await newQuote.getByRole("button", { name: "Start quote" }).click();
  await page.waitForURL("**/quotes/*");
  await page.reload();
  const quoteUrl = page.url();
  check("a quote starts from the deal with its value", (await page.getByLabel("Line 1 price").inputValue()) === "11200" && (await page.getByLabel("Line 1 description").inputValue()) === "Lead-generation site and landing pages");
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByLabel("Line 2 description").fill("Hosting, 12 months");
  await page.getByLabel("Line 2 quantity").fill("0");
  await page.getByLabel("Line 2 price").fill("25");
  await page.getByRole("button", { name: "Save quote" }).click();
  check("a zero quantity is refused, naming the line", await seen(page.locator(".alert-error", { hasText: "Line 2: enter the quantity" })));
  await page.getByLabel("Line 2 quantity").fill("12");
  check("totals preview updates while typing", await seen(page.locator("form dl", { hasText: "$13,225" })));
  await page.getByRole("button", { name: "Save quote" }).click();
  check("quote saves", await seen(page.locator(".alert-ok", { hasText: "Quote saved" })));
  const sheet = page.locator("article.doc-sheet");
  check("saved quote shows subtotal, tax at the new rate and total", (await seen(sheet.getByText("$11,500"))) && (await seen(sheet.getByText("Sales tax 15%"))) && (await seen(sheet.getByText("$13,225"))));
  await page.getByRole("button", { name: "Mark as sent" }).click();
  check("quote is marked sent and locked", (await seen(page.getByRole("button", { name: "Client accepted" }))) && (await page.getByRole("button", { name: "Save quote" }).count()) === 0);
  await page.getByRole("button", { name: "Client accepted" }).click();
  await page.getByRole("button", { name: "Create invoice" }).click();
  await page.waitForURL("**/finance/invoices/*");
  await page.reload();
  const invoiceUrl = page.url();
  check("accepted quote becomes a draft invoice with the same lines", (await seen(title().getByText("Draft invoice"))) && (await page.getByLabel("Line 2 description").inputValue()) === "Hosting, 12 months");
  await page.goto(quoteUrl);
  check("the quote links to its invoice and cannot be invoiced twice", (await seen(page.getByText("Accepted and invoiced"))) && (await page.getByRole("button", { name: "Create invoice" }).count()) === 0);

  // ---- Issue, pay, part pay
  await page.goto(invoiceUrl);
  await page.getByRole("button", { name: /Issue invoice for \$13,225/ }).click();
  check("issuing gives the next number", await seen(title().getByText("INV-0004")));
  check("an issued invoice is no longer editable", (await page.getByRole("button", { name: "Save draft" }).count()) === 0);
  await page.goto(BASE + "/clients");
  check("invoicing a prospect makes it a client", await seen(page.getByRole("link", { name: "Summit Roofing Co" })));
  await page.goto(invoiceUrl);
  const pay = page.locator("aside");
  await pay.getByLabel(/^Amount received/).fill("20000");
  await pay.getByRole("button", { name: "Record payment" }).click();
  check("a payment above the balance is refused", await seen(pay.locator(".alert-error", { hasText: "more than the $13,225" })));
  await pay.getByLabel(/^Amount received/).fill("5,000");
  await pay.getByLabel("Reference").fill("TRF-1001");
  await pay.getByRole("button", { name: "Record payment" }).click();
  check("a part payment is recorded", (await seen(title().getByText("Part paid"))) && (await seen(pay.getByText("$8,225 still owed"))));
  check("the invoice shows paid and balance", (await seen(page.locator("article.doc-sheet").getByText("Balance due"))) && (await seen(page.locator("article.doc-sheet").getByText("$8,225"))));
  check("an invoice with payments cannot be voided", (await page.getByRole("button", { name: "Void invoice" }).count()) === 0);
  await pay.getByRole("button", { name: "Record payment" }).click();
  check("paying the rest marks it paid", await seen(title().getByText("Paid", { exact: true })));
  const remove = pay.getByRole("button", { name: "Remove" }).last();
  await remove.click();
  await pay.getByRole("button", { name: "Confirm" }).click();
  check("removing a payment reopens the balance", (await seen(title().getByText("Part paid"))) && (await seen(pay.getByText("$8,225 still owed"))));

  // ---- Invoice from tracked time
  await page.goto(BASE + "/finance");
  const unbilledStat = page.locator("dl > div", { hasText: "of tracked time not billed yet" }).locator("dd");
  const before = (await unbilledStat.textContent()).trim();
  const fromTime = page.locator("details", { hasText: "Invoice tracked time" });
  await fromTime.locator("summary").click();
  const projectLabel = await fromTime.getByLabel("Project").locator("option").first().textContent();
  await fromTime.getByLabel(/^Hourly rate/).fill("100");
  await fromTime.getByRole("button", { name: "Build invoice from time" }).click();
  await page.waitForURL("**/finance/invoices/*");
  await page.reload();
  const timeDraftUrl = page.url();
  check("tracked time becomes a draft with a line per task", (await seen(page.getByText(/Built from .* of tracked time/))) && (await page.getByLabel("Line 1 price").inputValue()) === "100", projectLabel);
  await page.goto(BASE + "/finance");
  const during = (await unbilledStat.textContent()).trim();
  check("billed time leaves the unbilled total", during !== before, `${before} -> ${during}`);
  await page.goto(timeDraftUrl);
  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.getByRole("button", { name: "Confirm delete" }).click();
  await page.waitForURL(BASE + "/finance");
  await page.reload();
  check("deleting the draft makes the time billable again", (await unbilledStat.textContent()).trim() === before, `${before} vs ${(await unbilledStat.textContent()).trim()}`);

  const fromTime2 = page.locator("details", { hasText: "Invoice tracked time" });
  await fromTime2.locator("summary").click();
  await fromTime2.getByRole("button", { name: "Build invoice from time" }).click();
  await page.waitForURL("**/finance/invoices/*");
  await page.reload();
  check("the hourly rate is remembered for the project", (await page.getByLabel("Line 1 price").inputValue()) === "100");
  await page.getByRole("button", { name: /Issue invoice for/ }).click();
  check("numbers have no gap after a deleted draft", await seen(title().getByText("INV-0005")));
  await page.getByRole("button", { name: "Void invoice" }).click();
  await page.getByRole("button", { name: "Confirm void" }).click();
  check("an unpaid invoice can be voided", await seen(title().getByText("Void", { exact: true })));
  await page.goto(BASE + "/finance");
  check("voiding releases the time as well", (await unbilledStat.textContent()).trim() === before);
  check("the list shows the void invoice keeping its number", await seen(page.locator("tr", { hasText: "INV-0005" }).getByText("Void")));
  const harborHref = await page.getByRole("link", { name: "INV-0003" }).getAttribute("href");
  const draftHref = await page.locator("tr", { hasText: "Maple Dental Studio" }).getByRole("link", { name: "Draft", exact: true }).getAttribute("href");
  const mapleHref = await page.getByRole("link", { name: "INV-0001" }).getAttribute("href");

  // ---- A new invoice typed by hand, with a discount line
  const blank = page.locator("details", { hasText: "New invoice" }).first();
  await blank.locator("summary").click();
  await blank.getByLabel("Bill to").selectOption({ label: "Harbor Physiotherapy" });
  await blank.getByRole("button", { name: "Start invoice" }).click();
  await page.waitForURL("**/finance/invoices/*");
  await page.reload();
  await page.getByRole("button", { name: /Issue invoice for/ }).click();
  check("an empty draft cannot be issued", await seen(page.locator('[role="alert"], .alert-error').filter({ hasText: "Add at least one line" })));
  await page.getByLabel("Line 1 description").fill("Photography day");
  await page.getByLabel("Line 1 price").fill("1,800");
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByLabel("Line 2 description").fill("Returning client discount");
  await page.getByLabel("Line 2 price").fill("-300");
  await page.getByRole("button", { name: "Save draft" }).click();
  check("a discount line lowers the total before tax", (await seen(page.locator(".alert-ok", { hasText: "Draft saved" }))) && (await seen(page.locator("article.doc-sheet").getByText("$1,725"))));

  // ---- Printing hides everything but the document
  await page.goto(invoiceUrl);
  await page.locator("article.doc-sheet").waitFor();
  await page.emulateMedia({ media: "print" });
  const printed = await page.evaluate(() => ({
    nav: getComputedStyle(document.querySelector("aside")).display,
    bar: getComputedStyle(document.querySelector("header")).display,
    sheet: getComputedStyle(document.querySelector("article.doc-sheet")).display,
  }));
  check("print shows the invoice and hides navigation and controls", printed.nav === "none" && printed.bar === "none" && printed.sheet !== "none", JSON.stringify(printed));
  await page.screenshot({ path: path.join(SHOTS, "w10-print.png"), fullPage: true });
  await page.emulateMedia({ media: "screen" });

  // ---- Client billing details
  await page.goto(BASE + "/clients");
  await page.getByRole("link", { name: "Summit Roofing Co" }).click();
  await page.waitForURL("**/clients/*");
  check("the client page lists its invoices", await seen(page.locator("section", { hasText: "Invoices" }).getByRole("link", { name: "INV-0004" })));
  const billing = page.locator("details", { hasText: "Billing details" });
  await billing.locator("summary").click();
  await billing.getByLabel("Billing address").fill("9 Quarry Road\nSpringfield");
  await billing.getByRole("button", { name: "Save billing details" }).click();
  check("billing details save", await seen(billing.locator(".alert-ok", { hasText: "Billing details saved" })));
  await page.goto(invoiceUrl);
  check("billing address prints on the invoice", await seen(page.locator("article.doc-sheet").getByText("9 Quarry Road")));

  // ---- Expenses
  const aisha = await login(browser, "aisha@example.com");
  watch(aisha, "aisha");
  await aisha.goto(BASE + "/expenses");
  check("a member sees only their own expenses and no approval tabs", (await seen(aisha.locator("tr", { hasText: "Travel" }))) && (await aisha.getByRole("link", { name: /To approve/ }).count()) === 0);
  const claim = aisha.locator("details", { hasText: "Submit an expense" });
  await claim.locator("summary").click();
  await claim.getByLabel(/^Amount/).fill("23.40");
  await claim.getByLabel("Category").fill("Meals");
  await claim.getByLabel("Paid to").fill("Corner Cafe");
  await claim.getByRole("button", { name: "Submit expense" }).click();
  check("a member can submit an expense", await seen(aisha.locator("tr", { hasText: "Meals" }).getByText("Waiting for approval")));
  await aisha.goto(BASE + "/expenses?show=all");
  await aisha.locator("tr", { hasText: "Meals" }).waitFor();
  check("asking for everyone's expenses still shows only their own", (await aisha.locator("tr", { hasText: "Advertising" }).count()) === 0);

  await page.goto(BASE + "/expenses?show=pending");
  check("finance sees the new claim and the badge counts it", (await seen(page.locator("tr", { hasText: "Corner Cafe" }))) && (await seen(page.locator('aside a[href="/expenses"]', { hasText: "3" }))));
  const taxi = page.locator("tr", { hasText: "Taxi" });
  await taxi.getByRole("button", { name: "Reject" }).click();
  await taxi.getByRole("button", { name: "Reject" }).click();
  check("rejecting needs a reason", await seen(taxi.locator(".alert-error", { hasText: "Say why" })));
  await taxi.getByLabel(/Reason for rejecting/).fill("Please attach the workshop booking");
  await taxi.getByRole("button", { name: "Reject" }).click();
  await page.locator("tr", { hasText: "Taxi" }).waitFor({ state: "detached" });
  await page.locator("tr", { hasText: "Search ads" }).getByRole("button", { name: "Approve" }).click();
  await page.locator("tr", { hasText: "Search ads" }).waitFor({ state: "detached" });
  check("approved and rejected claims leave the queue", (await page.locator("tr", { hasText: "Corner Cafe" }).count()) === 1);
  await aisha.goto(BASE + "/expenses");
  check("the member sees the decision and the reason", await seen(aisha.locator("tr", { hasText: "Taxi" }).getByText("Please attach the workshop booking")));
  await aisha.goto(BASE + "/inbox");
  check("the member is notified of the decision", await seen(aisha.getByText(/Your expense of \$38\.50 was rejected/)));

  const priya = await login(browser, "priya@example.com");
  await priya.goto(BASE + "/expenses");
  const own = priya.locator("details", { hasText: "Submit an expense" });
  await own.locator("summary").click();
  await own.getByLabel(/^Amount/).fill("120");
  await own.getByLabel("Category").fill("Equipment");
  await own.getByLabel("Paid to").fill("Keyboard shop");
  await own.getByRole("button", { name: "Submit expense" }).click();
  await priya.locator("tr", { hasText: "Keyboard shop" }).waitFor();
  await priya.goto(BASE + "/expenses?show=pending");
  await priya.locator("tr", { hasText: "Keyboard shop" }).getByRole("button", { name: "Approve" }).click();
  check("an admin cannot approve their own expense", await seen(priya.locator(".alert-error", { hasText: "Someone else has to decide" })));

  // ---- Reports and exports
  await page.goto(BASE + "/finance/reports");
  check("reports show who owes what", (await seen(page.getByRole("heading", { name: "Who owes what" }))) && (await seen(page.locator("tr", { hasText: "Summit Roofing Co" }).getByText("$8,225").first())));
  check("approved expense appears in project profit", await seen(page.locator("tr", { hasText: "Local SEO retainer" }).getByText("$250")));
  await page.screenshot({ path: path.join(SHOTS, "w11-finance-reports.png"), fullPage: true });
  const invoicesCsv = await download(page, "/finance/export/invoices");
  check("invoices export has issued invoices with money as numbers", invoicesCsv.status === 200 && /text\/csv/.test(invoicesCsv.type) && /INV-0004,Part paid,Summit Roofing Co,.*,11500,15,1725,13225,5000,8225,USD/.test(invoicesCsv.body), invoicesCsv.body.split("\r\n").slice(0, 6).join(" | "));
  check("invoices export leaves drafts out", !/Draft/.test(invoicesCsv.body));
  const paymentsCsv = await download(page, "/finance/export/payments");
  check("payments export lists payments", /INV-0004,Summit Roofing Co,5000,USD,Bank transfer,TRF-1001/.test(paymentsCsv.body));
  const expensesCsv = await download(page, "/finance/export/expenses");
  check("expenses export lists claims with their status", /Aisha Bello,Travel,Taxi,.*Rejected,Please attach the workshop booking/.test(expensesCsv.body));

  // ---- Client portal
  const client = await login(browser, "client@example.com");
  watch(client, "client");
  await client.goto(BASE + "/portal/invoices");
  check("a client sees their issued invoices", await seen(client.getByRole("link", { name: "INV-0001" })));
  check("a client never sees drafts or other clients' invoices", (await client.getByText("Draft").count()) === 0 && (await client.getByRole("link", { name: /INV-000[2-5]/ }).count()) === 0);
  await client.getByRole("link", { name: "INV-0001" }).click();
  await client.waitForURL("**/portal/invoices/*");
  check("a client can open and print their invoice", (await seen(client.locator("article.doc-sheet").getByText("Website redesign, 50% deposit"))) && (await seen(client.getByRole("button", { name: "Print or save as PDF" }))));
  const idOf = (href) => href.split("/").pop();
  await client.goto(`${BASE}/portal/invoices/${idOf(harborHref)}`);
  check("a client cannot open another client's invoice", await notFound(client));
  await client.goto(`${BASE}/portal/invoices/${idOf(draftHref)}`);
  check("a client cannot open their own draft", await notFound(client));
  await client.goto(BASE + mapleHref);
  await client.waitForURL("**/portal**");
  check("a client is kept out of the finance pages", new URL(client.url()).pathname === "/portal");
  check("a client cannot download exports", (await download(client, "/finance/export/invoices")).status === 404);

  // ---- Access for members
  await aisha.goto(BASE + "/");
  await aisha.locator('aside a[href="/projects"]').waitFor();
  check("a Delivery member has no Finance or Quotes navigation", (await aisha.locator('aside a[href="/finance"], aside a[href="/quotes"]').count()) === 0 && (await aisha.locator('aside a[href="/expenses"]').count()) === 1);
  for (const [label, path] of [["invoices", "/finance"], ["an invoice", harborHref], ["finance reports", "/finance/reports"], ["quotes", "/quotes"], ["a quote", new URL(quoteUrl).pathname], ["finance settings", "/admin/finance"]]) {
    await aisha.goto(BASE + path);
    check(`a Delivery member: ${label} not found`, await notFound(aisha));
  }
  const refused = await download(aisha, "/finance/export/payments");
  check("a Delivery member: export is a 404 with no data", refused.status === 404 && !refused.body.includes("TRF-1001"));

  const tomas = await login(browser, "tomas@example.com");
  await tomas.goto(quoteUrl);
  check("a Sales rep can open quotes", await seen(tomas.getByText("Accepted and invoiced")));
  check("a Sales rep is not linked to the invoice behind a quote", (await tomas.getByRole("link", { name: /INV-0004/ }).count()) === 0);
  await tomas.goto(BASE + "/quotes?status=accepted");
  await tomas.getByRole("link", { name: "Website care plan, 12 months" }).click();
  await tomas.waitForURL("**/quotes/*");
  check("a Sales rep cannot turn a quote into an invoice", (await seen(tomas.getByText("Someone whose role covers invoices can now create the invoice"))) && (await tomas.getByRole("button", { name: "Create invoice" }).count()) === 0);
  await tomas.goto(BASE + "/finance");
  check("a Sales rep cannot open invoices", await notFound(tomas));

  await page.goto(BASE + "/admin/team");
  const cost = page.getByLabel("Hourly cost of Aisha Bello");
  await cost.fill("40");
  await page.locator("tr", { hasText: "Aisha Bello" }).getByRole("button", { name: "Save" }).click();
  check("hourly cost saves", await seen(page.locator("tr", { hasText: "Aisha Bello" }).locator(".alert-ok", { hasText: "Saved" })));
  await page.getByLabel("Role of Aisha Bello").selectOption({ label: "Ops / Finance / HR" });
  await page.waitForTimeout(300);
  await page.locator('select[aria-label="Role of Aisha Bello"]:not([disabled])').waitFor();
  await aisha.goto(BASE + "/finance");
  await aisha.waitForURL("**/account/two-factor");
  check("a role that reaches Finance must set up two-factor sign-in first", true);
  await setUpTwoFactor(aisha, "aisha@example.com");
  await aisha.goto(BASE + "/finance");
  check("a Finance role takes effect once two-factor is on", await seen(aisha.getByRole("heading", { name: "Invoices" })));
  await aisha.goto(BASE + "/admin/finance");
  check("Ops can read the finance settings but not change them", (await seen(aisha.getByText(/Your role can view .* but not change it/))) && (await aisha.locator("fieldset[disabled]").count()) > 0);
  await page.goto(BASE + "/admin/audit");
  check("audit log records issuing and payments", (await seen(page.getByText(/issued invoice INV-0004/))) && (await seen(page.getByText(/recorded a payment of \$5,000 on invoice INV-0004/).first())));
  check("audit log does not reveal the hourly cost figure", (await page.getByText(/changed the hourly cost of Aisha Bello/).count()) >= 1 && (await page.getByText(/\$40\b/).count()) === 0);

  await finish(browser, errors);
})().catch(fail);
