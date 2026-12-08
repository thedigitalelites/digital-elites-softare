/**
 * Which backups to keep. Pure, so the retention rule is unit-tested:
 * a backup every night kept for 30 days, and the Sunday backup also kept as a
 * weekly copy for 6 months.
 */
export const DAILY_KEEP_DAYS = 30;
export const WEEKLY_KEEP_DAYS = 183;

export type BackupKind = "daily" | "weekly";

export function backupKey(kind: BackupKind, date: string): string {
  return `${kind}/tde-${date}.dump`;
}

export function manifestKey(kind: BackupKind, date: string): string {
  return `${kind}/tde-${date}.json`;
}

/** The kind and date in a key made by `backupKey` or `manifestKey`, or null for anything else in the bucket. */
export function parseBackupKey(key: string): { kind: BackupKind; date: string } | null {
  const match = /^(daily|weekly)\/tde-(\d{4}-\d{2}-\d{2})\.(dump|json)$/.exec(key);
  return match ? { kind: match[1] as BackupKind, date: match[2] } : null;
}

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** True for a Sunday, the day whose backup is also kept as the weekly copy. */
export function isWeeklyDay(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

/**
 * The keys that have aged out as of `today`. Files that are not backups are
 * never listed, and neither is anything dated in the future.
 */
export function expiredBackups(keys: string[], today: string): string[] {
  return keys.filter((key) => {
    const parsed = parseBackupKey(key);
    if (!parsed) return false;
    const age = daysBetween(parsed.date, today);
    return age > (parsed.kind === "daily" ? DAILY_KEEP_DAYS : WEEKLY_KEEP_DAYS);
  });
}

/** The newest daily backup among the keys, or null. */
export function latestBackup(keys: string[]): string | null {
  const dumps = keys.filter((k) => k.endsWith(".dump") && parseBackupKey(k)?.kind === "daily").sort();
  return dumps.at(-1) ?? null;
}

/** The tables whose row counts are written next to each backup and checked after a restore. */
export const COUNTED_TABLES = ["users", "roles", "clients", "projects", "tasks", "deals", "invoices", "payments", "employees", "files"] as const;
export type BackupManifest = { createdAt: string; date: string; sizeBytes: number; sha256: string; migrations: number; counts: Record<string, number> };

/** The differences between what the manifest says and what was found after a restore. Empty means it matches. */
export function manifestMismatches(manifest: BackupManifest, found: { migrations: number; counts: Record<string, number> }): string[] {
  const problems: string[] = [];
  if (manifest.migrations !== found.migrations) problems.push(`migrations: backed up ${manifest.migrations}, restored ${found.migrations}`);
  for (const table of Object.keys(manifest.counts)) {
    if (manifest.counts[table] !== found.counts[table]) problems.push(`${table}: backed up ${manifest.counts[table]} rows, restored ${found.counts[table] ?? "none"}`);
  }
  return problems;
}
