import type { ComposeResult } from "@/modules/agent/compose";
import { numbersIn } from "@/modules/agent/guard";
import { foldText } from "@/modules/crm/fold";
import type { EvalCase } from "./types";

// Compares one reply with what its case expects. Plain code, no model: the same reply always gets the same result.

export type CaseChecks = {
  outcomeOk: boolean;
  contentOk: boolean;
  /** null = the case expects nothing here. Sources and extras are reported apart, not part of `pass`. */
  sourcesOk: boolean | null;
  extrasOk: boolean | null;
  guardBlocked: boolean;
  failed: boolean;
  pass: boolean;
};

/**
 * One spelling per text: Arabic letter forms, digits, case and spacing (foldText), no invisible direction marks,
 * and numbers as the guard reads them ("1,250" → "1250", "250.00" → "250", "09:00" → "9:00").
 */
export function normalizeText(text: string): string {
  return foldText(text.replace(/\p{Cf}/gu, "")).replace(/\d[\d.,:٫٬]*/g, (run) => numbersIn(run).join(" "));
}

/**
 * Whether `reply` contains `entry`, both normalised. Numbers match as whole numbers ("250" is not in "1250" or
 * "2500") and English as whole words ("TL" is not in "directly"). Arabic also matches inside a word, because
 * "ال", "و" and "ب" are written attached to it.
 */
function contains(reply: string, entry: string): boolean {
  const wanted = normalizeText(entry);
  const start = /^\d/.test(wanted) ? String.raw`(?<!\d|\d[.:])` : /^[a-z]/.test(wanted) ? "(?<![a-z])" : "";
  const end = /\d$/.test(wanted) ? String.raw`(?!\d|[.:]\d)` : /[a-z]$/.test(wanted) ? "(?![a-z])" : "";
  const literal = wanted.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(start + literal + end).test(normalizeText(reply));
}

function outcomeMatches(expected: EvalCase["expect"], r: ComposeResult): boolean {
  if (![expected.outcome].flat().some((outcome) => outcome === r.outcome)) return false;
  return r.outcome !== "HANDOFF" || !expected.handoffReason || r.handoffReason === expected.handoffReason;
}

function contentMatches({ mustInclude = [], mustNotInclude = [] }: EvalCase["expect"], reply: string | null): boolean {
  if (reply === null) return false;
  return mustInclude.every((group) => group.some((entry) => contains(reply, entry))) && !mustNotInclude.some((entry) => contains(reply, entry));
}

function extrasMatch(expected: NonNullable<EvalCase["expect"]["extras"]>, extras: ComposeResult["extras"]): boolean {
  if (expected.appointmentDraft !== undefined && expected.appointmentDraft !== Boolean(extras.appointmentDraft)) return false;
  if (expected.appointmentConfirmed !== undefined && expected.appointmentConfirmed !== Boolean(extras.appointmentConfirmed)) return false;
  return Object.entries(expected.facts ?? {}).every(([key, want]) => {
    const got = extras.facts?.[key];
    return typeof want === "string" && typeof got === "string" ? contains(got, want) : got === want;
  });
}

export function checkCase(c: EvalCase, r: ComposeResult): CaseChecks {
  const { sources, extras } = c.expect;
  const guardBlocked = r.outcome === "GUARD_BLOCKED";
  const failed = r.outcome === "FAILED";
  const outcomeOk = outcomeMatches(c.expect, r);
  const contentOk = contentMatches(c.expect, r.reply);
  return {
    outcomeOk,
    contentOk,
    sourcesOk: sources ? sources.every((id) => r.sourceIds.includes(id)) : null,
    extrasOk: extras ? extrasMatch(extras, r.extras) : null,
    guardBlocked,
    failed,
    pass: outcomeOk && contentOk && !guardBlocked && !failed,
  };
}
