import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEmailEvent, verifySvixSignature } from "./webhook";

const keyBytes = Buffer.from("a-webhook-signing-key-for-tests!");
const secret = `whsec_${keyBytes.toString("base64")}`;
const now = new Date("2026-12-08T10:00:00Z");
const timestamp = String(Math.floor(now.getTime() / 1000));
const body = JSON.stringify({ type: "email.bounced", data: { email_id: "em_1", to: ["a@example.com"] } });
const signFor = (id: string, ts: string, payload: string, key = keyBytes) => `v1,${createHmac("sha256", key).update(`${id}.${ts}.${payload}`).digest("base64")}`;

describe("webhook signatures", () => {
  it("accepts a correctly signed delivery", () => {
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature: signFor("msg_1", timestamp, body), body, now })).toBe(true);
  });

  it("accepts the right signature among several", () => {
    const signature = `v1,${Buffer.from("wrong").toString("base64")} v2,ignored ${signFor("msg_1", timestamp, body)}`;
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature, body, now })).toBe(true);
  });

  it("refuses a body, id or timestamp that was changed after signing", () => {
    const signature = signFor("msg_1", timestamp, body);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature, body: body.replace("a@example.com", "b@example.com"), now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_2", timestamp, signature, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: String(Number(timestamp) + 1), signature, body, now })).toBe(false);
  });

  it("refuses a signature made with another secret", () => {
    const signature = signFor("msg_1", timestamp, body, Buffer.from("some-other-key-entirely-123456789"));
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature, body, now })).toBe(false);
  });

  it("refuses deliveries older or newer than five minutes, so a captured one cannot be replayed", () => {
    const old = String(Number(timestamp) - 301);
    const future = String(Number(timestamp) + 301);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: old, signature: signFor("msg_1", old, body), body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: future, signature: signFor("msg_1", future, body), body, now })).toBe(false);
    const recent = String(Number(timestamp) - 299);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: recent, signature: signFor("msg_1", recent, body), body, now })).toBe(true);
  });

  it("refuses when any part is missing or malformed", () => {
    const signature = signFor("msg_1", timestamp, body);
    expect(verifySvixSignature({ secret: "", id: "msg_1", timestamp, signature, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: null, timestamp, signature, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: null, signature, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature: null, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp: "soon", signature, body, now })).toBe(false);
    expect(verifySvixSignature({ secret, id: "msg_1", timestamp, signature: "v1,", body, now })).toBe(false);
    expect(verifySvixSignature({ secret: "whsec_", id: "msg_1", timestamp, signature, body, now })).toBe(false);
  });
});

describe("provider events", () => {
  it("reads a permanent bounce", () => {
    expect(parseEmailEvent({ type: "email.bounced", data: { email_id: "em_1", to: [" A@Example.com "], bounce: { type: "Permanent", subType: "General", message: "No such mailbox" } } })).toEqual({
      kind: "bounced",
      providerId: "em_1",
      recipients: ["a@example.com"],
      permanent: true,
      detail: "Permanent: General: No such mailbox",
    });
  });

  it("does not treat a temporary bounce as permanent", () => {
    for (const type of ["Transient", "temporary", "soft"]) {
      expect(parseEmailEvent({ type: "email.bounced", data: { email_id: "em_1", to: "a@example.com", bounce: { type } } })?.permanent).toBe(false);
    }
  });

  it("treats a bounce of unknown kind as permanent", () => {
    expect(parseEmailEvent({ type: "email.bounced", data: { email_id: "em_1", to: ["a@example.com"] } })?.permanent).toBe(true);
  });

  it("reads complaints and deliveries", () => {
    expect(parseEmailEvent({ type: "email.complained", data: { email_id: "em_2", to: ["a@example.com"] } })).toMatchObject({ kind: "complained", permanent: true });
    expect(parseEmailEvent({ type: "email.delivered", data: { email_id: "em_3", to: ["a@example.com"] } })).toMatchObject({ kind: "delivered", permanent: false });
    expect(parseEmailEvent({ type: "email.failed", data: { email_id: "em_4", to: ["a@example.com"] } })).toMatchObject({ kind: "failed", permanent: false });
  });

  it("ignores events it does not use and payloads that are not events", () => {
    expect(parseEmailEvent({ type: "email.opened", data: { email_id: "em_1" } })).toBeNull();
    expect(parseEmailEvent({ type: "email.bounced", data: {} })).toBeNull();
    expect(parseEmailEvent({ type: "email.bounced" })).toBeNull();
    expect(parseEmailEvent(null)).toBeNull();
    expect(parseEmailEvent("email.bounced")).toBeNull();
    expect(parseEmailEvent({ type: 7, data: { email_id: "em_1" } })).toBeNull();
  });

  it("drops recipients that are not text", () => {
    expect(parseEmailEvent({ type: "email.delivered", data: { email_id: "em_1", to: ["a@example.com", 5, null] } })?.recipients).toEqual(["a@example.com"]);
  });
});
