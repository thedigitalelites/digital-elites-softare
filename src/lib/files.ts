/**
 * Rules for attached files: names, types and versions. Pure, unit-tested and
 * safe to use in the browser. Signed links are in ./file-links.
 */

export const FILE_ENTITIES = ["task", "project", "client", "deal", "employee", "invoice"] as const;
export type FileEntity = (typeof FILE_ENTITIES)[number];
export const isFileEntity = (value: string): value is FileEntity => (FILE_ENTITIES as readonly string[]).includes(value);

export const DEFAULT_MAX_UPLOAD_MB = 100;
export const LINK_SECONDS = 300;

/**
 * A file name that is safe to store and show: no folders, no control
 * characters, no leading dots, at most 180 characters with the extension kept.
 */
export function cleanFileName(raw: string): string {
  let name = raw.normalize("NFC").replace(/\\/g, "/").split("/").pop() ?? "";
  name = name.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "").replace(/[. ]+$/, "");
  if (!name) return "file";
  if (name.length <= 180) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : "";
  return name.slice(0, 180 - ext.length).trimEnd() + ext;
}

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  fig: "application/octet-stream",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/postscript",
};

/** The type is taken from the file's extension, never from what the browser claims, so a script cannot pose as an image. */
export function contentTypeFor(name: string): string {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return TYPES[ext] ?? "application/octet-stream";
}

/** Types shown in the browser. Everything else, including SVG and HTML, is only ever downloaded. */
export function previewKind(contentType: string): "image" | "pdf" | null {
  if (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(contentType)) return "image";
  return contentType === "application/pdf" ? "pdf" : null;
}

/** Where the bytes live in the bucket. The file's id makes every version's key unique. */
export function storageKeyFor(entityType: FileEntity, entityId: string, fileId: string, name: string): string {
  const ascii = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "file";
  return `${entityType}/${entityId}/${fileId}/${ascii}`;
}

/** Uploading a name that already exists on the record adds the next version. */
export function nextVersion(existing: number[]): number {
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** A Google Drive or Google Docs address, or empty. Anything else is refused. */
export function isDriveUrl(value: string): boolean {
  return value === "" || /^https:\/\/(drive|docs)\.google\.com\/[^\s"'<>]{1,400}$/.test(value);
}

/** Content-Disposition with a name that survives non-ASCII characters. */
export function contentDisposition(name: string, inline: boolean): string {
  const fallback = name.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "");
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
