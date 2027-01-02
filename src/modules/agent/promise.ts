// "I'll check with the team" is only true if the team is told, and ANSWERED tells nobody. The prompt asks for
// UNKNOWN in that case; this is the check in code for when the model forgets (compose.ts). A wrong "yes" costs the
// team one extra alert, a wrong "no" leaves a customer waiting for nothing, so it leans towards "yes".

const normalize = (text: string) =>
  text
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/’/g, "'");

/** "سـ" or "رح/راح" + first person: a promise. Without it ("إذا تحب، أتحقق لك") it is only an offer. */
const AR_WILL = String.raw`(?<!\p{L})[وف]?(?:س|(?:رح|راح)\s+)[ان]`;
const AR_CHECK = new RegExp(`${AR_WILL}(?:تحقق|تاكد|راجع|سال|ستفسر)`, "u");
const AR_PASS_ON = new RegExp(`${AR_WILL}(?:نقل|بلغ|خبر|رفع|حول)`, "u");
const AR_TEAM = /فريق|الزملاء|زملائي|الاداره|الادارة|الموظف/;
const AR_BACK = /(?:اعود|نعود)\s+(?:اليك|لك)|(?:ارجع|نرجع|ارد|نرد)\s*(?:لك|عليك)/;
/** Passing on a booking request is the appointment flow, which tells the team when it is recorded. */
const AR_REQUEST = /طلبك|الطلب|موعد/;

const EN_WILL = String.raw`\b(?:(?:i|we)(?:'ll| will|'m going to|'re going to| am going to| are going to)|let me)\b[^.!?\n]*`;
const EN_CHECK = new RegExp(`${EN_WILL}\\b(?:check|ask|confirm|verify|find out|look into|pass|forward|let)\\b[^.!?\\n]*\\b(?:team|colleagues?|staff)\\b`, "i");
const EN_BACK = new RegExp(`${EN_WILL}\\bget back to you\\b`, "i");

/** Whether the reply promises that someone will find something out for the customer. */
export function promisesToCheck(reply: string): boolean {
  const text = normalize(reply);
  if (AR_CHECK.test(text) && (AR_TEAM.test(text) || AR_BACK.test(text))) return true;
  if (AR_PASS_ON.test(text) && AR_TEAM.test(text) && !AR_REQUEST.test(text)) return true;
  return EN_CHECK.test(text) || EN_BACK.test(text);
}
