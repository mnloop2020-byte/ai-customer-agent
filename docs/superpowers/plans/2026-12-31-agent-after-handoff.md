# Agent After a Hand-off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a hand-off the agent keeps answering what it knows, reassures a waiting customer once, and returns 24 hours after a staff reply.

**Architecture:** The policy is one pure file. `turn.ts` uses it to decide whether to run, reply or stay silent. The sweep sends the reassurance from one new nullable column.

**Tech Stack:** Next.js 16, Prisma 7 / PostgreSQL, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-31-agent-after-handoff-design.md`

## Global Constraints

- Branch `feat/agent-after-handoff`; never push without the owner's approval; one task at a time, wait for the owner's OK.
- Values: `REASSURE_AFTER_MS` = 10 min; `REASSURE_AFTER_OPENING_MS` = 60 min; `RETURN_AFTER_STAFF_MS` = 24 h.
- Every AI message goes through `appendMessageInTx` under the conversation lock; WhatsApp is stored `PENDING` and sent by the outbox.
- No message text, names or phones in logs. UI strings in both `ar.json` and `en.json`. Schema change only by `prisma migrate dev`.
- Existing tests change only where a rule of the spec changes the behaviour; name each one in the commit body.

## Review Focus

1. The customer asks for a person after an unknown question: must get a reply (higher rank), not silence (Task 2).
2. A medical question in a conversation already flagged: emergency line sent and the agent paused (Task 2).
3. A lower reason must not replace a higher one: "asked for a person", then an unknown question (Task 2).
4. A staff reply lands between the sweep's search and its send: no reassurance (Task 3).
5. A reassurance between the appointment read-back and the "yes" must not break the booking (Task 3).

---

### Task 1: The policy, and the agent's return after 24 hours

**Files:** Create `src/modules/agent/after-handoff.ts` · Modify `src/modules/agent/turn.ts`, `src/modules/whatsapp/sweep.ts` · Test `tests/unit/after-handoff.test.ts`, `tests/integration/agent-turn.test.ts`, `sweep.test.ts`

**Interfaces — Produces:**
```ts
isHigher(next: NeedsHumanReason, current: NeedsHumanReason | null): boolean; // null → true
stopsAgent(reason: NeedsHumanReason): boolean; // MEDICAL, COMPLAINT
staffPauseOver(lastStaffMessageAt: Date | null, now: Date): boolean; // ≥ 24 h; null → false
agentIsSilentInTx(tx: Tx, conversationId: string, state: { agentPaused: boolean; needsHuman: boolean }, now: Date): Promise<boolean>;
reassureDueAt(schedule: Schedule, now: Date): Date | null; // open: +10 min; closed: next opening + 60 min; no opening: null
```

- [ ] **Step 1: Failing tests.** Unit: ranks (0 < 1 < 2, equal is not higher), the two stopping reasons, 23 h 59 → false and 24 h → true, `reassureDueAt` open / closed / never open. Integration: staff reply, message after 23 h → `paused`; after 24 h → ANSWERED and `agentPaused` false; MEDICAL pause after 48 h → still `paused`; undelivered pause after 48 h → still `paused`; the sweep runs a lost turn on a staff pause that is over, and leaves one that is not.
- [ ] **Step 2:** `npx vitest run tests/unit/after-handoff.test.ts` → FAIL (module missing); integration: the 24 h cases FAIL.
- [ ] **Step 3: Implement.** In `turn.ts` use `agentIsSilentInTx` before the model and again under the lock; when a staff pause is over, set `agentPaused: false` under the lock. Keep the `needsHuman && !closed` rule until Task 2. In the sweep apply the same function to `staffOnly` rows.
- [ ] **Step 4:** the three test files PASS. **Step 5:** commit `feat(agent): the agent returns 24 hours after the last staff message`.

### Task 2: Keep answering after a hand-off, without promising twice

**Files:** Modify `src/modules/agent/turn.ts`, `prompt.ts`, `src/modules/whatsapp/sweep.ts` · Test `tests/integration/agent-turn.test.ts`, `agent-turn-crm.test.ts`, `sweep.test.ts`, `tests/unit/agent-prompt.test.ts`

**Interfaces:** Consumes Task 1. Produces `PromptInput.teamNotified?: true`.

- [ ] **Step 1: Failing tests** (open hours unless said):
  - UNKNOWN → flagged, not paused; next message ANSWERED → reply sent, still `needsHuman`.
  - UNKNOWN, then UNKNOWN → no second message, run UNKNOWN with `replyMessageId` null, `awaitingReply` true, two open questions.
  - The same with FAILED and GUARD_BLOCKED second.
  - UNKNOWN, then CUSTOMER_REQUEST → reply sent, reason changed, `alertPendingSince` null.
  - CUSTOMER_REQUEST, then UNKNOWN → silent, reason stays CUSTOMER_REQUEST, summary kept.
  - CUSTOMER_REQUEST, then MEDICAL (clinic) → reply with the emergency line, paused.
  - MEDICAL and COMPLAINT → next message `paused`.
  - Two wordless messages → NON_TEXT, not paused; a text after them is answered.
  - "Could not record" in a flagged conversation → its text is sent.
  - Night: CUSTOMER_REQUEST → not paused; asked again the same night → silent; UNKNOWN twice → the short night text as today.
  - A daytime request, then a request at night → the night text once.
  - Sweep: a lost turn in a flagged, unpaused conversation runs during opening hours.
  - Prompt: the extra rule appears only with `teamNotified`; otherwise the prompt is unchanged.
- [ ] **Step 2:** run them → FAIL for the new behaviour.
- [ ] **Step 3: Implement.** Pause only when `stopsAgent(reason)`. "Silent" = flagged, not `isHigher`, and (open, or a hand-off with this stretch's notice active); then nothing is appended and the reason stays. A same-rank HANDOFF with a new summary refreshes `handoffSummary`. `isHigher` replaces `MILD_REASONS` / `SERIOUS_REASONS`. Sweep: `staffOnly` = `agentPaused`. Prompt rule: `- The team already knows about an earlier request in this conversation. Answer only the customer's latest message, and do not say again that you will check or that someone will contact them. If they only ask for news about it, set outcome "HANDOFF" with handoffReason "CUSTOMER_REQUEST".`
- [ ] **Step 4:** PASS. **Step 5:** commit `feat(agent): keep answering what it knows after a hand-off`.

