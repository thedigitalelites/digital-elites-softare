import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt, deriveKey, encrypt, safeEqual, sign } from "./secret";

beforeEach(() => {
  vi.stubEnv("APP_SECRET", "unit-test-secret-0123456789abcdef0123456789");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("encryption at rest", () => {
  it("round-trips text, including non-ASCII and the empty string", () => {
    for (const plain of ["JBSWY3DPEHPK3PXP", "ünïcødé ✓", ""]) expect(decrypt(encrypt(plain, "totp"), "totp")).toBe(plain);
  });

  it("produces a different value each time, and never contains the plain text", () => {
    const a = encrypt("JBSWY3DPEHPK3PXP", "totp");
    const b = encrypt("JBSWY3DPEHPK3PXP", "totp");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(a.includes("JBSWY3DPEHPK3PXP")).toBe(false);
  });

  it("refuses a value sealed for another purpose", () => {
    expect(decrypt(encrypt("secret", "totp"), "files")).toBeNull();
  });

  it("refuses a value that was altered", () => {
    const [version, iv, tag, data] = encrypt("secret value", "totp").split(".");
    const flipped = data.slice(0, -1) + (data.endsWith("A") ? "B" : "A");
    expect(decrypt([version, iv, tag, flipped].join("."), "totp")).toBeNull();
    expect(decrypt([version, iv, tag].join("."), "totp")).toBeNull();
    expect(decrypt(["v2", iv, tag, data].join("."), "totp")).toBeNull();
    expect(decrypt("not sealed at all", "totp")).toBeNull();
  });

  it("refuses a value sealed with a different app secret", () => {
    const sealed = encrypt("secret", "totp");
    vi.stubEnv("APP_SECRET", "a-completely-different-secret-9876543210zyxw");
    expect(decrypt(sealed, "totp")).toBeNull();
  });
});

describe("keys and signatures", () => {
  it("derives a separate 32-byte key per purpose", () => {
    expect(deriveKey("totp")).toHaveLength(32);
    expect(deriveKey("totp").equals(deriveKey("totp"))).toBe(true);
    expect(deriveKey("totp").equals(deriveKey("files"))).toBe(false);
  });

  it("signs the same text the same way, and differently per purpose and text", () => {
    expect(sign("a\nb", "files")).toBe(sign("a\nb", "files"));
    expect(sign("a\nb", "files")).not.toBe(sign("a\nc", "files"));
    expect(sign("a\nb", "files")).not.toBe(sign("a\nb", "mfa"));
  });

  it("compares strings of equal and unequal length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });

  it("will not start in production without a real secret", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_SECRET", "too-short");
    expect(() => sign("x", "files")).toThrow(/APP_SECRET/);
    vi.stubEnv("APP_SECRET", "");
    expect(() => encrypt("x", "totp")).toThrow(/APP_SECRET/);
  });
});
