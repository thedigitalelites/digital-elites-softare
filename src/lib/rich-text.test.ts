import { describe, expect, it } from "vitest";
import { embedFor, parseInline, parseRichText, plainText, safeHref } from "./rich-text";

describe("safeHref", () => {
  it("keeps web, mail and in-app addresses", () => {
    expect(safeHref("https://a.example")).toBe("https://a.example");
    expect(safeHref("http://x")).toBe("http://x");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeHref("/relative")).toBe("/relative");
  });
  it("refuses anything that could run a script", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("  JavaScript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<script>1</script>")).toBeNull();
  });
});

describe("embedFor", () => {
  it("turns a Loom share link into its player address", () => {
    expect(embedFor("https://www.loom.com/share/0123456789abcdef0123456789abcdef")).toEqual({ provider: "loom", src: "https://www.loom.com/embed/0123456789abcdef0123456789abcdef" });
  });
  it("wraps a Figma file link in Figma's embed address", () => {
    const figma = embedFor("https://www.figma.com/file/abc/Name");
    expect(figma?.provider).toBe("figma");
    expect(figma?.src).toContain("https://www.figma.com/embed?");
    expect(figma?.src).toContain(encodeURIComponent("https://www.figma.com/file/abc/Name"));
  });
  it("embeds nothing else", () => {
    expect(embedFor("https://example.com")).toBeNull();
    expect(embedFor("https://loom.com.evil.example/share/0123456789abcdef0123456789abcdef")).toBeNull();
  });
});

describe("parseInline", () => {
  it("reads bold, italic, links and images", () => {
    expect(parseInline("Hello **bold** and *it* [x](https://a.example)")).toEqual([
      { t: "text", text: "Hello " },
      { t: "bold", text: "bold" },
      { t: "text", text: " and " },
      { t: "italic", text: "it" },
      { t: "text", text: " " },
      { t: "link", href: "https://a.example", text: "x" },
    ]);
    expect(parseInline("![alt](https://i.example/p.png)")).toEqual([{ t: "image", src: "https://i.example/p.png", alt: "alt" }]);
  });
  it("leaves a link with an unsafe address as plain text", () => {
    const parts = parseInline("a [x](javascript:alert(1)) b");
    expect(parts.every((p) => p.t === "text")).toBe(true);
    expect(parts.map((p) => ("text" in p ? p.text : "")).join("")).toBe("a [x](javascript:alert(1)) b");
  });
  it("marks a mention only for a person it was given", () => {
    const ann = { id: "u1", name: "Ann Lee" };
    expect(parseInline("ping @Ann Lee", [ann]).at(-1)).toEqual({ t: "mention", person: ann });
    expect(parseInline("ping @Nobody Here", [ann]).some((p) => p.t === "mention")).toBe(false);
  });
});

describe("parseRichText", () => {
  it("reads headings, paragraphs and lists as blocks", () => {
    const blocks = parseRichText("## Title\n\nHello\n- one\n- two");
    expect(blocks.map((b) => b.t)).toEqual(["heading", "paragraph", "list"]);
    expect(blocks[0]).toMatchObject({ t: "heading", level: 2 });
    expect(blocks[2]).toMatchObject({ t: "list", ordered: false });
    expect(blocks[2].t === "list" ? blocks[2].items.length : 0).toBe(2);
  });
  it("embeds a Loom link that stands on its own line", () => {
    const [block] = parseRichText("https://www.loom.com/share/0123456789abcdef0123456789abcdef");
    expect(block).toMatchObject({ t: "embed", provider: "loom" });
  });
  it("keeps HTML as text, never as markup", () => {
    expect(parseRichText("<script>alert(1)</script>")).toEqual([{ t: "paragraph", inline: [{ t: "text", text: "<script>alert(1)</script>" }] }]);
  });
  it("returns nothing for an empty description", () => {
    expect(parseRichText("")).toEqual([]);
    expect(parseRichText("  \n\n ")).toEqual([]);
  });
});

describe("plainText", () => {
  it("drops the formatting marks", () => {
    expect(plainText("## T\n**b** [x](https://a.example)\n- one")).toBe("T b x one");
  });
  it("cuts long text at the limit", () => {
    expect(plainText("word ".repeat(100), 20).length).toBeLessThanOrEqual(21);
  });
});
