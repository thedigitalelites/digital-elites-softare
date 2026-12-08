# The Digital Elites business suite

An own-branded workspace for running client work: projects and tasks today, with sales, finance and employee
modules planned on the same foundation. Built with Next.js 16, TypeScript and PostgreSQL.

This is milestone 1: the shared foundation and the Projects module.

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

**Client portal**

- Client users sign in to a separate portal and see only their own client's shared projects
- A project is private until someone turns on sharing; individual tasks can be hidden
- The portal shows progress, task names, statuses and due dates. It never shows descriptions, comments, time
  or team members.

## Not built yet

These are in the scope document and planned for later milestones:

- Rule builder (automations), approvals, recurring tasks, task and project templates, dependencies
- Gantt, timeline and workload views; custom dashboards
- Email: invitations, notifications and password reset by email (an admin resets passwords for now)
- Private projects and per-project membership (every team member can see every project)
- Single sign-on and two-factor authentication
- File attachments
- ClickUp import
- Sales, Finance and Employee modules

## Run it locally

You need Node.js 22 or newer and PostgreSQL 14 or newer.

```bash
cp .env.example .env          # then set DATABASE_URL
npm install
npm run db:migrate            # creates the tables
npm run dev                   # http://localhost:3000
```

Open the app and it takes you to the setup page, where you create the workspace and your owner account.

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
src/lib/auth.ts       sessions and the requireUser / requireStaff / requireAdmin guards
src/lib/data.ts       every read query; applies the access rules itself
src/actions/          every write, as Server Actions; each one starts with a guard and ends with an audit entry
src/components/       interface pieces; files marked "use client" run in the browser
src/app/(app)/        the team's app
src/app/portal/       the client portal
src/app/login, setup, account
```

Conventions worth keeping as the suite grows:

- Reads go through `src/lib/data.ts`, writes through `src/actions/`. Pages do not query the database directly.
- Every action validates its input with Zod, checks the role, writes an audit entry, then calls `refresh()`.
- Calendar dates are `YYYY-MM-DD` strings and "today" comes from the workspace time zone, never the server's.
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
- Response headers: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a strict referrer policy.

`npm audit` reports four moderate advisories, all in the esbuild copy bundled with `drizzle-kit`. That tool
only runs on a developer machine to generate migrations and is not part of the deployed app.
