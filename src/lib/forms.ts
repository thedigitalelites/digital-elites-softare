import { z } from "zod";
import { isIsoDate } from "./format";

export { emptyState, fail, type FormState } from "./form-state";

/** The first validation message, phrased for the person filling in the form. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the form and try again.";
}

/** FormData as a plain object of strings. File inputs are ignored. */
export function formValues(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

// Shared field schemas ------------------------------------------------------

export const zId = z.uuid("That item could not be found.");
export const zName = (label: string, max = 120) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} must be ${max} characters or fewer.`);
export const zText = (max = 5000) => z.string().trim().max(max, `Keep this under ${max} characters.`);
export const zEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address."));
/** An ISO date, or null when the field is left empty. */
export const zOptionalDate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isIsoDate(v), "Enter a valid date.");
/** A checkbox: present ("on") means true. */
export const zCheckbox = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "true");
export const zOptionalId = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || z.uuid().safeParse(v).success, "That item could not be found.");
