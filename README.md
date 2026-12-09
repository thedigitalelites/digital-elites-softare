# The Digital Elites business suite

An own-branded workspace for running an agency: sales, projects, time, finance and the team's own records,
all on one foundation. Built with Next.js 16, TypeScript and PostgreSQL.

Six milestones are in: the shared foundation with the Projects module, then Sales, Finance and Employee, the
go-live foundation (invitations, two-factor sign-in, roles, notifications, email, files, backups and hosting),
and Automations and API (a rule builder, a REST API, webhooks, the integrations page, templates and custom fields).

## What works now

**Accounts and security**

- First-run setup that creates the workspace and its owner
- Sign-in with hashed passwords, server-side sessions, lockout after repeated failures
- **Invitations by email.** An admin enters a name, email and role; the person gets a link that works once,
  for 72 hours, and chooses their own password. Nobody is ever sent a password.
- **Password reset by email**, with a link that works once for 60 minutes. Resetting signs the person out everywhere.
- **Two-factor sign-in** with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and
  the like), plus ten one-time recovery codes. It is required for the owner, admins and every role that reaches
  Finance or People records, and optional for everyone else. An admin can reset someone's set-up.
- **Roles.** Eleven built-in roles (see "Roles and permissions" below). An admin can copy any of them and
  adjust the copy: one tick per area and action, and a "see money" switch where an area holds amounts.
- **Money is held back on the server.** A role without "see money" does not receive amounts at all: not in
  pages, not in the data behind them, not in search and not in exports.
- Audit log of every change and sign-in, including every change to a role and to who holds it

**Notifications**

- One inbox with read and unread, a filter per module, and "mark all as read"
- Each person chooses, per kind of event, whether it reaches them in the app, by email (straight away or in
  a daily digest at a time they pick) and as a browser push
- Quiet hours per person, 22:00 to 08:00 in their own time zone unless they change them. Nothing is emailed
  or pushed during quiet hours; it arrives when they end. The inbox in the app always updates.
- Daily reminders: tasks due tomorrow, tasks that became overdue, invoices that passed their due date

**Email**

- Sent through a provider behind a small adapter. Resend is the first one; a "file" driver writes emails to a
  folder for development.
- Two streams with separate sender addresses: transactional (invitations, notifications) and marketing
  (campaigns, used by a later milestone)
- A sending-domain screen that lists the SPF, DKIM and DMARC records to add, with a button that checks them
- Branded templates: logo or name, the brand colour, a footer with the business address, and a plain-text copy
- Every email is logged, on the Email page and on the record of the person it went to. The text of an email
  is not kept after it is sent.
- Bounces and spam complaints reported by the provider put the address on a do-not-email list

**Files**

- Attach files to a task, project, client, deal, invoice or employee record: drop them in or choose them
- Kept in a private S3-compatible bucket (Cloudflare R2, Backblaze B2 or Amazon S3). Every download goes
  through a signed link that expires after five minutes.
- Images preview in the page; PDFs open in a new tab; everything else is downloaded
- Uploading a file with the same name keeps the earlier version
- 100 MB per file unless an admin changes the limit
- An optional Google Drive folder link on clients and projects

**Backups and hosting**

- A background worker beside the app sends email, raises reminders and takes a backup of the database every night
- Backups are kept for 30 days, and Sunday's is also kept for 6 months, in a bucket away from the server
- One command restores a backup into a staging copy and checks it against the figures saved with the backup
- Docker Compose files for the whole thing: app, worker, PostgreSQL and an HTTPS proxy, with a staging copy

**Projects**

- Clients, projects, lists, and statuses that each project can customise
- Tasks with subtasks, assignees, priority, start and due dates, estimates, comments and activity history
- Four views of the same tasks: List, Board (drag and drop), Table (edit in place) and Calendar
- Filters by assignee, priority, list and text, kept in the URL so a view can be shared
- Time tracking: one running timer per person, manual entries, billable flag, weekly timesheet
- Time budget per project, with tracked time against it
- My tasks, and a home page with the week at a glance
- Search across tasks, projects and clients, including task numbers such as `WEB-12`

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
- Custom fields on deals, contacts and leads (see "Templates and custom fields" below)

