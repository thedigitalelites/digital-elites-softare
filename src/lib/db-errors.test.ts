import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./db-errors";

describe("isUniqueViolation", () => {
  it("recognises the driver's error", () => {
    expect(isUniqueViolation(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(true);
  });

  it("recognises it when the query layer has wrapped it", () => {
    const driver = Object.assign(new Error("duplicate key"), { code: "23505" });
    expect(isUniqueViolation(new Error("Failed query: insert into projects", { cause: driver }))).toBe(true);
    expect(isUniqueViolation(new Error("outer", { cause: new Error("middle", { cause: driver }) }))).toBe(true);
  });

  it("ignores other errors and non-errors", () => {
    expect(isUniqueViolation(Object.assign(new Error("not null"), { code: "23502" }))).toBe(false);
    expect(isUniqueViolation(new Error("Failed query", { cause: new Error("connection reset") }))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });

  it("does not loop forever on a circular cause", () => {
    const a: Error & { cause?: unknown } = new Error("a");
    a.cause = a;
    expect(isUniqueViolation(a)).toBe(false);
  });
});
