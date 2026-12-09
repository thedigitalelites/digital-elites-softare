# The Digital Elites business suite

An own-branded workspace for running an agency: sales, projects, time, finance and the team's own records,
all on one foundation. Built with Next.js 16, TypeScript and PostgreSQL.

Four milestones are in: the shared foundation with the Projects module, then Sales, Finance and Employee.

## What works now

**Foundation**

- First-run setup that creates the workspace and its owner
- Sign-in with hashed passwords, server-side sessions, lockout after repeated failures
- Four roles: owner, admin, member, client
- Team admin: add people with a temporary password, change roles, deactivate, reset passwords
- Branding: workspace name, brand colour and logo, editable in Admin > Settings
- Audit log of every change and sign-in
- In-app inbox for assignments and comments
- Search across tasks, projects and clients, including task numbers such as `WEB-12`

**Projects**

- Clients, projects, lists, and statuses that each project can customise
- Tasks with subtasks, assignees, priority, start and due dates, estimates, comments and activity history
- Four views of the same tasks: List, Board (drag and drop), Table (edit in place) and Calendar
- Filters by assignee, priority, list and text, kept in the URL so a view can be shared
- Time tracking: one running timer per person, manual entries, billable flag, weekly timesheet
- Time budget per project, with tracked time against it
- My tasks, and a home page with the week at a glance

**Sales**

- Pipeline board with stages you define, each with a chance of winning; deal values and a weighted forecast
- Leads inbox, with a public enquiry form (off until an admin turns it on) that turns submissions into leads
- Contacts, and prospects kept apart from clients until a deal is won
- Activities on deals, leads, contacts and companies: calls, emails, meetings, notes and to-dos, with a
  follow-ups list of everything due
- The handover: marking a deal won makes the prospect a client and opens the project, carrying the deal value
  and a time budget
- Reports: pipeline by stage, forecast by month, win rate, results by owner, lead sources, reasons deals were lost
- CSV import for leads and contacts; CSV export for deals, leads and contacts
- Custom fields on deals, contacts and leads
- Sales access per person: owners and admins always have it, a member only when it is switched on for them on
  the Team page. Without it the Sales pages, prospects, deal values and contract values do not exist for that person.

**Finance**

- Quotes with line items and tax. An accepted quote becomes a draft invoice with the same lines.
- Invoices typed by hand or built from a project's unbilled tracked time, one line per task
- An invoice gets its number when it is issued, so numbers run in order with no gaps. Issued invoices are
  locked: they can be paid or voided, not edited.
- Payments recorded by hand, including part payments; overdue and part-paid states are worked out for you
- A print layout for quotes and invoices: "Print or save as PDF" gives a clean document
- Expense claims from anyone on the team, approved or rejected by finance. Nobody but the owner can approve
  their own.
- Reports: who owes what by age, invoiced and received by month, profit by project (income less time cost
  and approved expenses), expenses by category; CSV exports of invoices, payments and expenses for the accountant
- Finance access per person, switched on from the Team page like Sales. Quotes are open to Sales or Finance;
  turning a quote into an invoice needs Finance.
- Business details, tax name and rate, payment terms, number prefixes and the invoice footer are set in
  Admin > Finance settings.

**Employee**

- A directory of the team: job title, department, manager, work email and phone
- An employee record for each person. Contact details are kept by the person themselves; employment details
  and HR notes are kept by HR.
- Time off: kinds of leave with a yearly allowance, requests counted in working days (weekends and public
  holidays inside the dates are skipped, half days allowed), balances per year, and approval by the person's
  manager or HR. Rejecting needs a reason. Nobody but the owner can approve their own request.
- "Who is away" for the whole team, showing names and dates only, never the kind of leave or the reason
- Attendance: check in and check out from the app, one open check-in per person, monthly totals; HR can
  correct or delete an entry
- Checklists for people joining and leaving, built from templates and ticked off on the person's record
- Pay records with a start date for each change, seen only by the person and by HR
- Reports: headcount by department and employment type, leave taken and left, attendance this month; CSV
  exports of the team list and a year of leave
- People access per person, switched on from the Team page like Sales and Finance. It is the "HR" in this
  list. Kinds of leave, the working week, public holidays and checklist templates are set in
  Admin > People settings.

**Client portal**