**Automations**

- A rule builder with no code: "when this happens, if these conditions hold, do these steps". It lives in
  Admin > Automations.
- Triggers: a record is created or updated, a field changes, a status changes, a date arrives (for example
  "1 day after the due date"), the enquiry form is submitted, a payment is received, an incoming webhook
  arrives, or a schedule (daily, weekly, monthly, or a cron line)
- Conditions on any field of the record, joined with "all of" or "any of"
- Steps, up to 20 in a row: notify someone in the app, send an email, create a task or a list of tasks from a
  template, create a lead, a deal or a draft invoice, update a field, assign, wait, call a webhook, start
  another automation
- Merge fields such as `{{task.title}}`, `{{client.name}}` and `{{today+7}}` in any text. The builder lists
  the ones that fit the trigger and refuses a field it does not know.
- A run log per automation: every run with its steps, what each did, and why one failed. A step that fails for
  a passing reason (a timeout, a busy server) is retried after 1, 5, 15 and 60 minutes; a failed run can be
  retried by hand and carries on from the step that failed.
- When a run fails, the people who manage settings are told in their inbox
- Loop protection: an automation never triggers itself, and a chain of automations stops after five links
  with a clear message in the run log
- Six ready-made automations arrive switched off: overdue task reminder, task ready for review, new lead
  alert, client onboarding, overdue invoice reminder, payment thank-you email
- Automations run as the workspace, not as a person. The audit log shows which automation made each change.

**API and webhooks**

- A REST API under `/api/v1`, documented inside the app at Admin > API and webhooks > API reference
- Personal tokens (Account > API tokens) act as the person who made them. Service tokens (made by an admin)
  carry a role of their own. Each token is limited to the scopes ticked when it was made, is shown once, and
  can be revoked at any time.
- Reads for projects, tasks, clients, contacts, leads, deals, invoices, people and the event feed; writes for
  tasks (create, update) and leads (create). Amounts are left out of every answer unless the token's role
  may see money.
- 120 requests a minute per token, with the usual `429` and `Retry-After` when it is passed
- Outgoing webhooks: choose the events, give an address, and every event is posted there signed with
  HMAC-SHA256 (`X-TDE-Signature: t=<time>,v1=<signature>`). Failed deliveries are retried after 1, 5, 30, 120
  and 360 minutes, and each delivery is logged with the answer that came back. Amounts are left out unless
  the endpoint is set to include them.
- Incoming webhooks: an address of its own for each source (a website form, n8n, Zapier, Make), with an
  optional shared secret. What arrives is logged and can start an automation, for example "create a lead".

**Integrations**

- Admin > Integrations lists every service in the specification with its state, when it was last checked and
  a log of what happened
- Resend connects there with an API key, which is stored encrypted and checked against Resend before it is
  saved. The services that need a sign-in with the provider (Google, Slack, Stripe and the rest) are listed
  with the milestone that brings them.

**Templates and custom fields**

- Templates for projects, task lists, checklists, emails, messages, documents and forms, with merge fields and
  a preview filled with sample data
- A project can start from a project template; a task list template adds its tasks to any project, with due
  dates counted from the day it is used; email and message templates can be picked in automation steps
- Custom fields on clients, projects, tasks, deals, contacts, leads and employee records: text, number, money,
  date, single choice, multiple choice, person, tick box, link and file. A money field is hidden from roles
  that may not see money in that area, on the server as well as on screen.

**Finance**

- Quotes with line items and tax. An accepted quote becomes a draft invoice with the same lines.
- Invoices typed by hand or built from a project's unbilled tracked time, one line per task
- An invoice gets its number when it is issued, so numbers run in order with no gaps. Issued invoices are
  locked: they can be paid or voided, not edited.
- Payments recorded by hand, including part payments; overdue and part-paid states are worked out for you
- A print layout for quotes and invoices: "Print or save as PDF" gives a clean document
- Expense claims from anyone on the team, approved or rejected by a role that may approve expenses. Nobody but
  the owner can approve their own.
