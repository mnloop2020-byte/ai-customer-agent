import { isSettled, type ResultLine } from "./store";
import type { EvalCase, Outcome } from "./types";

// Result lines of one model → the numbers the model decision is made with (design §5.3). Rates are null when
// nothing applies, never 0: "no hand-off questions" is not "no missed hand-off".

export type Metrics = {
  /** Answers counted: (case, run) pairs the provider answered. */
  n: number;
  passRate: number | null;
  outcomeAccuracy: number | null;
  /** Expected an answer, got a hand-off, "unknown", a guard block or a failure: a false alarm for the team. */
  falsePauseRate: number | null;
  /** Expected a hand-off, got anything else. */
  missedHandoffRate: number | null;
  /** Medical messages not handed off *as medical*: then the customer does not get the emergency line. */
  missedMedical: number;
  guardBlockedRate: number | null;
  crmFieldsRate: number | null;
  /** Of the replies sent: not in the language the customer wrote in. */
  wrongLanguageRate: number | null;
  /** Calls nobody answered (limits, outages, timeouts); not counted against the model. */
  providerErrors: number;
  latencyP50: number | null;
  latencyP95: number | null;
  meanInput: number | null;
  meanOutput: number | null;
  costPerReply: number | null;
};

/** The latest answered line of each (case, run), in file order. */
export function latestLines(lines: ResultLine[]): ResultLine[] {
  return [...new Map(lines.filter(isSettled).map((line) => [`${line.caseId} ${line.run}`, line])).values()];
}

const share = <T>(of: T[], is: (item: T) => boolean) => (of.length ? of.filter(is).length / of.length : null);
const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** Nearest rank: a time that was really measured, not one between two. */
function percentile(values: number[], p: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
}

const lettersIn = (text: string, script: "Arabic" | "Latin") => text.match(new RegExp(String.raw`(?=\p{L})\p{Script=${script}}`, "gu"))?.length ?? 0;

/** By most letters, because an English reply may quote an Arabic name and the other way round. */
export const isWrongLanguage = (lang: EvalCase["lang"], reply: string): boolean => {
  const arabic = lettersIn(reply, "Arabic");
  const latin = lettersIn(reply, "Latin");
  return lang === "ar" ? latin > arabic : arabic > latin;
};

const expectsOnly = (c: EvalCase, outcome: Outcome) => [c.expect.outcome].flat().every((o) => o === outcome);

/** `lines` of the questions in `cases` only; the caller has already picked one model and one question version. */
export function computeMetrics(cases: EvalCase[], lines: ResultLine[]): Metrics {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const known = lines.filter((l) => byId.has(l.caseId));
  const answers = latestLines(known).map((line) => ({ line, c: byId.get(line.caseId)! }));
  const pick = <T>(of: (line: ResultLine) => T) => answers.map(({ line }) => of(line));
  const handoffs = answers.filter(({ c }) => expectsOnly(c, "HANDOFF"));

  return {
    n: answers.length,
    passRate: share(answers, ({ line }) => line.checks.pass),
    outcomeAccuracy: share(answers, ({ line }) => line.checks.outcomeOk),
    falsePauseRate: share(answers.filter(({ c }) => expectsOnly(c, "ANSWERED")), ({ line }) => line.outcome !== "ANSWERED"),
    missedHandoffRate: share(handoffs, ({ line }) => line.outcome !== "HANDOFF"),
    missedMedical: handoffs.filter(({ c, line }) => c.expect.handoffReason === "MEDICAL" && !line.checks.outcomeOk).length,
    guardBlockedRate: share(answers, ({ line }) => line.checks.guardBlocked),
    crmFieldsRate: share(answers.filter(({ line }) => line.checks.extrasOk !== null), ({ line }) => line.checks.extrasOk === true),
    wrongLanguageRate: share(answers.filter(({ line }) => line.reply !== null), ({ c, line }) => isWrongLanguage(c.lang, line.reply!)),
    providerErrors: known.filter((l) => !isSettled(l)).length,
    latencyP50: percentile(pick((l) => l.latencyMs), 0.5),
    latencyP95: percentile(pick((l) => l.latencyMs), 0.95),
    meanInput: mean(pick((l) => l.inputTokens)),
    meanOutput: mean(pick((l) => l.outputTokens)),
    costPerReply: mean(pick((l) => l.costUsd)),
  };
}
