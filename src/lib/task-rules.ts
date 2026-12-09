/**
 * Rules for tasks that need no database: @mentions, dependencies and the QA
 * review. Kept apart so they can be tested on their own and used by the
 * screens, the API and automations alike.
 */

export type PersonRef = { id: string; name: string };

// Mentions -------------------------------------------------------------------

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Longest names first, so "@Ana Maria Silva" is not read as "@Ana Maria". */
function byLength(people: PersonRef[]): PersonRef[] {
  return [...people].filter((p) => p.name.trim()).sort((a, b) => b.name.length - a.name.length);
}

/** The people named with @Full Name in a text, in the order they first appear. */
export function findMentions(text: string, people: PersonRef[]): string[] {
  return splitMentions(text, people)
    .filter((part): part is { mention: PersonRef } => typeof part !== "string")
    .map((part) => part.mention.id)
    .filter((id, index, all) => all.indexOf(id) === index);
}

/** Cuts a text into plain stretches and mentions, for showing the mentions as chips. */
export function splitMentions(text: string, people: PersonRef[]): (string | { mention: PersonRef })[] {
  const sorted = byLength(people);
  if (sorted.length === 0 || !text.includes("@")) return [text];
  const pattern = new RegExp(`@(${sorted.map((p) => escapeRegExp(p.name)).join("|")})(?![\\p{L}\\p{N}_])`, "giu");
  const byName = new Map(sorted.map((p) => [p.name.toLowerCase(), p]));
  const out: (string | { mention: PersonRef })[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    // An address such as sam@Priya Raman is not a mention.
    if (at > 0 && /[\p{L}\p{N}_]/u.test(text[at - 1])) continue;
    const person = byName.get(match[1].toLowerCase());
    if (!person) continue;
    if (at > last) out.push(text.slice(last, at));
    out.push({ mention: person });
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Dependencies ---------------------------------------------------------------

/** `[task, blockedBy]` pairs. */
export type Edge = [string, string];

/** True when making `task` wait for `blocker` would close a loop (or the two are the same task). */
export function wouldCycle(edges: Edge[], task: string, blocker: string): boolean {
  if (task === blocker) return true;
  const waitsFor = new Map<string, string[]>();
  for (const [a, b] of edges) waitsFor.set(a, [...(waitsFor.get(a) ?? []), b]);
  // A loop appears if the blocker already waits, directly or not, for the task.
  const seen = new Set<string>();
  const stack = [blocker];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === task) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(waitsFor.get(current) ?? []));
  }
  return false;
}

// QA -------------------------------------------------------------------------

export const QA_STAGES = ["ready", "changes", "approved"] as const;
export type QaStage = (typeof QA_STAGES)[number];
export const isQaStage = (value: unknown): value is QaStage => QA_STAGES.includes(value as QaStage);

export const QA_STATUSES: { stage: QaStage; name: string; color: string }[] = [
  { stage: "ready", name: "Ready for QA", color: "#7A5AF8" },
  { stage: "changes", name: "Changes needed", color: "#E8590C" },
  { stage: "approved", name: "Approved", color: "#0E9F6E" },
];

export const QA_RESULTS = { approved: "Approved", changes_needed: "Changes needed" } as const;
export type QaResult = keyof typeof QA_RESULTS;

/** Why a review cannot be saved, or null when it can. */
export function reviewProblem(input: { result: QaResult; checklist: { done: boolean }[]; reason: string; comment: string }): string | null {
  if (input.result === "changes_needed") {
    return input.comment.trim() ? null : "Say what needs to change, so the person knows what to fix.";
  }
  const open = input.checklist.filter((item) => !item.done).length;
  if (open > 0 && !input.reason.trim()) {
    return `Tick every line of the QA checklist, or write why it is approved with ${open === 1 ? "one line" : `${open} lines`} left open.`;
  }
  return null;
}

/** Who reviews a task: the person set for its type, else the project's lead. */
export function reviewerFor(input: { typeReviewerId: string | null; leadId: string | null }): string | null {
  return input.typeReviewerId ?? input.leadId ?? null;
}

type ReviewRow = { taskId: string; cycle: number; result: string; assigneeIds: string[] };

/**
 * QA figures per person whose work was reviewed: tasks reviewed, how many
 * passed the first time, and how many rounds of rework there were.
 */
export function qaStats(reviews: ReviewRow[]): Map<string, { reviewed: number; firstPass: number; rework: number }> {
  const stats = new Map<string, { reviewed: number; firstPass: number; rework: number }>();
  const row = (id: string) => {
    let entry = stats.get(id);
    if (!entry) stats.set(id, (entry = { reviewed: 0, firstPass: 0, rework: 0 }));
    return entry;
  };
  const firstOf = new Map<string, ReviewRow>();
  for (const review of reviews) {
    const first = firstOf.get(review.taskId);
    if (!first || review.cycle < first.cycle) firstOf.set(review.taskId, review);
    if (review.result === "changes_needed") for (const id of review.assigneeIds) row(id).rework += 1;
  }
  for (const first of firstOf.values()) {
    for (const id of first.assigneeIds) {
      const entry = row(id);
      entry.reviewed += 1;
      if (first.result === "approved") entry.firstPass += 1;
    }
  }
  return stats;
}

export const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 100));
