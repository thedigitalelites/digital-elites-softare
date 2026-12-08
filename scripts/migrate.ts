/**
 * Applies the SQL migrations in ./drizzle to the database in DATABASE_URL.
 * Run with: npm run db:migrate
 */
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "../src/db/client";

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Migrations applied.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
