/**
 * Email delivery behind one small interface, so the provider can be swapped.
 * Two drivers ship: Resend for real sending, and "file", which writes each
 * email to a folder for development and for the automated walkthroughs.
 *
 * Streams: "transactional" is invites, notifications and documents;
 * "marketing" is campaigns and sequences. They use different sender addresses
 * so a problem with one cannot hurt the reputation of the other.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export type EmailStream = "transactional" | "marketing";

export type OutgoingEmail = {
  /** Our own id for the message. Used to make a retry safe: the provider sends one email per id. */
  id: string;
  stream: EmailStream;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

export type SendResult = { providerId: string };

export interface EmailProvider {
  readonly name: string;
  send(email: OutgoingEmail): Promise<SendResult>;
}

/** An error the provider reported. `permanent` means retrying the same email cannot succeed. */
export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
  }
}

const RESEND_API = process.env.RESEND_API_URL ?? "https://api.resend.com";

export function resendProvider(apiKey: string, fetcher: typeof fetch = fetch): EmailProvider {
  return {
    name: "resend",
    async send(email) {
      let response: Response;
      try {
        response = await fetcher(`${RESEND_API}/emails`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `tde/${email.id}` },
          body: JSON.stringify({
            from: email.from,
            to: [email.to],
            subject: email.subject,
            html: email.html,
            text: email.text,
            ...(email.replyTo ? { reply_to: email.replyTo } : {}),
            ...(email.headers ? { headers: email.headers } : {}),
            tags: [{ name: "stream", value: email.stream }],
          }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        throw new EmailSendError(`Could not reach the email provider: ${err instanceof Error ? err.message : String(err)}`, false);
      }
      const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!response.ok || !body.id) {
        // 4xx other than rate limiting means the request itself is wrong: a bad address, an unverified domain.
        const permanent = response.status >= 400 && response.status < 500 && response.status !== 429 && response.status !== 409;
        throw new EmailSendError(`The email provider refused the message (${response.status}): ${body.message ?? body.name ?? "no reason given"}`, permanent);
      }
      return { providerId: body.id };
    },
  };
}

/** Writes each email as a JSON file into a folder instead of sending it. */
export function fileProvider(dir: string): EmailProvider {
  return {
    name: "file",
    async send(email) {
      await mkdir(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = path.join(dir, `${stamp}-${email.id}.json`);
      await writeFile(file, JSON.stringify(email, null, 2));
      return { providerId: `file-${email.id}` };
    },
  };
}

export type EmailSetup =
  | { ready: true; provider: EmailProvider }
  | { ready: false; reason: string };

/**
 * The configured provider. EMAIL_PROVIDER chooses it: "resend" needs
 * RESEND_API_KEY, and "file" writes to MAIL_DIR (default ./.mail). Left
 * unset, Resend is used when a key is present; otherwise email is not set up.
 */
export function emailSetup(): EmailSetup {
  const choice = (process.env.EMAIL_PROVIDER ?? "").toLowerCase() || (process.env.RESEND_API_KEY ? "resend" : "");
  if (choice === "resend") {
    const key = process.env.RESEND_API_KEY;
    if (!key) return { ready: false, reason: "EMAIL_PROVIDER is resend but RESEND_API_KEY is not set." };
    return { ready: true, provider: resendProvider(key) };
  }
  if (choice === "file") return { ready: true, provider: fileProvider(process.env.MAIL_DIR ?? ".mail") };
  if (choice) return { ready: false, reason: `EMAIL_PROVIDER is "${choice}", which is not a provider this build knows.` };
  return { ready: false, reason: "No email provider is configured. Set RESEND_API_KEY (and EMAIL_PROVIDER=resend) on the server." };
}

/** Where links in emails point. APP_URL on the server; the worker has no request to read it from. */
export function configuredAppUrl(): string | null {
  const url = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/.test(url) ? url : null;
}
