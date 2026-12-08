import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { checkWebhookUrl, isPrivateAddress } from "./address";
import { MAX_DELIVERY_ATTEMPTS, RETRY_MINUTES, isRetryable, newSigningSecret, nextAttempt, signIncoming, signPayload, verifyIncoming, verifyPayload } from "./signature";
import { SOURCE_TOKEN_SHAPE, hashSourceToken, newSourceToken, openSourceToken, parseIncoming, trimForLog } from "./sources";

beforeAll(() => {
  process.env.APP_SECRET = "unit-test-secret-0123456789abcdef0123456789";
});

describe("signing outgoing webhooks", () => {
  const secret = "whsec_test";
  const body = '{"type":"task.updated","id":"1"}';
  const t = 1_765_000_000;

  it("signs the timestamp and the body together, as documented", () => {
    const header = signPayload(secret, body, t);
    const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    expect(header).toBe(`t=${t},v1=${expected}`);
  });

  it("verifies its own signature", () => {
    expect(verifyPayload(secret, body, signPayload(secret, body, t), t + 10)).toEqual({ ok: true });
  });

  it("refuses a changed body, a wrong secret and a missing or broken header", () => {
    const header = signPayload(secret, body, t);
    expect(verifyPayload(secret, `${body} `, header, t)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyPayload("whsec_other", body, header, t)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyPayload(secret, body, null, t)).toEqual({ ok: false, reason: "missing" });
    expect(verifyPayload(secret, body, "v1=abc", t)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyPayload(secret, body, `t=${t},v1=nothex`, t)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("refuses a replay: an old timestamp fails even with a valid signature", () => {
    const header = signPayload(secret, body, t);
    expect(verifyPayload(secret, body, header, t + 301)).toEqual({ ok: false, reason: "stale" });
    expect(verifyPayload(secret, body, header, t + 299)).toEqual({ ok: true });
  });

  it("cannot be re-dated: changing the timestamp breaks the signature", () => {
    const header = signPayload(secret, body, t).replace(`t=${t}`, `t=${t + 1000}`);
    expect(verifyPayload(secret, body, header, t + 1000)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("makes long random secrets", () => {
    const a = newSigningSecret();
    expect(a).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(newSigningSecret()).not.toBe(a);
  });
});

describe("retrying deliveries", () => {
  it("backs off, then gives up after six tries", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(nextAttempt(1, now)?.toISOString()).toBe("2026-12-09T10:01:00.000Z");
    expect(nextAttempt(2, now)?.toISOString()).toBe("2026-12-09T10:05:00.000Z");
    expect(nextAttempt(5, now)?.toISOString()).toBe("2026-12-09T16:00:00.000Z");
    expect(nextAttempt(6, now)).toBeNull();
    expect(MAX_DELIVERY_ATTEMPTS).toBe(RETRY_MINUTES.length + 1);
  });

  it("retries when the other side may recover, and not when the request is wrong", () => {
    for (const status of [null, 500, 502, 503, 408, 425, 429]) expect(isRetryable(status), String(status)).toBe(true);
    for (const status of [400, 401, 403, 404, 410, 422]) expect(isRetryable(status), String(status)).toBe(false);
  });
});

describe("signing incoming webhooks", () => {
  it("accepts the plain hex signature and the sha256= form", () => {
    const signature = signIncoming("secret", '{"a":1}');
    expect(verifyIncoming("secret", '{"a":1}', signature)).toBe(true);
    expect(verifyIncoming("secret", '{"a":1}', `sha256=${signature}`)).toBe(true);
  });

  it("refuses a wrong, missing or malformed signature", () => {
    const signature = signIncoming("secret", '{"a":1}');
    expect(verifyIncoming("secret", '{"a":2}', signature)).toBe(false);
    expect(verifyIncoming("other", '{"a":1}', signature)).toBe(false);
    expect(verifyIncoming("secret", '{"a":1}', null)).toBe(false);
    expect(verifyIncoming("secret", '{"a":1}', "zz")).toBe(false);
  });
});

describe("which addresses a webhook may be sent to", () => {
  it("refuses private, loopback, link-local and reserved addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "not-an-address"]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const address of ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it("needs https and a public host", () => {
    expect(checkWebhookUrl("https://hooks.example.com/abc", false).ok).toBe(true);
    for (const bad of ["http://hooks.example.com/abc", "ftp://example.com", "hooks.example.com", "https://localhost/x", "https://app.localhost/x", "https://db.internal/x", "https://printer.local/x", "https://127.0.0.1/x", "https://2130706433/x", "https://[::1]/x", "https://169.254.169.254/latest/meta-data", "https://user:pass@example.com/x", ""]) {
      expect(checkWebhookUrl(bad, false).ok, bad).toBe(false);
    }
  });

  it("allows this machine only when told to, for development and tests", () => {
    expect(checkWebhookUrl("http://127.0.0.1:4010/hook", true).ok).toBe(true);
    expect(checkWebhookUrl("http://127.0.0.1:4010/hook", false).ok).toBe(false);
    expect(checkWebhookUrl("https://user:pass@127.0.0.1/x", true).ok).toBe(false);
  });
});

describe("incoming webhook addresses and bodies", () => {
  it("makes a token that can be found by hash and read back by the server only", () => {
    const made = newSourceToken();
    expect(made.token).toMatch(SOURCE_TOKEN_SHAPE);
    expect(made.hash).toBe(hashSourceToken(made.token));
    expect(made.sealed).not.toContain(made.token);
    expect(openSourceToken(made.sealed)).toBe(made.token);
    expect(newSourceToken().token).not.toBe(made.token);
  });

  it("reads JSON objects and form posts", () => {
    expect(parseIncoming('{"name":"Ada","n":2}', "application/json")).toEqual({ name: "Ada", n: 2 });
    expect(parseIncoming("name=Ada+Hart&email=ada%40example.com", "application/x-www-form-urlencoded; charset=utf-8")).toEqual({ name: "Ada Hart", email: "ada@example.com" });
    expect(parseIncoming('{"name":"Ada"}', null)).toEqual({ name: "Ada" });
  });

  it("refuses anything steps could not read", () => {
    for (const raw of ["", "hello", "[1,2]", '"text"', "null", "42", "{broken"]) expect(parseIncoming(raw, "application/json"), raw).toBeNull();
    expect(parseIncoming("", "application/x-www-form-urlencoded")).toBeNull();
  });

  it("shortens what is kept in the log", () => {
    const logged = trimForLog({ message: "x".repeat(600), nested: { a: 1 }, n: 3, ok: true, none: null });
    expect((logged.message as string).length).toBe(501);
    expect(logged.nested).toBe('{"a":1}');
    expect(logged).toMatchObject({ n: 3, ok: true, none: null });
    expect(Object.keys(trimForLog(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i])))).length).toBe(40);
  });
});
