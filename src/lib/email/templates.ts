/**
 * The suite's emails: one branded layout and a function per message. Pure, so
 * every template is unit-tested. Everything that comes from a person is
 * escaped before it reaches the HTML.
 */
import { DEFAULT_BRAND_COLOR, isHexColor, readableOn } from "../brand";

export type EmailBrand = {
  /** Workspace name, shown as the wordmark when there is no logo. */
  name: string;
  color: string;
  /** Absolute https address of the logo, or null for the text wordmark. */
  logoUrl: string | null;
  /** Postal address for the footer. May be empty. */
  address: string;
  /** Where the app lives, without a trailing slash. */
  appUrl: string;
};

export type RenderedEmail = { subject: string; html: string; text: string };

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Only http(s) addresses are ever placed in a link. Anything else becomes the app's home. */
export function safeUrl(url: string, fallback: string): string {
  return /^https?:\/\/[^\s"'<>]+$/i.test(url) ? url : fallback;
}

/** An absolute address for a path inside the app. Paths that are not app paths go to the home page. */
export function appLink(appUrl: string, path: string): string {
  const base = appUrl.replace(/\/+$/, "");
  return path.startsWith("/") && !path.startsWith("//") ? `${base}${path}` : `${base}/`;
}

type Part = { paragraphs: string[]; button?: { label: string; url: string }; after?: string[]; list?: { text: string; url?: string }[] };

const FONT = "'Inter Tight', 'Inter', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

/** The shared layout: logo or wordmark, a heading, body copy, one button, and the footer with the address. */
export function layout(brand: EmailBrand, input: { title: string; preheader: string; footerNote?: string } & Part): { html: string; text: string } {
  const color = isHexColor(brand.color) ? brand.color : DEFAULT_BRAND_COLOR;
  const onColor = readableOn(color);
  const home = safeUrl(brand.appUrl, "#");
  const logo =
    brand.logoUrl && /^https:\/\/[^\s"'<>]+$/.test(brand.logoUrl)
      ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.name)}" height="36" style="display:block;height:36px;width:auto;border:0;">`
      : `<span style="font-family:${FONT};font-size:18px;font-weight:800;letter-spacing:-0.01em;color:#111111;">${escapeHtml(brand.name)}</span>`;
  const p = (text: string) => `<p style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:1.55;color:#33332f;">${escapeHtml(text)}</p>`;
  const button = input.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;"><tr><td style="border-radius:10px;background:${color};">` +
      `<a href="${escapeHtml(safeUrl(input.button.url, home))}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:16px;font-weight:700;color:${onColor};text-decoration:none;">${escapeHtml(input.button.label)}</a>` +
      `</td></tr></table>`
    : "";
  const list = input.list?.length
    ? `<ul style="margin:0 0 16px;padding:0 0 0 20px;font-family:${FONT};font-size:16px;line-height:1.5;color:#33332f;">` +
      input.list
        .map((item) =>
          item.url
            ? `<li style="margin:0 0 6px;"><a href="${escapeHtml(safeUrl(item.url, home))}" style="color:#111111;">${escapeHtml(item.text)}</a></li>`
            : `<li style="margin:0 0 6px;">${escapeHtml(item.text)}</li>`,
        )
        .join("") +
      `</ul>`
    : "";
  const footerLines = [input.footerNote, brand.address.trim() ? `${brand.name}, ${brand.address.trim().replace(/\s*\n\s*/g, ", ")}` : brand.name].filter(Boolean) as string[];
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(input.title)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f4f4f1;">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f1;"><tr><td align="center" style="padding:28px 12px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border-top:5px solid ${color};">` +
    `<tr><td style="padding:26px 30px 8px;">${logo}</td></tr>` +
    `<tr><td style="padding:10px 30px 26px;">` +
    `<h1 style="margin:0 0 14px;font-family:${FONT};font-size:22px;line-height:1.25;font-weight:800;letter-spacing:-0.01em;color:#111111;">${escapeHtml(input.title)}</h1>` +
    input.paragraphs.map(p).join("") +
    list +
    button +
    (input.after ?? []).map(p).join("") +
    `</td></tr></table>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;"><tr><td style="padding:16px 30px;font-family:${FONT};font-size:13px;line-height:1.5;color:#77756e;">` +
    footerLines.map((line) => escapeHtml(line)).join("<br>") +
    `</td></tr></table>` +
    `</td></tr></table></body></html>`;
  const text = [
    input.title,
    "",
    ...input.paragraphs,
    ...(input.list?.length ? ["", ...input.list.map((item) => `- ${item.text}${item.url ? `: ${safeUrl(item.url, home)}` : ""}`)] : []),
    ...(input.button ? ["", `${input.button.label}: ${safeUrl(input.button.url, home)}`] : []),
    ...(input.after?.length ? ["", ...input.after] : []),
    "",
    "--",
    ...footerLines,
  ].join("\n");
  return { html, text };
}

