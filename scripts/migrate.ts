/**
 * Applies the SQL migrations in ./drizzle to the database in DATABASE_URL,
 * then makes sure the ready-made automations and service templates exist.
 * Run with: npm run db:migrate
 */
import "./env";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/db/client";
import { ensureLibrary } from "../src/lib/automation/install";
import { ensureServiceTemplates } from "../src/lib/install-templates";

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Migrations applied.");
  // The ready-made automations arrive switched off. Ones already there are left as they are.
  const { added } = await ensureLibrary();
  if (added > 0) console.log(`Added ${added} ready-made automations, switched off.`);
  // The service templates and QA checklists. Ones already there are left as they are, edited or not.
  const seeded = await ensureServiceTemplates();
  if (seeded.added > 0) console.log(`Added ${seeded.added} project templates and QA checklists.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