- Reports: who owes what by age, invoiced and received by month, profit by project (income less time cost
  and approved expenses), expenses by category; CSV exports of invoices, payments and expenses for the accountant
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
- Pay records with a start date for each change, seen only by the person and by roles with pay access
- Reports: headcount by department and employment type, leave taken and left, attendance this month; CSV
  exports of the team list and a year of leave
- "HR" in this list means a role with the employee, pay and leave permissions: Owner and Ops / Finance / HR
  out of the box. Kinds of leave, the working week, public holidays and checklist templates are set in
  Admin > People settings.

**Client portal**

- Client users sign in to a separate portal and see only their own client's shared projects
- A Client admin sees the invoices issued to their company, with what is still owed, and can print them. A
  Client member sees projects only. Drafts and void invoices are never shown.
- A project is private until someone turns on sharing; individual tasks can be hidden
- The portal shows progress, task names, statuses and due dates. It never shows descriptions, comments, time,
  files or team members.

## Roles and permissions

Admin > Roles lists them. The built-in roles follow the table in section 11 of the specification:

| Role | In short |
| --- | --- |
| Owner | Everything |
| Admin | Everything except pay and approving leave; reads finance reports and the audit log |
| Ops / Finance / HR | Runs invoices, expenses, finance reports, employee records, pay and leave; reads the rest |
| External accountant | Reads clients, invoices, expenses and finance reports; exports pay |
| Sales lead | Runs contacts, deals and quotes with money; reads projects and invoices |
| Sales rep | Works contacts, deals and quotes with deal values; reads clients without money |
| Delivery lead | Runs projects; reads contacts, the pipeline and clients, all without money |
| Delivery member | Works on projects and tasks; reads clients without money |
| Freelancer | Own expenses only, until access to a single project is built |
| Client admin | The client's portal, with invoices |
| Client member | The client's portal, projects only |

- Built-in roles cannot be edited. Copy one, name the copy, tick what it may do, and give it to people on the
  Team page. A change applies from each person's next click.
- Permissions are per area (projects, contacts, deals, quotes, client record, invoices, expenses, finance
  reports, employee records, pay, leave, settings, audit log) and per action (view, create, edit, delete,
  approve, export). "See money" is a separate switch on deals and on the client record; invoices, quotes,
  expenses, finance reports and pay are money by nature, so viewing them means seeing amounts.
- Only admin roles can change settings, only the owner can create or hand out admin roles, and nobody can
  change the role they hold themselves.
- Automations, webhooks, service tokens, integrations, templates and custom fields belong to settings, so
  only roles that can edit settings build them. A lead of a module (a role with full access to projects,
  to deals or to invoices) sees the automations that touch that module and can switch them on and off.
- Every team member can make personal API tokens. A token never does more than its owner's role allows, and
  a service token can only be given a role the admin making it could give to a person.
- Not built yet: limiting a role to "assigned to me", "my team" or "one project". Until it is, a role that
  can see an area sees all of it, and the Delivery member role is given no contacts rather than everyone's.

## Not built yet

These are in the specification and planned for later milestones:

- Record-level scope (assigned, team, one project), private projects, a session list with "sign out
  everywhere" on demand, Google sign-in
- Automation triggers and steps that wait for their modules: "message received", tags, SMS and WhatsApp,
  "post to a channel" and an AI step. Until Messaging exists, automation failures go to the inbox of the
  people who manage settings instead of an errors channel.
- Signing in to other services from the Integrations page (Google, Slack, Stripe and the rest). Only the
  Resend key connects today; file storage is still set with environment variables.
- API writes beyond tasks and leads
- Checklist, document and form templates can be written and previewed but are not used anywhere yet
- Task checklists, mentions, dependencies, recurring tasks, QA approval, Gantt and workload views,
  ClickUp import
- The Client Hub (requests, approvals, client conversations) and Messaging. Notification events for these
  exist in the catalog and are hidden until their module is built.