- Client users sign in to a separate portal and see only their own client's shared projects
- Clients see the invoices issued to them, with what is still owed, and can print them. Drafts and void
  invoices are never shown.
- A project is private until someone turns on sharing; individual tasks can be hidden
- The portal shows progress, task names, statuses and due dates. It never shows descriptions, comments, time
  or team members.

## Not built yet

These are in the scope document and planned for later milestones:

- Rule builder (automations), approvals, recurring tasks, task and project templates, dependencies
- Gantt, timeline and workload views; custom dashboards
- Email: invitations, notifications and password reset by email (an admin resets passwords for now). New
  leads and assignments arrive in the in-app inbox.
- Sending quotes and invoices by email. For now, save the PDF and send it yourself, then mark it sent.
- Recurring retainer invoices, vendor bills, online card payments and credit notes
- One tax rate per document, added on top of the subtotal. Tax per line and tax-inclusive prices are not built.
- More than one currency. Everything uses the workspace currency from Admin > Settings.
- Private projects and per-project membership (every team member can see every project)
- Deal-level permissions (everyone with Sales access can see and edit every deal)
- Single sign-on and two-factor authentication
- File attachments
- ClickUp import
- Payroll: working out pay, deductions and tax, and payslips. Pay records are for reference only.
- Leave that carries over or builds up month by month. Each kind of leave has one allowance per calendar year,
  the same for everyone, and a request counts against the year it starts in.
- Employee documents (contracts, ID copies), performance reviews, an organisation chart and shift rotas
- Attendance by location, device or biometric reader. A check-in records only who and when.

## Run it locally

You need Node.js 22 or newer and PostgreSQL 14 or newer.

```bash
cp .env.example .env          # then set DATABASE_URL
npm install
npm run db:migrate            # creates the tables
npm run dev                   # http://localhost:3000
```

Open the app and it takes you to the setup page, where you create the workspace and your owner account.

After pulling a newer version, run `npm install` and `npm run db:migrate` again. Migrations only add to the
database; existing data is kept.

To look around with sample data instead, run this against an **empty** database before opening the app:

```bash
npm run db:seed
```

It prints the demo sign-ins. The seed refuses to run if any user already exists.

## Run it with Docker

```bash
echo "POSTGRES_PASSWORD=ChooseALongRandomValue" >> .env
docker compose up --build
```

This starts PostgreSQL, applies the migrations and serves the app on port 3000. Use only letters and digits in
the password, because it is placed inside the database connection address.

The Docker files were written with the app but could not be exercised in the environment it was built in, so
treat the first `docker compose up` as a test.

## Production notes

- **Serve it over HTTPS.** Session cookies are marked `Secure` in production, so sign-in will not work over
  plain `http://` on anything other than `localhost`. For a first look on a private network you can set
  `SESSION_COOKIE_SECURE=false`; do not leave it that way.
- **Behind a reverse proxy**, forward the original `Host` (or `X-Forwarded-Host`) header. Server Actions
  compare it with the request origin and reject mismatches.
- `npm run build` then `npm start` runs the production server. The Docker image uses the self-contained
  build instead (`BUILD_STANDALONE=1`).
- Run `npm run db:migrate` on every deploy, before starting the new version.
- Back up the PostgreSQL database. Everything the app knows lives there.
- There is no Content-Security-Policy header yet. Add one at the proxy or in `next.config.ts` before exposing
  the app to the public internet.

## The public enquiry form

Sales can take enquiries straight from your website. Turn the form on in Admin > Sales settings, then link to
`/enquiry` on the app's address from your site's contact page or buttons. Each submission becomes a lead and
notifies everyone with Sales access.

- It is the only page that works without signing in, and its address returns a not-found page while the form is off.
- It accepts a name, email, phone, company and message, and nothing else.
- A sender is limited to 3 submissions in 10 minutes, and the form to 60 an hour in total. Behind a reverse
  proxy, make sure the proxy sets `X-Forwarded-For`, or every visitor counts as the same sender.
- The app sends `X-Frame-Options: DENY`, so the form cannot be embedded in another site as a frame. Link to it instead.

## Branding

The default palette is taken from thedigitalelites.com: green `#04EA86` on white with near-black text, set in
Inter Tight. Every green in the interface is derived from one brand colour, so changing it in
Admin > Settings re-themes the app; text on the brand colour switches between black and white for contrast.

