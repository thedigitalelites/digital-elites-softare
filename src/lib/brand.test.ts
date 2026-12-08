import { describe, expect, it } from "vitest";
import { DEFAULT_BRAND_COLOR, avatarColor, brandCss, contrastRatio, isHexColor, readableOn } from "./brand";
import { isUuid, one, projectHref, readProjectQuery } from "./urls";

describe("brand colour", () => {
  it("accepts only six-digit hex colours", () => {
    expect(isHexColor("#04EA86")).toBe(true);
    expect(isHexColor("#04ea86")).toBe(true);
    expect(isHexColor("#04E")).toBe(false);
    expect(isHexColor("04EA86")).toBe(false);
    expect(isHexColor("red")).toBe(false);
    expect(isHexColor("#04EA86;}body{display:none")).toBe(false);
  });

  it("picks the text colour with better contrast", () => {
    expect(readableOn("#04EA86")).toBe("#111111");
    expect(readableOn("#FFD400")).toBe("#111111");
    expect(readableOn("#1B2A6B")).toBe("#FFFFFF");
    expect(readableOn("#C6362C")).toBe("#FFFFFF");
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
  });

  it("writes only validated values into the stylesheet", () => {
    expect(brandCss("#1b2a6b")).toBe(":root{--brand:#1B2A6B;--brand-fg:#FFFFFF;}");
    expect(brandCss("</style><script>alert(1)</script>")).toContain(DEFAULT_BRAND_COLOR);
    expect(brandCss(null)).toBe(":root{--brand:#04EA86;--brand-fg:#111111;}");
  });

  it("gives each person a stable avatar colour", () => {
    expect(avatarColor("abc")).toBe(avatarColor("abc"));
    expect(avatarColor("abc")).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("urls", () => {
  const id = "3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90";

  it("recognises ids", () => {
    expect(isUuid(id)).toBe(true);
    expect(isUuid("3f2a9c1e")).toBe(false);
    expect(isUuid(`${id}' or 1=1`)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });

  it("reads single search params", () => {
    expect(one(["a", "b"])).toBe("a");
    expect(one("  x ")).toBe("x");
    expect(one("   ")).toBeUndefined();
    expect(readProjectQuery({ view: "board", q: ["logo", "x"] })).toMatchObject({ view: "board", q: "logo" });
  });

  it("builds project links that keep, change and drop params", () => {
    expect(projectHref(id)).toBe(`/projects/${id}`);
    expect(projectHref(id, { view: "board", q: "logo" }, { task: "t1" })).toBe(`/projects/${id}?view=board&q=logo&task=t1`);
    expect(projectHref(id, { view: "board", task: "t1" }, { task: null })).toBe(`/projects/${id}?view=board`);
    expect(projectHref(id, { q: "a&b=c" })).toBe(`/projects/${id}?q=a%26b%3Dc`);
  });
});