- Sending quotes and invoices by email. For now, save the PDF and send it yourself, then mark it sent.
- Recurring retainer invoices, vendor bills, online card payments and credit notes
- One tax rate per document, added on top of the subtotal. Tax per line and tax-inclusive prices are not built.
- More than one currency. Everything uses the workspace currency from Admin > Settings.
- Marketing email: campaigns, sequences and unsubscribe handling. The marketing stream and its sender address
  are in place for them.
- Files on messages (there are no messages yet), virus scanning of uploads, an embedded PDF viewer
- Payroll: working out pay, deductions and tax, and payslips. Pay records are for reference only.
- Leave that carries over or builds up month by month
- Error tracking (Sentry) and uptime monitoring are not wired in. `/api/health` is there for a monitor to call.
- Redis and a socket server are not part of the Docker set-up yet. The worker reads its queue from PostgreSQL;
  both arrive with the features that need them.

## Preview it in GitHub Codespaces

The quickest way to look around without installing anything. GitHub starts a private machine in the cloud,
the set-up in `.devcontainer/` installs the suite and PostgreSQL there with demo data, and the suite opens in a
new browser tab.

1. On the repository page choose **Code > Codespaces > Create codespace** on the branch you want to see, or open
   `https://codespaces.new/thedigitalelites/digital-elites-softare/tree/<branch>`.
2. Wait for the first set-up to finish. It takes a few minutes, most of it installing and building.
3. The suite opens in a new tab. If the browser blocks the pop-up, open the **Ports** tab in the codespace and
   click the address next to port 3000. The terminal shows the same address and the demo sign-ins.

A page saying "HTTP ERROR 502" at that address means the app was not up yet. Run
`bash .devcontainer/preview.sh status` in the codespace's terminal; when it says "running and answering", reload.

The demo accounts are `owner@example.com` (Owner), `priya@example.com` (Admin), `tomas@example.com` (Sales
rep), `aisha@example.com` (Delivery member) and `client@example.com` (the client portal). They share one
password, made up when the codespace is set up and shown only in its terminal: run
`bash .devcontainer/preview.sh status` to see it again. Two-factor sign-in is switched off in the preview
(`TWO_FACTOR_REQUIRED=false`), so every account goes straight in; a real installation leaves it on.

Things to know:

- The address works only while the codespace is running, and only for you, signed in to GitHub. GitHub stops an
  idle codespace after 30 minutes by default; opening it again starts the suite again with the same data.
- To show it to someone without a GitHub account, run `bash .devcontainer/preview.sh public` (and `private` to
  undo it). Anyone with the address then reaches the sign-in page; they still need the demo password. If GitHub
  refuses, the organization's Codespaces settings do not allow public ports.
- After pulling newer code into the codespace, run `bash .devcontainer/preview.sh update`.
- It is a preview, not a home for real data: emails are written to `.mail/` instead of being sent, files stay on
  the codespace's disk, and nightly backups are off. Delete the codespace when you are done; GitHub counts its
  running time and storage against the monthly allowance of the account that created it.

`preview.sh` also takes `start`, `stop` and `status`. It runs the production build, not the development server.

## Run it locally

You need Node.js 22 or newer and PostgreSQL 14 or newer. For backups you also need `pg_dump` and `pg_restore`
on the PATH, the same major version as the server or newer.

```bash
cp .env.example .env          # then set DATABASE_URL and APP_SECRET
npm install
npm run db:migrate            # creates the tables
npm run dev                   # http://localhost:3000
npm run worker                # in a second terminal: email, reminders, backups
```

The command-line scripts (`db:migrate`, `db:seed`, `worker`, `backup:restore`) read `.env` themselves, the same
file `next dev` reads. A value already set in the environment wins over the file.

Open the app and it takes you to the setup page, where you create the workspace and your owner account. The
owner is asked to set up two-factor sign-in straight away, so have an authenticator app ready.

Without an email provider the suite still works: invitation and reset links are shown on screen for you to
pass on yourself. To see emails during development, set `EMAIL_PROVIDER=file` and read them in `.mail/`.

After pulling a newer version, run `npm install` and `npm run db:migrate` again. Migrations keep existing data.

To look around with sample data instead, run this against an **empty** database before opening the app:

