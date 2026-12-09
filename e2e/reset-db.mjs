// Drops and recreates the walkthrough databases. Refuses any database whose
// name does not end in "_e2e" or "_e2e_staging", so it can never empty a real one.
import pg from "pg";
const { Client } = pg;

async function recreate(url) {
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  if (!/^[a-z0-9_]+_e2e(_staging)?$/.test(name)) {
    throw new Error(`Refusing to reset "${name}": the walkthrough database name must end in _e2e. Set E2E_DATABASE_URL.`);
  }
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`drop database if exists "${name}" with (force)`);
    await client.query(`create database "${name}"`);
  } finally {
    await client.end();
  }
}

(async () => {
  for (const url of process.argv.slice(2)) await recreate(url);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
