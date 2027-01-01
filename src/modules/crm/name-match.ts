import { foldText } from "@/modules/crm/fold";

// The name typed to confirm deleting a customer. Shared by the dialog and the server (crm/erase.ts).

const lettersAndDigits = (value: string) => foldText(value).replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Whether `typed` names this customer: case, diacritics, spaces, punctuation and emoji do not count ("sara"
 * confirms "🌸 Sara 🌸"). A name without any letter or digit must be typed (copied) exactly.
 */
export function nameMatches(typed: string, name: string): boolean {
  const wanted = lettersAndDigits(name);
  return wanted ? lettersAndDigits(typed) === wanted : typed.trim() !== "" && typed.trim() === name.trim();
}