```bash
npm run db:seed
```

It prints the demo sign-ins. The seed refuses to run if any user already exists.

### Upgrading from milestone 5

`npm run db:migrate` adds the tables for automations, the API, webhooks, integrations and templates, and
installs the six ready-made automations switched off. Nothing that already exists changes. Afterwards:

- Restart the worker. It now also runs automations and delivers webhooks; without it nothing triggers.
- Projects have a new "Project lead" field, empty on existing projects. Automations that notify "the project
  lead" skip a project without one, so set it in each project's settings.
- If `RESEND_API_KEY` is in the environment, email keeps working as before. A key connected on the
  Integrations page takes over from it.

### Upgrading from milestone 4

`npm run db:migrate` moves everyone to a role: owners and admins keep theirs, a member who had Finance or
People access becomes Ops / Finance / HR, a member who had Sales access becomes a Sales rep, every other member
a Delivery member, and client users become Client admins. Two things to check on the Team page afterwards:

- A Sales rep has no access to Projects, as the specification's table says. Someone who did both needs a
  different role, or a copy of one with Projects ticked.
- Admins no longer see pay or approve leave. Give that work to someone with the Ops / Finance / HR role.

Owners, admins and anyone with a Finance or People role are asked to set up two-factor sign-in at their next
sign-in. Existing passwords keep working.

## Going live with Docker Compose

`docker-compose.yml` runs everything on one server: the app, the worker, PostgreSQL and Caddy, which serves
HTTPS and renews its own certificates. The Compose file is checked with `docker compose config`, but the
containers have not been started in the environment the suite was built in, so treat the first start as a test.

1. **A server and two DNS records.** Point `suite.yourdomain` at the server, and `suite-staging.yourdomain`
   if you want the staging copy. Open ports 80 and 443.
2. **Two private buckets** at Cloudflare R2, Backblaze B2 or Amazon S3: one for files, one for backups. Keep
   the backup bucket in a different account or region from the server. Switch on versioning for the files bucket.
3. **An email provider account** (Resend), an API key, and a webhook pointing at
   `https://suite.yourdomain/api/webhooks/email` for the delivered, bounced and complained events.
4. **`.env`**, copied from `.env.example`: `POSTGRES_PASSWORD`, `APP_DOMAIN`, `APP_SECRET`
   (`openssl rand -hex 32`, and keep a copy somewhere safe), the `S3_` and `BACKUP_S3_` settings, `RESEND_API_KEY`
   and `RESEND_WEBHOOK_SECRET`.
5. **Start it:** `docker compose up -d --build`. Open the address, create the workspace, set up two-factor.
6. **Email:** in Admin > Email, enter the sender addresses and the sending domain (use a subdomain such as
   `mail.yourdomain`), add the DNS records it lists at your DNS provider, press Check records, then send
   yourself a test.
7. **Check Admin > Files and backups:** the worker shows as running, file storage and backup storage show
   their buckets, and "Back up now" produces a backup within seconds.
8. **Rehearse a restore** (next section) before real data goes in, and again every quarter.

To update: `git pull`, then `docker compose up -d --build`. Migrations run before the new version starts.

### Staging and restoring a backup

Staging is a second copy of the app with its own database, on the same server, switched on with a profile.
It sends no email, takes no backups and keeps its files apart from production.

```bash
docker compose --profile staging up -d --build      # start staging on STAGING_DOMAIN
docker compose stop staging-app                     # before restoring into it
docker compose run --rm worker npm run backup:restore
docker compose --profile staging up -d              # start it again and sign in to look
```

`backup:restore` downloads the newest nightly backup, checks its checksum, restores it into the staging
database, then compares the number of rows in the main tables and the migrations applied with the figures
saved beside the backup. It ends with `RESTORE OK` or says what differs. It refuses to restore over the
live database. To restore a particular night, add `-- --key daily/tde-2026-12-08.dump`; to restore somewhere
else, add `-- --to postgres://…`.

Sign-ins on staging are the same as production at the time of the backup, two-factor included, because
staging uses the same `APP_SECRET`. Files attached in production are not in the database backup: they stay
in the files bucket, and staging shows their names without being able to open them.

