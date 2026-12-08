/** State returned by form actions and read with useActionState. Safe to import in client components. */
export type FormState = { error?: string; ok?: string };

export const emptyState: FormState = {};

export function fail(error: string): FormState {
  return { error };
}