// Messages -----------------------------------------------------------------------

export function inviteEmail(brand: EmailBrand, input: { name: string; inviterName: string; roleName: string; link: string; hours: number; portal: boolean }): RenderedEmail {
  const where = input.portal ? `the ${brand.name} client portal` : `the ${brand.name} workspace`;
  const body = layout(brand, {
    title: `You are invited to ${brand.name}`,
    preheader: `${input.inviterName} invited you. Choose a password to get started.`,
    paragraphs: [
      `Hello ${input.name},`,
      `${input.inviterName} has added you to ${where}${input.portal ? "" : ` as ${input.roleName}`}. Choose a password to finish setting up your account.`,
    ],
    button: { label: "Accept the invitation", url: input.link },
    after: [`This link works once and expires in ${input.hours} hours. If it has expired, ask ${input.inviterName} to send a new one.`],
    footerNote: "You received this because someone invited this address. If that was a mistake, you can ignore this email.",
  });
  return { subject: `${input.inviterName} invited you to ${brand.name}`, ...body };
}

export function passwordResetEmail(brand: EmailBrand, input: { name: string; link: string; minutes: number }): RenderedEmail {
  const body = layout(brand, {
    title: "Reset your password",
    preheader: `Choose a new password for ${brand.name}.`,
    paragraphs: [`Hello ${input.name},`, `Someone asked to reset the password for your ${brand.name} account. If that was you, choose a new password with the button below.`],
    button: { label: "Choose a new password", url: input.link },
    after: [`This link works once and expires in ${input.minutes} minutes. If you did not ask for it, ignore this email and your password stays as it is.`],
  });
  return { subject: `Reset your ${brand.name} password`, ...body };
}

export function notificationEmail(brand: EmailBrand, input: { name: string; title: string; link: string; eventLabel: string }): RenderedEmail {
  const body = layout(brand, {
    title: input.title,
    preheader: input.eventLabel,
    paragraphs: [`Hello ${input.name}, this is from ${brand.name}.`],
    button: { label: "Open it", url: input.link },
    footerNote: `You get this email because "${input.eventLabel}" is set to email you straight away. Change it under Account, Notifications.`,
  });
  return { subject: input.title, ...body };
}

export function digestEmail(brand: EmailBrand, input: { name: string; date: string; items: { title: string; link: string }[]; inboxLink: string }): RenderedEmail {
  const count = input.items.length;
  const shown = input.items.slice(0, 30);
  const body = layout(brand, {
    title: `Your daily digest: ${count} ${count === 1 ? "update" : "updates"}`,
    preheader: shown.slice(0, 3).map((i) => i.title).join(" | "),
    paragraphs: [`Hello ${input.name}, here is what happened in ${brand.name} since your last digest.`],
    list: shown.map((item) => ({ text: item.title, url: item.link })),
    button: { label: "Open your inbox", url: input.inboxLink },
    after: count > shown.length ? [`And ${count - shown.length} more in your inbox.`] : [],
    footerNote: "You get this once a day at the time you chose. Change it under Account, Notifications.",
  });
  return { subject: `${brand.name}: ${count} ${count === 1 ? "update" : "updates"} for ${input.date}`, ...body };
}

export function testEmail(brand: EmailBrand, input: { name: string; senderName: string }): RenderedEmail {
  const body = layout(brand, {
    title: "Email is working",
    preheader: `A test email from ${brand.name}.`,
    paragraphs: [`Hello ${input.name},`, `${input.senderName} sent this test from ${brand.name}. If you can read it, the suite can send email from this address.`],
    button: { label: `Open ${brand.name}`, url: brand.appUrl },
  });
  return { subject: `Test email from ${brand.name}`, ...body };
}

/** An email written by an admin, from an automation or a template. The first line of the body is not repeated as a greeting. */
export function messageEmail(brand: EmailBrand, input: { subject: string; body: string }): RenderedEmail {
  const subject = input.subject.replace(/\s+/g, " ").trim().slice(0, 200) || `A message from ${brand.name}`;
  const paragraphs = input.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const body = layout(brand, { title: subject, preheader: paragraphs[0]?.slice(0, 120) ?? subject, paragraphs: paragraphs.length > 0 ? paragraphs : [subject] });
  return { subject, ...body };
}
