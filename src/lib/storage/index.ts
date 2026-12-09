/**
 * Object storage behind one interface. Files and backups each get a store:
 * an S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3) in production,
 * or a folder on disk for development and for the automated walkthroughs.
 * Nothing in a store is public: files are reached only through signed links
 * that expire after a few minutes.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { signLocalLink } from "../file-links";
import { contentDisposition } from "../files";

export type StoredObject = { key: string; size: number; modified: Date };
export type LinkOptions = { expiresIn: number; fileName: string; contentType: string; inline: boolean };

export interface ObjectStore {
  readonly driver: "s3" | "local";
  /** A short description for status screens, without secrets. */
  readonly where: string;
  put(key: string, body: Readable, options: { contentType: string }): Promise<void>;
  get(key: string): Promise<Readable>;
  list(prefix: string): Promise<StoredObject[]>;
  remove(key: string): Promise<void>;
  /** A link that fetches the object without further sign-in, for a few minutes. */
  signedUrl(key: string, options: LinkOptions): Promise<string>;
}

function safeKey(key: string): string {
  if (!key || key.includes("..") || key.startsWith("/") || key.includes("\0")) throw new Error("That is not a valid storage key.");
  return key;
}

/** A folder on disk. Links go through the app at `linkPath`, signed with the app secret. */
export function localStore(dir: string, linkPath: string | null): ObjectStore {
  const root = path.resolve(dir);
  const file = (key: string) => path.join(root, safeKey(key));
  return {
    driver: "local",
    where: `the folder ${root}`,
    async put(key, body) {
      const target = file(key);
      await mkdir(path.dirname(target), { recursive: true });
      try {
        await pipeline(body, createWriteStream(target));
      } catch (err) {
        await rm(target, { force: true });
        throw err;
      }
    },
    async get(key) {
      await stat(file(key));
      return createReadStream(file(key));
    },
    async list(prefix) {
      const out: StoredObject[] = [];
      const walk = async (folder: string) => {
        for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
          const full = path.join(folder, entry.name);
          if (entry.isDirectory()) await walk(full);
          else {
            const key = path.relative(root, full).split(path.sep).join("/");
            if (key.startsWith(prefix)) {
              const info = await stat(full);
              out.push({ key, size: info.size, modified: info.mtime });
            }
          }
        }
      };
      await walk(root);
      return out.sort((a, b) => a.key.localeCompare(b.key));
    },
    async remove(key) {
      await rm(file(key), { force: true });
    },
    async signedUrl(key, options) {
      if (!linkPath) throw new Error("This store does not hand out links.");
      const expires = Math.floor(Date.now() / 1000) + options.expiresIn;
      return `${linkPath}?${signLocalLink({ key: safeKey(key), expires, name: options.fileName, type: options.contentType, inline: options.inline })}`;
    },
  };
}

export type S3Config = { endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean; prefix: string };

/** An S3-compatible bucket. `prefix` keeps one bucket usable for several things. */
export function s3Store(config: S3Config): ObjectStore {
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint || undefined,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const full = (key: string) => `${config.prefix}${safeKey(key)}`;
  return {
    driver: "s3",
    where: `the bucket ${config.bucket}${config.prefix ? ` under ${config.prefix}` : ""}`,
    async put(key, body, options) {
      // A managed upload: large files go up in parts, without knowing the size in advance.
      await new Upload({ client, params: { Bucket: config.bucket, Key: full(key), Body: body, ContentType: options.contentType } }).done();
    },
    async get(key) {
      const out = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: full(key) }));
      if (!out.Body) throw new Error("The object has no content.");
      return out.Body as Readable;
    },
    async list(prefix) {
      const out: StoredObject[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: config.bucket, Prefix: `${config.prefix}${prefix}`, ContinuationToken: token }));
        for (const item of page.Contents ?? []) {
          if (item.Key) out.push({ key: item.Key.slice(config.prefix.length), size: item.Size ?? 0, modified: item.LastModified ?? new Date(0) });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return out.sort((a, b) => a.key.localeCompare(b.key));
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: full(key) }));
    },
    async signedUrl(key, options) {
      const command = new GetObjectCommand({
        Bucket: config.bucket,
        Key: full(key),
        ResponseContentType: options.contentType,
        ResponseContentDisposition: contentDisposition(options.fileName, options.inline),
      });
      return getSignedUrl(client, command, { expiresIn: options.expiresIn });
    },
  };
}

const env = (name: string): string => (process.env[name] ?? "").trim();

function s3ConfigFrom(prefixes: string[], defaults: { prefix: string }): S3Config | { missing: string[] } {
  const pick = (suffix: string) => prefixes.map((p) => env(`${p}${suffix}`)).find((v) => v) ?? "";
  const bucket = pick("BUCKET");
  const accessKeyId = pick("ACCESS_KEY_ID");
  const secretAccessKey = pick("SECRET_ACCESS_KEY");
  const missing = [!bucket && `${prefixes[0]}BUCKET`, !accessKeyId && `${prefixes.at(-1)}ACCESS_KEY_ID`, !secretAccessKey && `${prefixes.at(-1)}SECRET_ACCESS_KEY`].filter(Boolean) as string[];
  if (missing.length > 0) return { missing };
  let prefix = pick("PREFIX") || defaults.prefix;
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  return { endpoint: pick("ENDPOINT"), region: pick("REGION") || "auto", bucket, accessKeyId, secretAccessKey, forcePathStyle: (pick("FORCE_PATH_STYLE") || "true") !== "false", prefix };
}

export type StoreSetup = { ready: true; store: ObjectStore } | { ready: false; reason: string };

/** Where attached files live. FILES_DRIVER is "s3" or "local"; without it, S3 is used when a bucket is configured. */
export function fileStore(): StoreSetup {
  const driver = env("FILES_DRIVER").toLowerCase() || (env("S3_BUCKET") ? "s3" : "");
  if (driver === "local") return { ready: true, store: localStore(env("FILES_DIR") || ".files", "/api/files/local") };
  if (driver === "s3") {
    const config = s3ConfigFrom(["S3_"], { prefix: "" });
    if ("missing" in config) return { ready: false, reason: `File storage is not fully configured: set ${config.missing.join(", ")}.` };
    return { ready: true, store: s3Store(config) };
  }
  return { ready: false, reason: "File storage is not configured. Set FILES_DRIVER and the S3_ settings on the server." };
}

/**
 * Where database backups go. BACKUP_DRIVER is "s3" or "local". The S3 settings
 * fall back to the file storage ones, so one account can serve both; without a
 * bucket of their own, backups go under "backups/" in the files bucket. A
 * separate bucket, in a different account from the server, is the safer set-up.
 */
export function backupStore(): StoreSetup {
  const driver = env("BACKUP_DRIVER").toLowerCase() || (env("BACKUP_S3_BUCKET") ? "s3" : "");
  if (driver === "local") return { ready: true, store: localStore(env("BACKUP_DIR") || ".backups", null) };
  if (driver === "s3") {
    const config = s3ConfigFrom(["BACKUP_S3_", "S3_"], { prefix: "" });
    if ("missing" in config) return { ready: false, reason: `Backup storage is not fully configured: set ${config.missing.join(", ")}.` };
    if (!env("BACKUP_S3_BUCKET") && !env("BACKUP_S3_PREFIX")) config.prefix = "backups/";
    return { ready: true, store: s3Store(config) };
  }
  return { ready: false, reason: "Backups are not configured. Set BACKUP_DRIVER and a bucket on the server." };
}
