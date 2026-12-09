/**
 * Fills an EMPTY development database with a demo workspace so the app can be
 * explored straight away. It refuses to run if any user already exists, so it
 * cannot overwrite a real workspace.
 *
 * Run with: npm run db:seed
 * Optional: SEED_PASSWORD (otherwise a random one is generated and printed),
 *           SEED_TIMEZONE (default UTC).
 *
 * Every person and company below is invented.
 */
import { randomBytes } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { db, pool, type Tx } from "../src/db/client";
import {
  activities,
  auditLog,
  clients,
  comments,
  contacts,
  customFields,
  deals,
  leads,
  lists,
  pipelineStages,
  projects,
  statuses,
  taskAssignees,
  tasks,
  timeEntries,
  users,
  workspace,
  type Priority,
} from "../src/db/schema";
import { addDays, isValidTimeZone, startOfWeek, todayInZone } from "../src/lib/format";
import { hashPassword, passwordProblem } from "../src/lib/password";

const STATUS_SET = [
  { name: "To do", category: "todo", color: "#8A8780" },
  { name: "In progress", category: "in_progress", color: "#2F7DE1" },
  { name: "In review", category: "in_progress", color: "#D99A00" },
  { name: "Done", category: "done", color: "#189E73" },
] as const;

type TaskSeed = {
  title: string;
  status: 0 | 1 | 2 | 3;
  priority?: Priority;
  due?: number; // days from today
  who?: number[]; // indexes into the team
  list?: number;
  estimate?: number; // minutes
  subtasks?: { title: string; done: boolean }[];
};

const DAY = 86_400_000;

