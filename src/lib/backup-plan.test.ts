import { describe, expect, it } from "vitest";
import { backupKey, expiredBackups, isWeeklyDay, latestBackup, manifestKey, manifestMismatches, parseBackupKey, type BackupManifest } from "./backup-plan";

describe("backup file names", () => {
  it("names the backup and its manifest by kind and date", () => {
    expect(backupKey("daily", "2026-12-08")).toBe("daily/tde-2026-12-08.dump");
    expect(manifestKey("weekly", "2026-12-06")).toBe("weekly/tde-2026-12-06.json");
  });

  it("reads its own names back and ignores everything else", () => {
    expect(parseBackupKey("daily/tde-2026-12-08.dump")).toEqual({ kind: "daily", date: "2026-12-08" });
    expect(parseBackupKey("weekly/tde-2026-12-06.json")).toEqual({ kind: "weekly", date: "2026-12-06" });
    for (const other of ["daily/notes.txt", "monthly/tde-2026-12-08.dump", "daily/tde-2026-12-08.dump.tmp", "x/daily/tde-2026-12-08.dump", "daily/tde-20261208.dump", ""]) {
      expect(parseBackupKey(other)).toBeNull();
    }
  });

  it("keeps the Sunday backup as the weekly copy", () => {
    expect(isWeeklyDay("2024-01-07")).toBe(true);
    expect(isWeeklyDay("2024-01-08")).toBe(false);
    expect(isWeeklyDay("2026-12-06")).toBe(true);
    expect(isWeeklyDay("2026-12-08")).toBe(false);
  });
});

describe("retention", () => {
  const today = "2026-12-08";

  it("keeps daily backups for 30 days", () => {
    const keys = ["daily/tde-2026-12-08.dump", "daily/tde-2026-11-08.dump", "daily/tde-2026-11-08.json", "daily/tde-2026-11-07.dump", "daily/tde-2026-11-07.json", "daily/tde-2025-12-08.dump"];
    // 8 November is exactly 30 days old and is kept; 7 November is 31 days old.
    expect(expiredBackups(keys, today)).toEqual(["daily/tde-2026-11-07.dump", "daily/tde-2026-11-07.json", "daily/tde-2025-12-08.dump"]);
  });

  it("keeps weekly backups for six months", () => {
    // 183 days before 8 December 2026 is 8 June 2026.
    const keys = ["weekly/tde-2026-12-06.dump", "weekly/tde-2026-06-08.dump", "weekly/tde-2026-06-07.dump", "weekly/tde-2026-06-07.json"];
    expect(expiredBackups(keys, today)).toEqual(["weekly/tde-2026-06-07.dump", "weekly/tde-2026-06-07.json"]);
  });

  it("never removes files that are not backups, or backups dated in the future", () => {
    expect(expiredBackups(["readme.txt", "daily/other-2020-01-01.dump", "files/task/1/2/a.pdf", "daily/tde-2027-01-01.dump"], today)).toEqual([]);
  });

  it("finds the newest daily backup", () => {
    expect(latestBackup(["daily/tde-2026-12-06.dump", "daily/tde-2026-12-08.json", "daily/tde-2026-12-08.dump", "daily/tde-2026-12-07.dump", "weekly/tde-2026-12-13.dump", "readme.txt"])).toBe("daily/tde-2026-12-08.dump");
    expect(latestBackup(["weekly/tde-2026-12-06.dump", "readme.txt"])).toBeNull();
    expect(latestBackup([])).toBeNull();
  });
});

describe("checking a restore against the manifest", () => {
  const manifest: BackupManifest = { createdAt: "2026-12-08T02:00:00.000Z", date: "2026-12-08", sizeBytes: 1000, sha256: "abc", migrations: 5, counts: { users: 5, tasks: 40, invoices: 7 } };

  it("passes when the migrations and every row count match", () => {
    expect(manifestMismatches(manifest, { migrations: 5, counts: { users: 5, tasks: 40, invoices: 7, extra: 1 } })).toEqual([]);
  });

  it("names each table that differs or is missing", () => {
    expect(manifestMismatches(manifest, { migrations: 4, counts: { users: 5, tasks: 39 } })).toEqual([
      "migrations: backed up 5, restored 4",
      "tasks: backed up 40 rows, restored 39",
      "invoices: backed up 7 rows, restored none",
    ]);
  });
});
