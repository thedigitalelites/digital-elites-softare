import type { ReactNode } from "react";
import { parseRichText, type Inline } from "@/lib/rich-text";
import type { PersonRef } from "@/lib/task-rules";

function inline(parts: Inline[]): ReactNode[] {
  return parts.map((part, index) => {
    switch (part.t) {
      case "text":
        return <span key={index}>{part.text}</span>;
      case "bold":
        return <strong key={index}>{part.text}</strong>;
      case "italic":
        return <em key={index}>{part.text}</em>;
      case "code":
        return (
          <code key={index} className="code">
            {part.text}
          </code>
        );
      case "link":
        return (
          <a key={index} href={part.href} className="link break-words" {...(part.href.startsWith("/") ? {} : { target: "_blank", rel: "noopener noreferrer" })}>
            {part.text}
          </a>
        );
      case "image":
        // A plain img: the address is the person's own and may be on any host.
        // eslint-disable-next-line @next/next/no-img-element
        return <img key={index} src={part.src} alt={part.alt} loading="lazy" className="my-2 max-h-96 max-w-full rounded-lg border border-line" />;
      case "mention":
        return (
          <span key={index} data-mention={part.person.id} className="rounded bg-brand-soft px-1 font-semibold text-ink">
            @{part.person.name}
          </span>
        );
    }
  });
}

const HEADING = { 1: "text-[1.15rem] font-extrabold", 2: "text-[1.05rem] font-extrabold", 3: "font-bold" } as const;

/** A description or comment, shown with its headings, lists, links, images, mentions and embeds. */
export function RichText({ text, people = [], className = "" }: { text: string; people?: PersonRef[]; className?: string }) {
  const blocks = parseRichText(text, people);
  if (blocks.length === 0) return null;
  return (
    <div className={`space-y-2 break-words text-body ${className}`} data-rich-text>
      {blocks.map((block, index) => {
        switch (block.t) {
          case "heading":
            return (
              <p key={index} role="heading" aria-level={block.level + 3} className={`${HEADING[block.level]} text-ink`}>
                {inline(block.inline)}
              </p>
            );
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List key={index} className={`${block.ordered ? "list-decimal" : "list-disc"} space-y-0.5 pl-5`}>
                {block.items.map((item, i) => (
                  <li key={i}>{inline(item)}</li>
                ))}
              </List>
            );
          }
          case "embed":
            return (
              <div key={index} data-embed={block.provider}>
                <iframe
                  src={block.src}
                  title={block.provider === "loom" ? "Loom video" : "Figma file"}
                  loading="lazy"
                  allowFullScreen
                  sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
                  className="aspect-video w-full rounded-lg border border-line"
                />
                <a href={block.url} target="_blank" rel="noopener noreferrer" className="link text-[0.9rem]">
                  Open in {block.provider === "loom" ? "Loom" : "Figma"}
                </a>
              </div>
            );
          case "paragraph":
            return (
              <p key={index} className="whitespace-pre-wrap">
                {inline(block.inline)}
              </p>
            );
        }
      })}
    </div>
  );
}
