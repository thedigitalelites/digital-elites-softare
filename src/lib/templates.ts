/**
 * The template library: reusable starting points. Kinds, validation, and the
 * sample data used to preview merge fields. Pure.
 */
import { z } from "zod";
import type { Bundle } from "./automation/merge";

export const TEMPLATE_KINDS = {
  project: { label: "Project", plural: "Projects", uses: "Choose one when creating a project: its lists and tasks are added, with due dates counted from the day it is created." },
  task_list: { label: "Task list", plural: "Task lists", uses: "Add its tasks to a project from the project's settings, or from an automation step." },
  checklist: { label: "Checklist", plural: "Checklists", uses: "Kept here ready for task checklists, which arrive with the next Projects milestone. Onboarding checklists for new starters are under People settings." },
  email: { label: "Email", plural: "Emails", uses: 'Choose one in an automation\'s "Send an email" step.' },
  message: { label: "Message", plural: "Messages", uses: 'Choose one in an automation\'s "Notify people" step. SMS and WhatsApp will use them when those arrive.' },
  document: { label: "Document", plural: "Documents", uses: "Kept here ready for proposals and contracts, which arrive with the CRM milestone." },
  form: { label: "Form", plural: "Forms", uses: "Kept here ready for client request forms, which arrive with the Client Hub milestone." },
} as const;

export type TemplateKind = keyof typeof TEMPLATE_KINDS;
export const TEMPLATE_KIND_KEYS = Object.keys(TEMPLATE_KINDS) as TemplateKind[];
export const isTemplateKind = (value: unknown): value is TemplateKind => typeof value === "string" && Object.prototype.hasOwnProperty.call(TEMPLATE_KINDS, value);

/** Kinds whose content is text with merge fields. */
export const TEXT_KINDS: TemplateKind[] = ["email", "message", "document"];
/** Kinds whose content is a list of tasks or steps. */
export const ITEM_KINDS: TemplateKind[] = ["project", "task_list", "checklist"];

export const FORM_FIELD_TYPES = { text: "Short text", long_text: "Long text", email: "Email", phone: "Phone", number: "Number", date: "Date", dropdown: "Dropdown", checkbox: "Checkbox", file: "File upload" } as const;

export const MAX_ITEMS = 100;
export const MESSAGE_LENGTH = 280;

const zItem = z.object({
  title: z.string().trim().min(1, "Every row needs a name.").max(300, "Keep each name under 300 characters."),
  description: z.string().trim().max(2000).optional().default(""),
  dueInDays: z.number().int().min(0).max(730).nullable().optional().default(null),
  list: z.string().trim().max(80).optional().default(""),
});

const zField = z.object({
  label: z.string().trim().min(1, "Every field needs a label.").max(120),
  type: z.enum(Object.keys(FORM_FIELD_TYPES) as [keyof typeof FORM_FIELD_TYPES, ...(keyof typeof FORM_FIELD_TYPES)[]]),
  required: z.boolean().optional().default(false),
});

export const zTemplate = z.object({
  name: z.string().trim().min(1, "Give the template a name.").max(120, "Keep the name under 120 characters."),
  description: z.string().trim().max(500).default(""),
  subject: z.string().trim().max(200).default(""),
  body: z.string().max(20_000, "Keep the text under 20,000 characters.").default(""),
  lists: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  items: z.array(zItem).max(MAX_ITEMS, `A template holds up to ${MAX_ITEMS} rows.`).default([]),
  fields: z.array(zField).max(50).default([]),
});
export type TemplateInput = z.infer<typeof zTemplate>;

/** What a kind needs before it can be saved. */
export function templateProblem(kind: TemplateKind, input: TemplateInput): string | null {
  if (kind === "email" && (!input.subject || !input.body.trim())) return "An email template needs a subject and a message.";
  if (kind === "message") {
    if (!input.body.trim()) return "Write the message.";
    if (input.body.length > MESSAGE_LENGTH) return `A message is at most ${MESSAGE_LENGTH} characters.`;
  }
  if (kind === "document" && !input.body.trim()) return "Write the document.";
  if (kind === "project") {
    const lists = new Set(input.lists.map((l) => l.toLowerCase()));
    const stray = input.items.find((item) => item.list && !lists.has(item.list.toLowerCase()));
    if (stray) return `"${stray.title}" is in the list "${stray.list}", which is not one of the template's lists.`;
  }
  return null;
}

/** Made-up records for previewing a template, so merge fields show something. */
export function sampleBundle(today: string): Bundle {
  return {
    client: { name: "Maple Dental Studio", contact_name: "Hannah Cole", contact_email: "hannah@example.com", phone: "+1 555 0100", website: "https://example.com" },
    project: { name: "Website redesign", key: "WEB", status: "active", due_date: today, lead: "Priya Raman", contract_value: 1250000 },
    task: { ref: "WEB-12", title: "Homepage copy", status: "In review", priority: "high", due_date: today, assignees: "Aisha Bello" },
    contact: { name: "Hannah Cole", email: "hannah@example.com", phone: "+1 555 0100", job_title: "Practice manager" },
    lead: { name: "Ada Hart", email: "ada@example.com", company: "Hart & Co", source: "Website form", message: "We need a new website." },
    deal: { ref: "D-7", title: "Website redesign", stage: "Proposal", value: 1250000, owner: "Tomas Lind" },
    invoice: { number: "INV-0042", status: "sent", due_date: today, total: 480000, amount_paid: 0, balance: 480000 },
    payment: { amount: 480000, paid_on: today, method: "Bank transfer", reference: "REF-1" },
  };
}

export const SAMPLE_NAMESPACES = ["client", "project", "task", "contact", "lead", "deal", "invoice", "payment"];
