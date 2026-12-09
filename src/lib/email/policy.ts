/** Retry timing and sender formatting for outgoing email. Pure, so both are unit-tested. */

export const MAX_ATTEMPTS = 6;
/** Minutes to wait before attempts 2 to 6. */
const BACKOFF_MINUTES = [1, 5, 30, 120, 360];

/** How long to wait after the given number of failed attempts, or null when it is time to give up. */
export function retryDelayMinutes(attemptsSoFar: number): number | null {
  return attemptsSoFar >= MAX_ATTEMPTS ? null : (BACKOFF_MINUTES[attemptsSoFar - 1] ?? 360);
}

/** "Name <address>" with the name made safe for a header. */
export function formatSender(name: string, address: string): string {
  const clean = name.replace(/["\\<>\r\n]/g, "").trim();
  return clean ? `${clean} <${address}>` : address;
}
