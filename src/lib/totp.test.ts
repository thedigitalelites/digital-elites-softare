import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  groupSecret,
  hashRecoveryCode,
  hotp,
  looksLikeRecoveryCode,
  normalizeRecoveryCode,
  otpauthUri,
  stepAt,
  totpAt,
  verifyTotp,
} from "./totp";

const RFC_SECRET = Buffer.from("12345678901234567890");
const RFC_SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("base32", () => {
  it("encodes and decodes the RFC test secret", () => {
    expect(base32Encode(RFC_SECRET)).toBe(RFC_SECRET_B32);
    expect(base32Decode(RFC_SECRET_B32)?.toString()).toBe("12345678901234567890");
  });

  it("ignores spaces, dashes, padding and case when decoding", () => {
    expect(base32Decode("gezd gnbv-gy3t qojq gezd gnbv gy3t qojq==")?.toString()).toBe("12345678901234567890");
  });

  it("returns null for characters that are not base32", () => {
    expect(base32Decode("GEZD1NBV")).toBeNull();
    expect(base32Decode("GEZD!")).toBeNull();
  });

  it("round-trips lengths that do not fill a 5-bit group", () => {
    for (const length of [1, 2, 3, 4, 5, 7, 19, 20, 21]) {
      const bytes = Buffer.from(Array.from({ length }, (_, i) => (i * 37 + 11) % 256));
      expect(base32Decode(base32Encode(bytes))?.equals(bytes)).toBe(true);
    }
  });
});

describe("one-time codes", () => {
  it("matches the RFC 4226 counter vectors", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expect(expected.map((_, counter) => hotp(RFC_SECRET, counter))).toEqual(expected);
  });

  it("matches the RFC 6238 time vectors", () => {
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [seconds, code] of vectors) expect(hotp(RFC_SECRET, stepAt(seconds), 8)).toBe(code);
  });

  it("gives the six-digit code an authenticator app would show", () => {
    expect(totpAt(RFC_SECRET_B32, new Date(59_000))).toBe("287082");
    expect(totpAt("not base32!", new Date(59_000))).toBeNull();
  });

  it("accepts the current code and the ones either side of it, and nothing further away", () => {
    const at = new Date(1_700_000_010_000);
    const step = stepAt(at.getTime() / 1000);
    const codeAt = (s: number) => hotp(RFC_SECRET, s);
    expect(verifyTotp(RFC_SECRET_B32, codeAt(step), at)).toBe(step);
    expect(verifyTotp(RFC_SECRET_B32, codeAt(step - 1), at)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET_B32, codeAt(step + 1), at)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET_B32, codeAt(step - 2), at)).toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, codeAt(step + 2), at)).toBeNull();
  });

  it("refuses a code that was already used, and any older one", () => {
    const at = new Date(1_700_000_010_000);
    const step = stepAt(at.getTime() / 1000);
    expect(verifyTotp(RFC_SECRET_B32, hotp(RFC_SECRET, step), at, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, hotp(RFC_SECRET, step - 1), at, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, hotp(RFC_SECRET, step + 1), at, step)).toBe(step + 1);
  });

  it("accepts a code typed with a space and refuses anything that is not six digits", () => {
    const at = new Date(1_700_000_010_000);
    const code = hotp(RFC_SECRET, stepAt(at.getTime() / 1000));
    expect(verifyTotp(RFC_SECRET_B32, `${code.slice(0, 3)} ${code.slice(3)}`, at)).not.toBeNull();
    for (const bad of ["", "12345", "1234567", "abcdef", `${code}0`]) expect(verifyTotp(RFC_SECRET_B32, bad, at)).toBeNull();
    expect(verifyTotp("not base32!", code, at)).toBeNull();
  });

  it("makes a new 160-bit secret each time", () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(a).not.toBe(b);
    expect(base32Decode(a)?.length).toBe(20);
  });

  it("builds the address an authenticator app reads", () => {
    const uri = otpauthUri("The Digital Elites", "omer@example.com", RFC_SECRET_B32);
    expect(uri.startsWith("otpauth://totp/The%20Digital%20Elites:omer%40example.com?")).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get("secret")).toBe(RFC_SECRET_B32);
    expect(params.get("issuer")).toBe("The Digital Elites");
    expect(params.get("digits")).toBe("6");
    expect(params.get("period")).toBe("30");
  });

  it("groups the secret in fours for typing by hand", () => {
    expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
  });
});

describe("recovery codes", () => {
  it("makes ten different codes without look-alike characters", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  });

  it("matches a code however it is typed", () => {
    expect(normalizeRecoveryCode(" k7qf2-m9xtb ")).toBe("K7QF2M9XTB");
    expect(hashRecoveryCode("k7qf2 m9xtb")).toBe(hashRecoveryCode("K7QF2-M9XTB"));
    expect(hashRecoveryCode("K7QF2-M9XTB")).not.toBe(hashRecoveryCode("K7QF2-M9XTC"));
    expect(hashRecoveryCode("K7QF2-M9XTB")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("tells a recovery code from an authenticator code", () => {
    expect(looksLikeRecoveryCode("K7QF2-M9XTB")).toBe(true);
    expect(looksLikeRecoveryCode("k7qf2m9xtb")).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    expect(looksLikeRecoveryCode("123 456")).toBe(false);
    expect(looksLikeRecoveryCode("K7QF2")).toBe(false);
  });
});