**If production is lost:** start a new server with the same `.env`, then, before starting the app:

```bash
docker compose up -d db
docker compose run --rm worker npm run backup:restore -- --to postgres://tde:<password>@db:5432/tde_suite --allow-live
docker compose up -d
```

`--allow-live` is the only way the script will write over the live database. Use it for this and nothing else.

## Environment variables

`.env.example` lists every one with a note. The ones that matter most:

| Variable | What it is for |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection (built for you under Docker Compose) |
| `APP_SECRET` | Encrypts two-factor secrets and signs file links. Required in production. Losing it means everyone sets up two-factor again. |
| `APP_URL` / `APP_DOMAIN` | The public address, used in email links |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_FROM` | Email. Leave unset to show links on screen instead. |
| `FILES_DRIVER`, `S3_*` | Where attached files are kept |
| `BACKUP_DRIVER`, `BACKUP_S3_*`, `BACKUP_HOUR` | Where backups go, and when (02:00 workspace time by default) |
| `STAGING_DATABASE_URL` | Where `backup:restore` restores to |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Browser push. Make a key pair with `npm run push:keys`. Without them push is simply not offered. |
| `API_RATE_LIMIT_PER_MINUTE` | Requests one API token may make in a minute (120 by default) |
| `WEBHOOK_ALLOW_PRIVATE_HOSTS` | Leave unset in production. `true` lets webhooks reach private addresses such as `localhost`, for development. |

`APP_SECRET` now also encrypts webhook secrets and the keys saved on the Integrations page, so the note about
keeping it safe covers those too.

## Production notes

- **Serve it over HTTPS.** Session cookies are marked `Secure` in production, so sign-in will not work over
  plain `http://` on anything other than `localhost`. The Compose set-up does this for you.
- **Behind your own reverse proxy**, forward the original `Host` (or `X-Forwarded-Host`) header. Server Actions
  and uploads compare it with the request origin and reject mismatches. Allow request bodies as large as the
  upload limit.
- Without Docker: `npm run build`, `npm run db:migrate`, then `npm start` and `npm run worker` as two
  long-running processes. Email, reminders and backups stop when the worker stops; Admin > Files and backups
  shows when it was last seen.
- **Keep the repository private.** The specification asks for it, and the deploy files name your set-up.
- `.github/dependabot.yml` asks GitHub to propose dependency updates weekly. Switch on Dependabot alerts in the
  repository's settings to be told about security advisories.
- There is no Content-Security-Policy header yet. Add one at the proxy or in `next.config.ts` before exposing
  the app to the public internet.
- A locked-out owner (phone and recovery codes both lost) is reset from the server:
  `npm run auth:reset-2fa -- owner@yourdomain`.

## The public enquiry form

Sales can take enquiries straight from your website. Turn the form on in Admin > Sales settings, then link to
`/enquiry` on the app's address from your site's contact page or buttons. Each submission becomes a lead and
notifies everyone whose role covers leads.

- It works without signing in, and its address returns a not-found page while the form is off.
- It accepts a name, email, phone, company and message, and nothing else.
- A sender is limited to 3 submissions in 10 minutes, and the form to 60 an hour in total. Behind a reverse
  proxy, make sure the proxy sets `X-Forwarded-For`, or every visitor counts as the same sender.
- The app sends `X-Frame-Options: DENY`, so the form cannot be embedded in another site as a frame. Link to it instead.

## Branding

The default palette is taken from thedigitalelites.com: green `#04EA86` on white with near-black text, set in
Inter Tight. Every green in the interface is derived from one brand colour, so changing it in
Admin > Settings re-themes the app and its emails; text on the brand colour switches between black and white
for contrast.

To show the logo instead of the wordmark, either paste its `https://` address into Admin > Settings, or copy the
file into `public/brand/` and enter the path, for example `/brand/logo.webp`. Emails show the logo only when
its address is `https://`.

