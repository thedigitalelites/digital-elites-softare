/**
 * The small text format of descriptions and comments: Markdown's everyday
 * parts (headings, lists, bold, italic, code, links, images), @mentions, and
 * Loom or Figma links that become embeds. Parsed to a tree and never to HTML,
 * so nothing a person types can run as markup.
 */
import { splitMentions, type PersonRef } from "./task-rules";

export type Inline =
  | { t: "text"; text: string }
  | { t: "bold" | "italic" | "code"; text: string }
  | { t: "link"; href: string; text: string }
  | { t: "image"; src: string; alt: string }
  | { t: "mention"; person: PersonRef };

export type Block =
  | { t: "heading"; level: 1 | 2 | 3; inline: Inline[] }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "paragraph"; inline: Inline[] }
  | { t: "embed"; provider: "loom" | "figma"; src: string; url: string };

/** A link people can follow: web addresses, mail, or a path inside the suite. */
export function safeHref(raw: string): string | null {
  const url = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return null;
}

const safeImage = (raw: string): string | null => {
  const url = raw.trim();
  if (/^https:\/\//i.test(url)) return url;
  if (url.startsWith("/api/files/")) return url;
  return null;
};

/** The address to put in a frame for a Loom or Figma link, or null for any other link. */
export function embedFor(raw: string): { provider: "loom" | "figma"; src: string } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^www\./, "");
  if (host === "loom.com") {
    const match = /^\/(?:share|embed)\/([a-f0-9]{16,64})/i.exec(url.pathname);
    return match ? { provider: "loom", src: `https://www.loom.com/embed/${match[1]}` } : null;
  }
  if (host === "figma.com" && /^\/(file|design|proto|board)\//.test(url.pathname)) {
    return { provider: "figma", src: `https://www.figma.com/embed?embed_host=tde-suite&url=${encodeURIComponent(url.toString())}` };
  }
  return null;
}

const TOKEN = /!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

function plain(text: string, people: PersonRef[]): Inline[] {
  return splitMentions(text, people)
    .filter((part) => typeof part !== "string" || part.length > 0)
    .map((part): Inline => (typeof part === "string" ? { t: "text", text: part } : { t: "mention", person: part.mention }));
}

export function parseInline(text: string, people: PersonRef[] = []): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push(...plain(text.slice(last, at), people));
    const [whole, alt, imageUrl, label, linkUrl, bold, italic, code, bare] = match;
    if (imageUrl !== undefined) {
      const src = safeImage(imageUrl);
      out.push(src ? { t: "image", src, alt: alt ?? "" } : { t: "text", text: whole });
    } else if (linkUrl !== undefined) {
      const href = safeHref(linkUrl);
      out.push(href ? { t: "link", href, text: label } : { t: "text", text: whole });
    } else if (bold !== undefined) out.push({ t: "bold", text: bold });
    else if (italic !== undefined) out.push({ t: "italic", text: italic });
    else if (code !== undefined) out.push({ t: "code", text: code });
    else if (bare !== undefined) out.push({ t: "link", href: bare, text: bare });
    last = at + whole.length;
  }
  if (last < text.length) out.push(...plain(text.slice(last), people));
  return out;
}

export function parseRichText(source: string, people: PersonRef[] = []): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: Inline[][] } | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ t: "paragraph", inline: parseInline(paragraph.join("\n"), people) });
    if (list) blocks.push({ t: "list", ...list });
    paragraph = [];
    list = null;
  };
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    const embed = /^https:\/\/\S+$/.test(line.trim()) ? embedFor(line.trim()) : null;
    if (line.trim() === "") flush();
    else if (heading) {
      flush();
      blocks.push({ t: "heading", level: heading[1].length as 1 | 2 | 3, inline: parseInline(heading[2], people) });
    } else if (embed) {
      flush();
      blocks.push({ t: "embed", ...embed, url: line.trim() });
    } else if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (paragraph.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(parseInline((bullet ?? numbered)![1], people));
    } else {
      if (list) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

/** The text with its markup dropped, cut to a length: for lists, notifications and search results. */
export function plainText(source: string, max = 200): string {
  const text = source
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,3}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