### Task 3: One reassurance and a second alert

**Files:** Migration `conversation_reassure_at` (`reassureAt DateTime?`, `@@index([reassureAt])`) · Create `src/modules/agent/reassure.ts` · Modify `turn.ts`, `messaging/staff.ts`, `whatsapp/undelivered.ts`, `whatsapp/sweep.ts`, `notifications/consider.ts`, `notifications/content.ts`, `agent/replies.ts`, `ar.json`, `en.json` · Test `tests/integration/agent-reassure.test.ts`, `sweep.test.ts`, `agent-staff.test.ts`

**Interfaces — Produces:**
```ts
reassure(input: { workspaceId: string; conversationId: string }, deps?: { now?: () => Date } & NotifyDeps): Promise<"sent" | "alert_only" | "watched" | "moved" | "dropped" | null>; // never throws
remindTeam(input: { workspaceId: string; conversationId: string }, deps?: NotifyDeps): Promise<void>; // consider.ts; reason STILL_WAITING
// AlertReason gains "STILL_WAITING"; SweepResult gains reassured: number
```

- [ ] **Step 1: Failing tests:** due after 10 minutes and not at 9; sent once (second sweep sends nothing); `awaitingReply` keeps its value; second alert sent although the first is pending or read; staff reply or resume first → nothing, also when it lands after the search; watched → nothing now, sent on a later sweep; closed when due → moved to the next opening + 60 min; night hand-off → due 60 min after opening; MEDICAL → sent; agent off → dropped; WhatsApp window closed → alert only; stored appointment draft → alert only, and the later "yes" is recorded; WhatsApp reply stored PENDING; English customer → English text; undelivered reply → `reassureAt` null; two workspaces: only the right one gets it; one failing row does not stop the others.
- [ ] **Step 2:** run → FAIL. **Step 3: Implement** as spec §4.3: search by `reassureAt <= now` (ids only), then decide and send under the conversation lock; the alert goes out after the commit.
- [ ] **Step 4:** PASS. **Step 5:** commit `feat(agent): reassure a waiting customer once and remind the team`.

### Task 4: Screens, docs, full check

**Files:** Modify `src/shared/ui/chat/conversation-pane.tsx`, `ar.json`, `en.json`, `CLAUDE.md` · Test `tests/unit/agent-crm-screens.test.tsx`

- [ ] **Step 1: Failing tests:** flagged and not paused → "still answers" line and the "Handled" button; paused without a flag → the 24-hour line and "Resume"; paused with a flag → "until you resume it" and "Resume".
- [ ] **Step 2:** FAIL. **Step 3: Implement**; both buttons call the existing resume action. Texts: ar «المساعد ما زال يرد على ما يعرفه.» / «تم، لا يحتاج رداً» / «المساعد متوقف لأن الفريق رد. يعود تلقائياً بعد 24 ساعة من آخر رسالة للفريق.»; en "The agent still answers what it knows." / "Handled, no reply needed" / "The agent is paused because the team replied. It returns by itself 24 hours after the team's last message."
- [ ] **Step 4:** update the Agent, Notifications and sweep lines of `CLAUDE.md`. Full suite, typecheck and lint pass.
- [ ] **Step 5:** commit `feat(inbox): show what the agent does after a hand-off`. **OWNER GATE:** browser acceptance (spec §6), then a fresh review of the branch and the question of a PR.