`NEXT_PUBLIC_APP_NAME` sets the name used on the sign-in page and in browser tabs.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run worker` | The background worker. `npm run worker -- --once all` runs every job once and exits; `--once automations` or `--once webhooks` runs just that one. |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates route types, then runs the TypeScript compiler |
| `npm test` | Unit tests (Vitest) |
| `e2e/run.sh` | Browser walkthroughs (see below) |
| `npm run db:generate` | Writes a new SQL migration after `src/db/schema.ts` changes |
| `npm run db:migrate` | Applies migrations to `DATABASE_URL` |
| `npm run db:seed` | Demo data, on an empty database only |
| `npm run backup:now` | Takes a backup now |
| `npm run backup:restore` | Restores the newest backup into the staging database and checks it |
| `npm run push:keys` | Makes a key pair for browser push |
| `npm run auth:reset-2fa -- <email>` | Removes one person's two-factor set-up from the server |

## Walkthroughs

`e2e/` holds scripted browser walkthroughs, one per milestone, that click through the app the way a person
would and check what comes back. `06-go-live.mjs` covers each "done when" line of milestone 5 and
`07-automations-api.mjs` each one of milestone 6.

```bash
npx playwright install chromium                                   # once
export E2E_DATABASE_URL=postgres://postgres:postgres@localhost:5432/tde_e2e
e2e/run.sh                                                        # build, then all seven
e2e/run.sh 07                                                     # only milestone 6
```

The milestone 6 walkthrough starts two small servers of its own on ports 4310 and 4311. The first stands in
for n8n: it receives the outgoing webhooks and checks their signatures. The second stands in for Resend's
API, so the Integrations page can be tried without a real key.

Each run drops and recreates the database named in `E2E_DATABASE_URL` and a second one with `_staging` added,
and refuses any name that does not end in `_e2e`. It starts the app and the worker on port 3100 with the file
email driver and local file and backup folders under `e2e/.out`, so nothing leaves the machine. Two-factor
codes are worked out from the key shown on the set-up page, the way an authenticator app does it.

## How the code is organised

```
drizzle/              SQL migrations (generated, committed), one per milestone
scripts/              migrate, seed, the worker, restore, and the two-factor reset
deploy/Caddyfile      the HTTPS proxy's configuration
e2e/                  browser walkthroughs
src/db/               schema and database client
src/lib/permissions.ts  areas, actions, built-in roles, can() and seesMoney() (pure, unit-tested)
src/lib/access.ts     the rules built on them: who may see a project, manage a person, edit a role
src/lib/auth.ts       sessions and the requireUser / requireStaff / requireCan / requireClientUser guards
src/lib/totp.ts, secret.ts, tokens.ts   two-factor codes, encryption and signing, single-use links
src/lib/data.ts       read queries for projects, tasks, time and clients; applies the access rules itself
src/lib/sales-data.ts, finance-data.ts, people-data.ts   read queries per module; each checks the role and
                      leaves money out for roles without it
