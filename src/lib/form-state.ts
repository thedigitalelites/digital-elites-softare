/** State returned by form actions and read with useActionState. Safe to import in client components. */
export type FormState = {
  error?: string;
  ok?: string;
  /** A single-use link to hand over by other means, returned when the email could not be sent. */
  link?: string;
  /** Recovery codes, shown once right after two-factor sign-in is switched on or the codes are replaced. */
  codes?: string[];
  /** A secret shown once, right after it is made: an API token, a signing secret, a webhook address. */
  secret?: { label: string; value: string };
};

export const emptyState: FormState = {};

export function fail(error: string): FormState {
  return { error };
}
