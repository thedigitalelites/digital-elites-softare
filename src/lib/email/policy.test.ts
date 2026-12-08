import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, formatSender, retryDelayMinutes } from "./policy";

describe("email retries", () => {
  it("waits longer after each failure and gives up after the sixth attempt", () => {
    expect([1, 2, 3, 4, 5].map(retryDelayMinutes)).toEqual([1, 5, 30, 120, 360]);
    expect(retryDelayMinutes(MAX_ATTEMPTS)).toBeNull();
    expect(retryDelayMinutes(MAX_ATTEMPTS + 3)).toBeNull();
  });
});

describe("the sender header", () => {
  it("puts the name before the address", () => {
    expect(formatSender("The Digital Elites", "notifications@mail.example.com")).toBe("The Digital Elites <notifications@mail.example.com>");
  });

  it("uses the bare address when there is no name", () => {
    expect(formatSender("  ", "a@example.com")).toBe("a@example.com");
  });

  it("removes characters that could add another header or address", () => {
    expect(formatSender('Evil" <x@evil.test>\r\nBcc: y@evil.test', "a@example.com")).toBe("Evil x@evil.testBcc: y@evil.test <a@example.com>");
  });
});
