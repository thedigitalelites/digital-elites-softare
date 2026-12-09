import { describe, expect, it } from "vitest";
import { allowedOrigins, hostMatches, sameOrigin } from "./allowed-origins";

const request = (origin: string | null, host: string, forwarded?: string) => {
  const headers = new Headers({ host });
  if (origin) headers.set("origin", origin);
  if (forwarded) headers.set("x-forwarded-host", forwarded);
  return headers;
};

describe("allowedOrigins", () => {
  it("is empty unless set", () => {
    expect(allowedOrigins(undefined)).toEqual([]);
    expect(allowedOrigins("  ")).toEqual([]);
  });
  it("reads a comma-separated list", () => {
    expect(allowedOrigins("localhost:3000, *.App.GitHub.dev ,")).toEqual(["localhost:3000", "*.app.github.dev"]);
  });
});

describe("hostMatches", () => {
  it("matches an exact host, port included", () => {
    expect(hostMatches("localhost:3000", "localhost:3000")).toBe(true);
    expect(hostMatches("localhost:3001", "localhost:3000")).toBe(false);
    expect(hostMatches("localhost", "localhost:3000")).toBe(false);
  });
  it("lets * stand for exactly one label", () => {
    expect(hostMatches("name-3000.app.github.dev", "*.app.github.dev")).toBe(true);
    expect(hostMatches("app.github.dev", "*.app.github.dev")).toBe(false);
    expect(hostMatches("a.b.app.github.dev", "*.app.github.dev")).toBe(false);
    expect(hostMatches("evilapp.github.dev", "*.app.github.dev")).toBe(false);
  });
  it("lets ** stand for one or more labels", () => {
    expect(hostMatches("a.b.example.com", "**.example.com")).toBe(true);
    expect(hostMatches("example.com", "**.example.com")).toBe(false);
    expect(hostMatches("notexample.com", "**.example.com")).toBe(false);
  });
});

describe("sameOrigin", () => {
  it("accepts the app's own origin, directly or behind a proxy", () => {
    expect(sameOrigin(request("https://suite.example.com", "suite.example.com"), [])).toBe(true);
    expect(sameOrigin(request("https://suite.example.com", "app:3000", "suite.example.com"), [])).toBe(true);
  });
  it("refuses another site", () => {
    expect(sameOrigin(request("https://elsewhere.example", "suite.example.com"), [])).toBe(false);
    expect(sameOrigin(request("null", "suite.example.com"), [])).toBe(false);
  });
  it("accepts a request without an Origin header", () => {
    expect(sameOrigin(request(null, "suite.example.com"), [])).toBe(true);
  });
  it("accepts a proxy's rewritten origin only when it is listed", () => {
    const viaCodespaces = request("http://localhost:3000", "localhost:3000", "name-3000.app.github.dev");
    expect(sameOrigin(viaCodespaces, [])).toBe(false);
    expect(sameOrigin(viaCodespaces, ["localhost:3000", "*.app.github.dev"])).toBe(true);
    expect(sameOrigin(request("https://elsewhere.example", "localhost:3000", "name-3000.app.github.dev"), ["localhost:3000", "*.app.github.dev"])).toBe(false);
  });
});
