import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDomain, registerDomain, verifyDomain } from "./domain";
import { EmailSendError, emailSetup, fileProvider, resendProvider, type OutgoingEmail, checkResendKey } from "./provider";

const email: OutgoingEmail = {
  id: "0b6f2f0e-1111-4222-8333-444455556666",
  stream: "transactional",
  from: "The Digital Elites <notifications@mail.example.com>",
  to: "noor@example.com",
  replyTo: "hello@example.com",
  subject: "Omer invited you",
  html: "<p>Hello</p>",
  text: "Hello",
};

/** A stand-in for fetch that records the request and answers with what the test gives it. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetcher, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sending through Resend", () => {
  it("posts the email with the key, and an idempotency key made from our own id", async () => {
    const { fetcher, calls } = fakeFetch(200, { id: "re_123" });
    const result = await resendProvider("re_test_key", fetcher).send(email);
    expect(result).toEqual({ providerId: "re_123" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init.method).toBe("POST");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer re_test_key");
    expect(headers["Idempotency-Key"]).toBe(`tde/${email.id}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      from: email.from,
      to: ["noor@example.com"],
      subject: "Omer invited you",
      html: "<p>Hello</p>",
      text: "Hello",
      reply_to: "hello@example.com",
      tags: [{ name: "stream", value: "transactional" }],
    });
  });

  it("leaves the reply address out when there is none, and tags the marketing stream", async () => {
    const { fetcher, calls } = fakeFetch(200, { id: "re_124" });
    await resendProvider("k", fetcher).send({ ...email, replyTo: undefined, stream: "marketing" });
    const body = JSON.parse(String(calls[0].init.body));
    expect("reply_to" in body).toBe(false);
    expect(body.tags).toEqual([{ name: "stream", value: "marketing" }]);
  });

  it("treats a refused request as permanent, with the provider's reason", async () => {
    const { fetcher } = fakeFetch(422, { name: "validation_error", message: "The domain is not verified" });
    const error = await resendProvider("k", fetcher).send(email).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).permanent).toBe(true);
    expect((error as EmailSendError).message).toContain("422");
    expect((error as EmailSendError).message).toContain("The domain is not verified");
  });

  it("treats rate limits, conflicts and server errors as worth retrying", async () => {
    for (const status of [429, 409, 500, 503]) {
      const { fetcher } = fakeFetch(status, { message: "try later" });
      const error = (await resendProvider("k", fetcher).send(email).catch((e: unknown) => e)) as EmailSendError;
      expect(error).toBeInstanceOf(EmailSendError);
      expect(error.permanent, String(status)).toBe(false);
    }
  });

  it("treats a network failure as worth retrying", async () => {
    const fetcher = (async () => {
      throw new Error("getaddrinfo ENOTFOUND api.resend.com");
    }) as unknown as typeof fetch;
    const error = (await resendProvider("k", fetcher).send(email).catch((e: unknown) => e)) as EmailSendError;
    expect(error.permanent).toBe(false);
    expect(error.message).toContain("Could not reach the email provider");
  });

  it("does not count a reply without an id as sent", async () => {
    const { fetcher } = fakeFetch(200, "not json at all");
    await expect(resendProvider("k", fetcher).send(email)).rejects.toBeInstanceOf(EmailSendError);
  });
});

describe("the file driver", () => {
  it("writes each email to the folder instead of sending it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tde-mail-test-"));
    try {
      const result = await fileProvider(dir).send(email);
      expect(result.providerId).toBe(`file-${email.id}`);
      const names = await readdir(dir);
      expect(names).toHaveLength(1);
      expect(JSON.parse(await readFile(path.join(dir, names[0]), "utf8"))).toMatchObject({ to: "noor@example.com", subject: "Omer invited you", stream: "transactional" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("which provider is configured", () => {
  it("is not set up when nothing is configured", () => {
    vi.stubEnv("EMAIL_PROVIDER", "");
    vi.stubEnv("RESEND_API_KEY", "");
    expect(emailSetup().ready).toBe(false);
  });

  it("uses Resend when a key is present, with or without naming it", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_PROVIDER", "");
    const implied = emailSetup();
    expect(implied.ready && implied.provider.name).toBe("resend");
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    const named = emailSetup();
    expect(named.ready && named.provider.name).toBe("resend");
  });

  it("says what is missing when Resend is chosen without a key", () => {
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "");
    const setup = emailSetup();
    expect(setup.ready).toBe(false);
    expect(!setup.ready && setup.reason).toContain("RESEND_API_KEY");
  });

  it("uses the file driver when asked, even if a key is present", () => {
    vi.stubEnv("EMAIL_PROVIDER", "file");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const setup = emailSetup();
    expect(setup.ready && setup.provider.name).toBe("file");
  });

  it("refuses a provider it does not know", () => {
    vi.stubEnv("EMAIL_PROVIDER", "pigeon");
    expect(emailSetup().ready).toBe(false);
  });

  it("uses a key connected on the Integrations page when the server has none", () => {
    vi.stubEnv("EMAIL_PROVIDER", "");
    vi.stubEnv("RESEND_API_KEY", "");
    const setup = emailSetup("re_connected_key");
    expect(setup.ready && setup.provider.name).toBe("resend");
    expect(emailSetup(null).ready).toBe(false);
  });

  it("keeps writing to a folder in test mode, whatever key is connected", () => {
    vi.stubEnv("EMAIL_PROVIDER", "file");
    vi.stubEnv("RESEND_API_KEY", "");
    const setup = emailSetup("re_connected_key");
    expect(setup.ready && setup.provider.name).toBe("file");
  });
});

describe("checking a key before it is saved", () => {
  const answering = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("accepts a key the provider accepts", async () => {
    expect(await checkResendKey("re_good", answering(200, { data: [] }))).toEqual({ ok: true });
  });

  it("accepts a sending-only key, which the provider recognises but will not list domains for", async () => {
    expect(await checkResendKey("re_sending", answering(401, { name: "restricted_api_key", message: "This API key is restricted to only send emails" }))).toEqual({ ok: true });
  });

  it("refuses a key the provider refuses, without repeating the key", async () => {
    const result = await checkResendKey("re_bad_secret_value", answering(401, { name: "validation_error", message: "API key is invalid" }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).not.toContain("re_bad_secret_value");
    expect((await checkResendKey("re_x", answering(403, {}))).ok).toBe(false);
  });

  it("reports an outage as an outage, not as a bad key", async () => {
    const down = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as unknown as typeof fetch;
    const result = await checkResendKey("re_any", down);
    expect(!result.ok && result.error).toMatch(/Could not reach/);
    const broken = await checkResendKey("re_any", answering(500, { message: "Internal error" }));
    expect(!broken.ok && broken.error).toMatch(/answered 500/);
  });
});

describe("the provider's domain API", () => {
  it("registers a domain and returns its records", async () => {
    const { fetcher, calls } = fakeFetch(201, { id: "dom_1", name: "mail.example.com", records: [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=abc" }] });
    const domain = await registerDomain("re_key", "mail.example.com", fetcher);
    expect(domain.id).toBe("dom_1");
    expect(domain.records).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/domains");
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ name: "mail.example.com" });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer re_key");
  });

  it("reads a domain and asks for it to be verified again", async () => {
    const read = fakeFetch(200, { id: "dom_1", name: "mail.example.com", status: "pending" });
    expect((await getDomain("k", "dom_1", read.fetcher)).status).toBe("pending");
    expect(read.calls[0].url).toBe("https://api.resend.com/domains/dom_1");
    expect(read.calls[0].init.method).toBe("GET");
    const verify = fakeFetch(200, { id: "dom_1" });
    await verifyDomain("k", "dom/1", verify.fetcher);
    expect(verify.calls[0].url).toBe("https://api.resend.com/domains/dom%2F1/verify");
    expect(verify.calls[0].init.method).toBe("POST");
  });

  it("reports the provider's reason when it refuses", async () => {
    const { fetcher } = fakeFetch(403, { message: "This domain is already registered" });
    await expect(registerDomain("k", "mail.example.com", fetcher)).rejects.toThrow(/403.*already registered/);
  });
});
