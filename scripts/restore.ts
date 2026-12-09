/**
 * Restores a backup into another database and checks the result.
 *
 *   npm run backup:restore -- --to postgres://…/tde_staging             newest nightly backup
 *   npm run backup:restore -- --to postgres://…/tde_staging --key daily/tde-2026-12-08.dump
 *
 * The target is the staging database: it is emptied and replaced. The script
 * refuses to restore over the database in DATABASE_URL unless --allow-live is
 * given, which is for rebuilding a lost server and nothing else. After restoring it
 * compares the row counts and the number of migrations with the figures saved
 * beside the backup, and exits with an error if they differ.
 */
import "./env";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";
import { databaseFingerprint } from "../src/jobs/backup";
import { latestBackup, manifestMismatches, type BackupManifest } from "../src/lib/backup-plan";
import { backupStore } from "../src/lib/storage";

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

/** Host, port and database name, for telling two connection addresses apart whatever the credentials. */
function target(url: string): string {
  const u = new URL(url);
  return `${u.hostname}:${u.port || "5432"}${u.pathname}`;
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    child.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    child.on("error", (err) => reject(new Error(`${command} could not be started: ${err.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(errors) : reject(new Error(`${command} failed (${code}): ${errors.trim().slice(0, 600)}`))));
  });
}

async function text(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const to = argument("to") ?? process.env.STAGING_DATABASE_URL;
  if (!to) throw new Error("Say where to restore to: --to <connection address of the staging database>, or set STAGING_DATABASE_URL.");
  if (process.env.DATABASE_URL && target(process.env.DATABASE_URL) === target(to) && !process.argv.includes("--allow-live")) {
    throw new Error(
      "That is the live database (DATABASE_URL). Restore into a separate staging database. " +
        "Only when rebuilding a lost server, with the app and the worker stopped, add --allow-live to replace what is in it.",
    );
  }
  const setup = backupStore();
  if (!setup.ready) throw new Error(setup.reason);
  const store = setup.store;

  const key = argument("key") ?? latestBackup((await store.list("daily/")).map((o) => o.key));
  if (!key) throw new Error(`No backups were found in ${store.where}.`);
  console.log(`Restoring ${key} from ${store.where}`);

  const folder = await mkdtemp(path.join(tmpdir(), "tde-restore-"));
  const file = path.join(folder, "backup.dump");
  try {
    const hash = createHash("sha256");
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(await store.get(key), meter, createWriteStream(file));
    const sha256 = hash.digest("hex");
    console.log(`Downloaded ${size} bytes, sha256 ${sha256}`);

    let manifest: BackupManifest | null = null;
    try {
      manifest = JSON.parse(await text(await store.get(key.replace(/\.dump$/, ".json")))) as BackupManifest;
    } catch {
      console.log("No manifest was found beside this backup, so the restore cannot be compared with it.");
    }
    if (manifest && manifest.sha256 !== sha256) throw new Error("The backup file does not match the checksum saved with it. It may be damaged; try another backup.");

    // --clean --if-exists empties what is there first; a brand-new database works too.
    await run("pg_restore", ["--clean", "--if-exists", "--no-owner", "--no-acl", "--exit-on-error", "--dbname", to, file]);
    console.log("Restore finished. Checking the result.");

    const client = new Client({ connectionString: to });
    await client.connect();
    try {
      const found = await databaseFingerprint((sql) => client.query(sql));
      for (const [table, n] of Object.entries(found.counts)) console.log(`  ${table.padEnd(10)} ${n}`);
      console.log(`  migrations ${found.migrations}`);
      if (manifest) {
        const problems = manifestMismatches(manifest, found);
        if (problems.length > 0) throw new Error(`The restored database does not match the backup:\n  ${problems.join("\n  ")}`);
        console.log(`RESTORE OK: matches the backup taken ${manifest.createdAt}.`);
      } else {
        console.log("RESTORE DONE: not compared, because the backup has no manifest.");
      }
    } finally {
      await client.end();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