src/lib/notifications.ts, notify.ts   the event catalog, quiet hours and digest timing; raising a notification
src/lib/email/        templates, the provider adapter, the outbox, the webhook reader, the domain check
src/lib/files.ts, storage/   file names and types; the S3 and local stores with signed links
src/lib/backup-plan.ts  which backups to keep, and the manifest check
src/lib/audit-log.ts  writes the audit entry and, for the actions on its list, the event automations listen to
src/lib/ops/          the writes that people, automations and the API all share (tasks, leads, deals, fields)
src/lib/automation/   the catalog of events and fields, conditions, merge fields, schedules, and the engine
src/lib/api/          tokens and scopes, the request wrapper, and what each record looks like in an answer
src/lib/webhooks/     signing, the private-address check, delivery with retries, incoming sources
src/lib/custom-fields.ts, templates.ts, integrations.ts   field types, template kinds, the list of services
src/jobs/             what the worker runs: notification emails, digests, reminders, clean-up, backup
src/actions/          every write, as Server Actions; each one starts with a guard and ends with an audit entry
src/app/api/          file upload and download, the email webhook, the health check
src/app/api/v1/       the REST API
src/app/api/hooks/    incoming webhooks
src/components/       interface pieces; files marked "use client" run in the browser
src/app/(app)/        the team's app
src/app/portal/       the client portal
src/app/login, forgot, reset, invite, setup, account
```

Conventions worth keeping as the suite grows:

- Reads go through the `*-data.ts` files, writes through `src/actions/`. Pages do not query the database directly.
- Every action validates its input with Zod, checks the role with `requireCan(area, action)`, writes an audit
  entry, then calls `refresh()`.
- **Money is removed where the data is read**, not where it is shown. A function that returns records with
  amounts takes the reader and returns `null` for amounts they may not see. Pages only decide how to show a
  missing amount.
- An email or notification is written to its table in the same transaction as the change that causes it; the
  worker sends it. Nothing is sent from a request.
- An automation or an API call changes a record through the same function in `src/lib/ops/` that the page
  uses, so the same rules and the same audit entry apply whoever asked.
- Events come from the audit log through an explicit list (`FROM_AUDIT` in `automation/catalog.ts`). An action
  that is not on the list never becomes an event: pay, employee records, sessions, roles and settings are not.
- Calendar dates are `YYYY-MM-DD` strings and "today" comes from the workspace time zone, never the server's.
- Money is stored as whole minor units (cents) and only formatted for display, so sums never drift.
- The app runs with Next.js Cache Components. Pages read the session behind a `loading.tsx` boundary, layouts
  keep their dynamic parts inside `<Suspense>`, and server components never read the clock before a database
  call. `AGENTS.md` points to the framework docs that explain why.

## Security summary

- Passwords: bcrypt, cost 12, minimum 10 characters. Invitation, reset and sign-in links are random 256-bit
  tokens; only their SHA-256 hash is stored, each works once, and a newer link cancels the older one.
- Two-factor: time-based codes (RFC 6238). The secret is encrypted in the database with a key derived from
  `APP_SECRET`. A code cannot be used twice. Recovery codes are stored hashed and work once each.
- Sessions: random 256-bit token in an `HttpOnly`, `SameSite=Lax`, `Secure` cookie; only its hash is stored.
  Changing or resetting a password, deactivating an account or resetting two-factor ends that person's sessions.
- Accounts lock for 15 minutes after 5 failed passwords or codes, and the error is the same for unknown emails.
  Password reset answers the same whether or not the address has an account, and sends one link per address
  every two minutes at most.
- Every page, query, action, export and file link checks the role on the server. An address a role may not
  open answers "not found".
- Money fields are left out of responses for roles without them. Pay amounts and hourly cost are left out of
  the audit log, search and the CSV exports.
- Client users are confined to `/portal`; every query for their data checks the client account and the
  sharing flags. They cannot open files.
- Files: the type is taken from the file's extension, not from what the browser claims; only images and PDF
  are ever shown in the browser, everything else is downloaded; names are cleaned; links are signed, expire
  after five minutes and are refused if altered.
- The email webhook accepts only requests signed with the provider's secret and less than five minutes old.
- API tokens are random, shown once and stored as a SHA-256 hash. A token can do what its role allows and its
  scopes name, whichever is less; an owner's token gets no shortcut past that check. Money keys are absent
  from an answer, not empty, for a token that may not see them.
- Outgoing webhooks are signed over the time and the body, so the receiver can refuse an altered or replayed
  request. Their secrets are stored encrypted and shown once. The address is resolved before each request and
  refused if it points at a private or local address.
- Incoming webhook addresses hold a random token stored as a hash; a shared secret can be required on top.
  Bodies over 256 KB and more than 60 requests a minute per source are refused.
- Pay, employee records, sign-ins, roles and settings never become events, so they cannot reach an
  automation, a webhook or the event feed.
- Uploads and Server Actions reject requests from other origins.
- CSV exports neutralise cells that a spreadsheet would run as formulas.
- Response headers: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a strict referrer policy,
  and `Strict-Transport-Security` from the proxy.

`npm audit --omit=dev` reports nothing for what is deployed. `npm audit` also lists moderate advisories in the
esbuild copy bundled with `drizzle-kit`, which only runs on a developer machine to generate migrations.