/** A small, believable pipeline: prospects, contacts, deals at every stage, leads and follow-ups. */
async function seedSales(tx: Tx, ctx: { team: { id: string }[]; clientIds: string[]; today: string }) {
  const { team, clientIds, today } = ctx;
  const [owner, priya, tomas] = team;
  // Tomas sells. Aisha does not, which shows that Sales is opt-in for members.
  await tx.update(users).set({ salesAccess: true }).where(eq(users.id, tomas.id));

  const stages = await tx.select().from(pipelineStages).orderBy(asc(pipelineStages.position));
  const [service] = await tx
    .insert(customFields)
    .values({ entity: "deal", label: "Service", type: "select", options: ["Website", "SEO", "Branding", "Care plan"] })
    .returning({ id: customFields.id });

  const prospects = await tx
    .insert(clients)
    .values([
      { name: "Lakeside Veterinary Clinic", lifecycle: "prospect", website: "lakesidevets.example", createdBy: priya.id },
      { name: "Bright Path Tutoring", lifecycle: "prospect", createdBy: tomas.id },
      { name: "Summit Roofing Co", lifecycle: "prospect", createdBy: tomas.id },
    ])
    .returning({ id: clients.id });

  const people = await tx
    .insert(contacts)
    .values([
      { name: "Dr. Hannah Cole", email: "hannah@mapledental.example", phone: "+1 555 0142", jobTitle: "Practice owner", clientId: clientIds[0], ownerId: priya.id },
      { name: "Marcus Webb", email: "marcus@northgateplumbing.example", jobTitle: "Owner", clientId: clientIds[1], ownerId: priya.id },
      { name: "Elena Sato", email: "elena@harborphysio.example", jobTitle: "Clinic manager", clientId: clientIds[2], ownerId: owner.id },
      { name: "Dr. Omar Haddad", email: "omar@lakesidevets.example", phone: "+1 555 0178", jobTitle: "Clinic director", clientId: prospects[0].id, ownerId: priya.id },
      { name: "Grace Lindqvist", email: "grace@brightpath.example", jobTitle: "Founder", clientId: prospects[1].id, ownerId: tomas.id },
      { name: "Dev Patel", email: "dev@summitroofing.example", phone: "+1 555 0163", jobTitle: "Operations manager", clientId: prospects[2].id, ownerId: tomas.id },
    ])
    .returning({ id: contacts.id });

  const leadRows = await tx
    .insert(leads)
    .values([
      {
        name: "Nadia Rahman",
        email: "nadia@rahmanaccounting.example",
        companyName: "Rahman & Co Accounting",
        source: "Website form",
        message: "We need a new website with a secure area where clients can upload documents. Budget is around 8,000. Could we talk this week?",
      },
      {
        name: "Peter Olsen",
        phone: "+1 555 0119",
        companyName: "Olsen Landscaping",
        source: "Referral",
        message: "Referred by Marcus at Northgate Plumbing. Wants more local enquiries before spring.",
        status: "working",
        ownerId: tomas.id,
      },
      { name: "Grace Lindqvist", email: "grace@brightpath.example", companyName: "Bright Path Tutoring", source: "Website form", message: "Starting a tutoring business and need a name, logo and simple site.", status: "converted", ownerId: tomas.id },
      { name: "Rank Booster Team", email: "offers@rank-booster.example", source: "Website form", message: "We can get your site to page one in 7 days. Reply for pricing.", status: "disqualified", disqualifiedReason: "Spam" },
    ])
    .returning({ id: leads.id });

  const [website] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.key, "WEB")).limit(1);
  const dealSeeds: {
    title: string;
    client: string;
    contact: string;
    stage: number;
    amount: number;
    close: number | null; // days from today
    by: string;
    service: string;
    source: string;
    status?: "won" | "lost";
    lostReason?: string;
    lead?: string;
  }[] = [
    { title: "New clinic website", client: prospects[0].id, contact: people[3].id, stage: 2, amount: 1_450_000, close: 12, by: priya.id, service: "Website", source: "Referral" },
    { title: "Local SEO retainer, 12 months", client: prospects[0].id, contact: people[3].id, stage: 1, amount: 960_000, close: 30, by: priya.id, service: "SEO", source: "Referral" },
    { title: "Brand and website starter", client: prospects[1].id, contact: people[4].id, stage: 0, amount: 680_000, close: 45, by: tomas.id, service: "Branding", source: "Website form", lead: leadRows[2].id },
    { title: "Lead-generation site and landing pages", client: prospects[2].id, contact: people[5].id, stage: 3, amount: 1_120_000, close: 5, by: tomas.id, service: "Website", source: "Cold outreach" },
    { title: "Website care plan", client: clientIds[1], contact: people[1].id, stage: 2, amount: 360_000, close: -3, by: priya.id, service: "Care plan", source: "Existing client" },
    { title: "Patient booking app, phase 2", client: clientIds[2], contact: people[2].id, stage: 1, amount: 1_800_000, close: 60, by: owner.id, service: "Website", source: "Existing client" },
    { title: "Website redesign", client: clientIds[0], contact: people[0].id, stage: 3, amount: 1_200_000, close: null, by: priya.id, service: "Website", source: "Referral", status: "won" },
    { title: "Print brochure series", client: clientIds[1], contact: people[1].id, stage: 1, amount: 240_000, close: null, by: tomas.id, service: "Branding", source: "Existing client", status: "lost", lostReason: "Service we do not offer" },
  ];
  const dealRows = await tx
    .insert(deals)
    .values(
      dealSeeds.map((d, i) => ({
        number: i + 1,
        title: d.title,
        clientId: d.client,
        contactId: d.contact,
        stageId: stages[d.stage].id,
        status: d.status ?? ("open" as const),
        ownerId: d.by,
        amount: d.amount,
        expectedCloseDate: d.close === null ? null : addDays(today, d.close),
        source: d.source,
        lostReason: d.lostReason ?? "",
        customValues: { [service.id]: d.service },
        position: (i + 1) * 1000,
        closedAt: d.status ? new Date(Date.now() - 14 * DAY) : null,
        projectId: d.status === "won" ? (website?.id ?? null) : null,
        leadId: d.lead ?? null,
        createdBy: d.by,
        createdAt: new Date(Date.now() - (d.status ? 45 : 6 + i * 3) * DAY),
      })),
    )
    .returning({ id: deals.id });
  await tx.update(workspace).set({ dealSeq: dealSeeds.length }).where(eq(workspace.id, 1));
  if (website) await tx.update(projects).set({ contractValue: 1_200_000 }).where(eq(projects.id, website.id));

  const logged = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY);
  await tx.insert(activities).values([
    { type: "call", subject: "Discovery call", body: "Wants online booking, a page per service and client reviews. Decision by the end of the month.", dealId: dealRows[0].id, ownerId: priya.id, createdBy: priya.id, doneAt: logged(5), createdAt: logged(5) },
    { type: "email", subject: "Sent the proposal", body: "Two options: template-based build, or custom design with booking integration.", dealId: dealRows[0].id, ownerId: priya.id, createdBy: priya.id, doneAt: logged(2), createdAt: logged(2) },
    { type: "call", subject: "Walk through the proposal with Omar", dealId: dealRows[0].id, ownerId: priya.id, createdBy: priya.id, dueDate: addDays(today, 2) },
    { type: "todo", subject: "Send the keyword shortlist", dealId: dealRows[1].id, ownerId: priya.id, createdBy: priya.id, dueDate: today },
    { type: "note", subject: "Budget is tight until the business launches", body: "Open to a phased start: brand first, website a month later.", dealId: dealRows[2].id, ownerId: tomas.id, createdBy: tomas.id, doneAt: logged(1), createdAt: logged(1) },
    { type: "meeting", subject: "Site visit and requirements", body: "They want quote requests to go straight to the office phone.", dealId: dealRows[3].id, ownerId: tomas.id, createdBy: tomas.id, doneAt: logged(4), createdAt: logged(4) },
    { type: "todo", subject: "Send the revised quote", dealId: dealRows[3].id, ownerId: tomas.id, createdBy: tomas.id, dueDate: addDays(today, -1) },
    { type: "meeting", subject: "Scoping workshop for phase 2", dealId: dealRows[5].id, ownerId: owner.id, createdBy: owner.id, dueDate: addDays(today, 6) },
    { type: "call", subject: "First call", body: "Around 15 enquiries a month now, wants 40. Sending examples of similar sites.", leadId: leadRows[1].id, ownerId: tomas.id, createdBy: tomas.id, doneAt: logged(1), createdAt: logged(1) },
    { type: "email", subject: "Send landscaping case studies", leadId: leadRows[1].id, ownerId: tomas.id, createdBy: tomas.id, dueDate: addDays(today, 1) },
  ]);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  if (n > 0) {
    throw new Error("This database already has users. The demo seed only runs on an empty database.");
  }

  const password = process.env.SEED_PASSWORD ?? randomBytes(9).toString("base64url");
  const problem = passwordProblem(password);
  if (problem) throw new Error(`SEED_PASSWORD: ${problem}`);
  const timezone =
    process.env.SEED_TIMEZONE && isValidTimeZone(process.env.SEED_TIMEZONE) ? process.env.SEED_TIMEZONE : "UTC";
  const today = todayInZone(timezone);
  const weekStart = startOfWeek(today, 1);
  const daysIntoWeek = Math.round((Date.parse(today) - Date.parse(weekStart)) / 86_400_000);
  const passwordHash = await hashPassword(password);

  await db.transaction(async (tx) => {
    await tx.insert(workspace).values({ id: 1, name: "The Digital Elites", timezone });

    const team = await tx
      .insert(users)
      .values([
        { name: "Demo Owner", email: "owner@example.com", role: "owner" as const, passwordHash },
        { name: "Priya Raman", email: "priya@example.com", role: "admin" as const, passwordHash },
        { name: "Tomas Lind", email: "tomas@example.com", role: "member" as const, passwordHash },
        { name: "Aisha Bello", email: "aisha@example.com", role: "member" as const, passwordHash },
      ])
      .returning({ id: users.id, name: users.name });

    const clientRows = await tx
      .insert(clients)
      .values([
        {
          name: "Maple Dental Studio",
          contactName: "Dr. Hannah Cole",
          contactEmail: "hannah@mapledental.example",
          phone: "+1 555 0142",
          website: "mapledental.example",
          createdBy: team[0].id,
        },
        {
          name: "Northgate Plumbing",
          contactName: "Marcus Webb",
          contactEmail: "marcus@northgateplumbing.example",
          createdBy: team[0].id,
        },
        {
          name: "Harbor Physiotherapy",
          contactName: "Elena Sato",
          contactEmail: "elena@harborphysio.example",
          createdBy: team[0].id,
        },
      ])
      .returning({ id: clients.id });

    await tx.insert(users).values({
      name: "Hannah Cole",
      email: "client@example.com",
      role: "client",
      clientId: clientRows[0].id,
      passwordHash,
    });

    const projectSeeds: {
      name: string;
      key: string;
      client: number | null;
      due: number;
      budgetHours: number | null;
      shared: boolean;
      lists: string[];
      tasks: TaskSeed[];
    }[] = [
      {
        name: "Website redesign",
        key: "WEB",
        client: 0,
        due: 24,
        budgetHours: 120,
        shared: true,
        lists: ["Design", "Development", "Launch"],
        tasks: [
          { title: "Kickoff call and goals workshop", status: 3, due: -12, who: [1], list: 0, estimate: 120 },
          { title: "Sitemap and page inventory", status: 3, due: -8, who: [3], list: 0, estimate: 180 },
          {
            title: "Homepage design",
            status: 2,
            priority: "high",
            due: 1,
            who: [3],
            list: 0,
            estimate: 600,
            subtasks: [
              { title: "Hero and booking call to action", done: true },
              { title: "Services section", done: true },
              { title: "Patient reviews section", done: false },
            ],
          },
          { title: "Service page template", status: 1, due: 4, who: [3], list: 0, estimate: 360 },
          { title: "Online booking form", status: 1, priority: "urgent", due: -1, who: [2], list: 1, estimate: 480 },
          { title: "Set up staging site", status: 3, due: -5, who: [2], list: 1, estimate: 90 },
          { title: "Build homepage", status: 0, due: 8, who: [2], list: 1, estimate: 720 },
          { title: "Migrate blog posts", status: 0, priority: "low", due: 14, who: [2, 3], list: 1 },
          { title: "Speed and accessibility pass", status: 0, due: 18, who: [2], list: 2, estimate: 240 },
          { title: "Redirect map from the old site", status: 0, priority: "high", due: 20, who: [0], list: 2 },
          { title: "Launch checklist and go-live", status: 0, due: 24, who: [0, 1], list: 2 },
        ],
      },
      {
        name: "Local SEO retainer",
        key: "SEO",
        client: 1,
        due: 60,
        budgetHours: 40,
        shared: false,
        lists: ["This month"],
        tasks: [
          { title: "Audit Google Business Profile", status: 3, due: -6, who: [1], list: 0, estimate: 120 },
          { title: "Fix name, address and phone on directory listings", status: 1, due: 2, who: [1], list: 0 },
          { title: "Service-area landing pages: Katy, Fulshear, Cinco Ranch", status: 1, priority: "high", due: 6, who: [3], list: 0, estimate: 540 },
          { title: "Monthly ranking and calls report", status: 0, due: 2, who: [0], list: 0, estimate: 90 },
          { title: "Ask five recent customers for reviews", status: 0, priority: "low", due: 12, list: 0 },
        ],
      },
      {
        name: "Brand refresh",
        key: "BRD",
        client: 2,
        due: 40,
        budgetHours: 60,
        shared: true,
        lists: ["Identity"],
        tasks: [
          { title: "Discovery interview with the owner", status: 3, due: -3, who: [1, 3], list: 0, estimate: 90 },
          { title: "Three logo directions", status: 1, priority: "high", due: 5, who: [3], list: 0, estimate: 900 },
          { title: "Colour and type system", status: 0, due: 15, who: [3], list: 0 },
          { title: "Clinic signage mockups", status: 0, due: 28, list: 0 },
        ],
      },
      {
        name: "Agency website upkeep",
        key: "TDE",
        client: null,
        due: 90,
        budgetHours: null,
        shared: false,
        lists: [],
        tasks: [
          { title: "Publish the December case study", status: 1, due: -1, who: [0] },
          { title: "Update the team page photos", status: 0, priority: "low", due: 21, who: [3] },
        ],
      },
    ];

    let position = 0;
    for (const seed of projectSeeds) {
      const [project] = await tx
        .insert(projects)
        .values({
          name: seed.name,
          key: seed.key,
          clientId: seed.client === null ? null : clientRows[seed.client].id,
          startDate: addDays(today, -14),
          dueDate: addDays(today, seed.due),
          budgetMinutes: seed.budgetHours === null ? null : seed.budgetHours * 60,
          clientVisible: seed.shared,
          createdBy: team[0].id,
        })
        .returning({ id: projects.id });
      const statusRows = await tx
        .insert(statuses)
        .values(STATUS_SET.map((s, i) => ({ ...s, projectId: project.id, position: i })))
        .returning({ id: statuses.id, category: statuses.category });
      const listRows = seed.lists.length
        ? await tx
            .insert(lists)
            .values(seed.lists.map((name, i) => ({ projectId: project.id, name, position: i })))
            .returning({ id: lists.id })
        : [];

      let number = 0;
      for (const t of seed.tasks) {
        number += 1;
        position += 1000;
        const status = statusRows[t.status];
        const [task] = await tx
          .insert(tasks)
          .values({
            projectId: project.id,
            listId: t.list === undefined ? null : (listRows[t.list]?.id ?? null),
            number,
            title: t.title,
            statusId: status.id,
            priority: t.priority ?? "normal",
            dueDate: t.due === undefined ? null : addDays(today, t.due),
            estimateMinutes: t.estimate ?? null,
            position,
            completedAt: status.category === "done" ? new Date() : null,
            createdBy: team[0].id,
          })
          .returning({ id: tasks.id });
        if (t.who?.length) {
          await tx.insert(taskAssignees).values(t.who.map((i) => ({ taskId: task.id, userId: team[i].id })));
        }
        await tx.insert(auditLog).values({
          actorId: team[0].id,
          action: "task.create",
          entityType: "task",
          entityId: task.id,
          summary: `created ${seed.key}-${number} ${t.title}`,
        });
        for (const sub of t.subtasks ?? []) {
          number += 1;
          position += 1000;
          const subStatus = statusRows[sub.done ? 3 : 0];
          await tx.insert(tasks).values({
            projectId: project.id,
            parentId: task.id,
            listId: t.list === undefined ? null : (listRows[t.list]?.id ?? null),
            number,
            title: sub.title,
            statusId: subStatus.id,
            position,
            completedAt: sub.done ? new Date() : null,
            createdBy: team[0].id,
          });
        }
        // A little tracked time on started and finished work, spread over this week.
        if (t.status !== 0 && t.who?.length) {
          const day = addDays(weekStart, number % (daysIntoWeek + 1));
          const stamp = new Date();
          await tx.insert(timeEntries).values({
            userId: team[t.who[0]].id,
            projectId: project.id,
            taskId: task.id,
            workDate: day,
            startedAt: stamp,
            endedAt: stamp,
            minutes: 45 + (number % 4) * 30,
            note: "",
          });
        }
        if (t.title === "Homepage design") {
          await tx.insert(comments).values([
            { taskId: task.id, authorId: team[3].id, body: "First pass is in the shared folder. The hero uses the new booking button." },
            { taskId: task.id, authorId: team[1].id, body: "Looks good. Can we try the reviews section above the services list?" },
          ]);
        }
      }
      await tx.update(projects).set({ taskSeq: number }).where(sql`${projects.id} = ${project.id}`);
    }

    await seedSales(tx, { team, clientIds: clientRows.map((c) => c.id), today });
  });

  console.log("Demo workspace created.");
  console.log("  Owner:   owner@example.com");
  console.log("  Admin:   priya@example.com");
  console.log("  Members: tomas@example.com (has Sales access), aisha@example.com (does not)");
  console.log("  Client:  client@example.com (portal user for Maple Dental Studio)");
  console.log(`  Password for all demo accounts: ${password}`);
  console.log("Use this data for exploring only. Start from an empty database for real work.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