To show the logo instead of the wordmark, either paste its `https://` address into Admin > Settings, or copy the
file into `public/brand/` and enter the path, for example `/brand/logo.webp`.

`NEXT_PUBLIC_APP_NAME` sets the name used on the sign-in page and in browser tabs.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates route types, then runs the TypeScript compiler |
| `npm test` | Unit tests (Vitest) |
| `npm run db:generate` | Writes a new SQL migration after `src/db/schema.ts` changes |
| `npm run db:migrate` | Applies migrations to `DATABASE_URL` |
| `npm run db:seed` | Demo data, on an empty database only |

## How the code is organised

```
drizzle/              SQL migrations (generated, committed)
scripts/              migrate and seed
src/db/               schema and database client
src/lib/access.ts     permission rules (pure, unit-tested)
src/lib/auth.ts       sessions and the requireUser / requireStaff / requireSales / requirePeople / requireAdmin guards
src/lib/data.ts       read queries for projects, tasks, time and clients; applies the access rules itself
src/lib/sales-data.ts read queries for Sales; every one refuses without Sales access
src/lib/sales.ts, money.ts, csv.ts   Sales rules, money and CSV handling (pure, unit-tested)
src/lib/finance-data.ts  read queries for Finance, quotes, expenses and the client's own invoices
src/lib/finance.ts    document numbers, line and tax arithmetic, invoice states, ageing (pure, unit-tested)
src/lib/people-data.ts   read queries for the Employee module; each decides what the viewer may see of a person
src/lib/people.ts     working days, leave balances, who may decide a request, tenure (pure, unit-tested)
src/actions/          every write, as Server Actions; each one starts with a guard and ends with an audit entry
src/actions/enquiry.ts  the one action that needs no sign-in: the public enquiry form
src/components/       interface pieces; files marked "use client" run in the browser
src/app/(app)/        the team's app; Sales under (app)/sales, Finance under (app)/finance, quotes, expenses,
                      and the Employee module under (app)/people, leave and attendance
src/app/portal/       the client portal
src/app/enquiry/      the public enquiry form
src/app/login, setup, account
```

Conventions worth keeping as the suite grows:

- Reads go through `src/lib/data.ts`, writes through `src/actions/`. Pages do not query the database directly.
- Every action validates its input with Zod, checks the role, writes an audit entry, then calls `refresh()`.
- Calendar dates are `YYYY-MM-DD` strings and "today" comes from the workspace time zone, never the server's.
- Money is stored as whole minor units (cents) and only formatted for display, so sums never drift.
  Quantities are stored in hundredths and tax rates in basis points for the same reason. Leave is stored in
  half days.
- A document's totals are computed on the server from its lines and stored with it. The totals shown while
  typing are a preview.
- The app runs with Next.js Cache Components. Pages read the session behind a `loading.tsx` boundary, layouts
  keep their dynamic parts inside `<Suspense>`, and server components never read the clock before a database
  call. `AGENTS.md` points to the framework docs that explain why.

## Security summary

- Passwords: bcrypt, cost 12, minimum 10 characters. Temporary passwords must be changed at first sign-in.
- Sessions: random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie; only its SHA-256 hash is stored.
  Changing or resetting a password, or deactivating an account, ends that person's sessions.
- Accounts lock for 15 minutes after 5 failed sign-ins, and the error is the same for unknown emails.
- Client users are confined to `/portal`; every query for project data checks the client account and the
  sharing flags.
- Sales data is behind its own guard on every page, query, action and export. To anyone without Sales access
  those addresses answer "not found".
- Finance data is guarded the same way. Client users can read only invoices issued to their own company.
- Each person's hourly cost is visible on the Team page to admins only, and is left out of the audit log.
- Employee records are layered. Everyone on the team sees the directory. A person also sees their own private
  contact details, leave, checklists and pay. Their manager also sees their leave. People access sees
  everything, and only People access sees HR notes. Pay amounts are left out of the audit log, and pay and
  private contact details are left out of the CSV exports.
- CSV exports neutralise cells that a spreadsheet would run as formulas, so an enquiry cannot plant one.
- Imports accept CSV files up to 500 KB and 2,000 rows, and report every row they skip.
- Response headers: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a strict referrer policy.

`npm audit` reports four moderate advisories, all in the esbuild copy bundled with `drizzle-kit`. That tool
only runs on a developer machine to generate migrations and is not part of the deployed app.
