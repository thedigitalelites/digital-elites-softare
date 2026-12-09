/** CSV reading and writing for imports and exports. Pure functions, no I/O. */

export type CsvCell = string | number | boolean | null | undefined;

/**
 * Parses CSV text into rows of cells. Handles quoted cells, doubled quotes,
 * line breaks inside quotes, Windows line endings and a leading byte-order
 * mark. Semicolons are used as the separator when the header line has them
 * and no commas, which is how spreadsheets export in some regions.
 * Blank rows are dropped.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const separator = !firstLine.includes(",") && firstLine.includes(";") ? ";" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === separator) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function writeCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  // A spreadsheet treats text starting with these characters as a formula.
  // The apostrophe makes it plain text, so exported data cannot run anything.
  // A phone number such as "+92 300 1234567" is left alone: it holds nothing a formula could use.
  const risky = /^[=+\-@\t\r]/.test(value) && !/^\+[\d\s().-]+$/.test(value);
  const safe = risky ? `'${value}` : value;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Rows to CSV text with Windows line endings, which every spreadsheet reads. */
export function toCsv(rows: CsvCell[][]): string {
  return rows.map((row) => row.map(writeCell).join(",")).join("\r\n") + "\r\n";
}

const normalise = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Turns parsed rows into records using the header row. `columns` maps each
 * field to the header names accepted for it, so "E-mail", "Email address" and
 * "email" all land in the same field. Fields with no matching column come
 * back as empty strings; `found` says which fields the file had.
 */
export function readTable<K extends string>(
  rows: string[][],
  columns: Record<K, string[]>,
): { records: Record<K, string>[]; found: Set<K> } {
  const fields = Object.keys(columns) as K[];
  const header = (rows[0] ?? []).map(normalise);
  const index = new Map<K, number>();
  for (const field of fields) {
    const accepted = [field, ...columns[field]].map(normalise);
    const at = header.findIndex((h) => accepted.includes(h));
    if (at >= 0) index.set(field, at);
  }
  const records = rows.slice(1).map((row) => {
    const record = {} as Record<K, string>;
    for (const field of fields) {
      const at = index.get(field);
      record[field] = at === undefined ? "" : (row[at] ?? "").trim();
    }
    return record;
  });
  return { records, found: new Set(index.keys()) };
}
