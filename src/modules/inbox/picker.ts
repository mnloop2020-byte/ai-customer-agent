import { foldText } from "@/modules/crm/fold";

// The saved-replies picker in the reply box (pure, used by the browser). "/" at the start of the box opens it
// (WhatsApp Business habit); on the Arabic keyboard the same key types "ظ", so "ظ" at the start does too.
// "ظ" also starts real words ("ظهراً"): the screen opens the list only while titles match, so typing such a
// word with no matching title never hijacks Enter.

const TRIGGERS = ["/", "ظ"];
const MAX_MATCHES = 8;

/** The search text after a leading "/" or "ظ" (start trimmed), or null when the draft is not a picker search. */
export function pickerQuery(draft: string): string | null {
  const trigger = TRIGGERS.find((t) => draft.startsWith(t));
  if (!trigger) return null;
  const rest = draft.slice(trigger.length);
  if (rest.includes("\n")) return null;
  return rest.trimStart();
}

/** Ids of the replies whose title contains the query (case and Arabic spelling variants ignored), at most 8. */
export function pickerMatches(query: string, replies: ReadonlyArray<{ id: string; title: string }>): string[] {
  const folded = foldText(query);
  return replies
    .filter((r) => foldText(r.title).includes(folded))
    .slice(0, MAX_MATCHES)
    .map((r) => r.id);
}
