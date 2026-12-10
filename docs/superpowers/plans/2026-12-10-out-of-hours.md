# Part 4c — Out-of-hours behaviour Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner preference:** executed inline, one task at a time; explain each task to the owner **in Arabic** before and after; wait for the owner's go-ahead ("ok / ابدأ / اكمل") before the next task. Start in a fresh session.

**Goal:** Outside opening hours (and on holidays, and in the last 30 minutes before closing) the agent never promises what the team cannot keep: the code writes every promise and every time, the agent keeps answering what it knows after an unknown question, and goes silent after a request for a person, a medical question or a complaint.

**Architecture:** Pure schedule math in `agent/hours.ts` (`Schedule` = weekly hours + `alwaysOpen` + holidays + time zone). A new pure module `agent/closed.ts` decides the customer text for every closed case (texts in i18n `agentReplies.closed`). `turn.ts` uses both: it replaces non-`ANSWERED` replies while closed, sets the new conversation flags, and sends a once-per-night acknowledgement when the agent would otherwise stay silent. Holidays are a new tenant table `closure` managed from `/settings/agent`.

**Tech Stack:** As before (Next.js 16.2.4, Prisma 7.8, Better Auth, next-intl, Zod 4, Vitest). **No new dependency.**

**Spec:** [docs/superpowers/specs/2026-12-10-out-of-hours-design.md](../specs/2026-12-10-out-of-hours-design.md)

## Global Constraints

- Everything in `CLAUDE.md`: branch `feat/out-of-hours`, commit attribution line, **no push without the owner (repo public)**, i18n `ar`/`en` same keys, logical classes only, thin routes/components, TDD, `prisma migrate dev` only then `npx prisma generate` + `npm run db:test:prepare`, **owner restarts `npm run dev` after `prisma generate`**.
- Commit only when `npx vitest run` exits 0 (full suite ~5 min → run in background); `npm run typecheck` and `npm run lint` before the last task.
- Values: closing margin **30 min**; next-opening search **60 days**; WhatsApp "expired" when `nextOpening === null || nextOpening + 60 min > lastInboundAt + 24 h`; holiday range ≤ **31 days**, name 1–**60** chars, note 0–**200** chars, ≤ **50** closures per workspace; closures shown to the model: next **60 days**; `closedNoticeUntil` = `nextOpening` or `now + 24 h` when null.
- Dates are **Gregorian**. Never format with `ar-SA` defaults (Hijri calendar). Weekday and month names come from i18n lists; time is `h:mm` + «صباحاً»/«مساءً» (ar) or `AM`/`PM` (en), digits always Latin.
- All schedule math through the workspace time zone (`Intl`), never fixed offsets.
- Customer texts contain no message text in logs; `agent_run` gets ids/outcome only; audit for closures carries ids only.

## Review Focus

1. **Acknowledgement in a paused conversation must not hide it from the team:** `appendMessageInTx` sets `awaitingReply=false` on any outbound message, so after `closedAck` the turn sets `awaitingReply=true` again → the conversation stays in «تحتاجك» and `considerAlert` still alerts. Test in Task 7.
2. **Two customer messages within a second at night** → one closed notice (the first run is `superseded`; the second sets `closedNoticeUntil`); never two notices. Test in Task 6.
3. **Owner edits hours to "now closed" in the middle of a conversation flagged earlier in the day** → still paused (daytime handoff kept `agentPaused`); the night only sends `closedAck`, never re-opens the agent. Test in Task 7.
4. **Workspace time zone ≠ host time zone (UTC host, Asia/Riyadh workspace)** at 23:50 local Thursday → «يوم السبت…», not «بكرة». Test in Task 1.
5. **Arabic workspace, customer writes in English («I want to talk to someone»)** → English fixed text; mixed text with any Arabic letter → Arabic. Test in Task 4.

---

### Task 0: Ledger

Create `.superpowers/sdd/2026-12-10-out-of-hours/progress.md` (first line `# SDD ledger — plan: docs/superpowers/plans/2026-12-10-out-of-hours.md`), note the owner preference and a pre-flight scan of the Interfaces blocks below.

---

### Task 1: Schedule math (pure)

**Files:** Modify `src/modules/agent/hours.ts`, `tests/unit/agent-hours.test.ts`.

**Interfaces:**
- Produces:
  - `type Closure = { name: string; startDate: string; endDate: string; note: string | null }` (dates `YYYY-MM-DD`, inclusive, workspace-local).
  - `type Schedule = { openingHours: OpeningHours; alwaysOpen: boolean; closures: Closure[]; timeZone: string }`.
  - `CLOSING_MARGIN_MIN = 30`, `SEARCH_DAYS = 60`.
  - `hasSchedule(s: Schedule): boolean`.
  - `isOpenAt(s: Schedule, now: Date): boolean` — **new signature** (old `(hours, timeZone, now)` callers updated in Task 2): holiday → false; `alwaysOpen` → true; no periods → true; else inside a period.
  - `isClosedForCustomer(s: Schedule, now: Date): boolean` — holiday → true; `alwaysOpen` → false; outside periods → true; the continuous open run ends ≤ 30 min after `now` → true (a `"24:00"` close followed by a next-day `"00:00"` open is one run). No periods and not `alwaysOpen` → false (agent cannot be on then; defensive).
  - `nextOpening(s: Schedule, now: Date): Date | null` — first instant > `now` at which `isClosedForCustomer` is false: the next period start on a non-holiday day (`alwaysOpen` → 00:00 of the first non-holiday day); null if none within 60 days. A period whose whole length is ≤ 30 min never counts as open.
  - `closuresUntil(s: Schedule, now: Date, until: Date | null): Closure[]` — closures overlapping local dates [today, date of `until`] (`until` null → next 60 days), sorted by start.
  - `zonedInstant(timeZone: string, y: number, m: number, d: number, hh: number, mm: number): Date` — wall clock → instant: guess UTC, subtract the zone offset found by `wallClock`, repeat once (DST).

- [ ] **Step 1: Failing tests** in `agent-hours.test.ts` (Asia/Riyadh unless stated; `at("2026-12-17T20:10")` = local Thursday):
  - Split shift sun–thu `09:00–13:00` + `16:00–22:00`, fri closed, sat `09:00–13:00`: 12:00 open; 12:45 closed (margin); 14:00 closed → `nextOpening` = same day 16:00; Thursday 21:40 closed → `nextOpening` Saturday 09:00.
  - `"24:00"` Mon + `"00:00–08:00"` Tue: Mon 23:45 **open**.
  - Closure `2026-12-19..2026-12-20`: Thursday night → `nextOpening` Monday 09:00; `closuresUntil` returns it; `isOpenAt` on 2026-12-19 12:00 → false.
  - `alwaysOpen` + same closure: Dec 19 10:00 closed; `nextOpening` = Dec 21 00:00.
  - All days closed, not alwaysOpen, one closure → `nextOpening` null after 60 days of search (all-empty week → `hasSchedule` false).
  - Host-independent: same instant evaluated with `process.env.TZ` unaffected (pass `Date` built from ISO with `Z`).
  - DST: `Europe/Berlin`, Mon–Fri `09:00–17:00`, weekend closed; `now` = Friday 2027-03-26T18:00Z → `nextOpening` = 2027-03-29T07:00Z (Monday 09:00 CEST, after the 28 March change).
  - Legacy `isOpenAt` behaviour kept: empty week → true.
- [ ] **Step 2:** Run `npx vitest run tests/unit/agent-hours.test.ts` → FAIL (functions missing).
- [ ] **Step 3:** Implement in `hours.ts` (iterate local days with `wallClock`/`zonedInstant`; no `Date` arithmetic on local fields). Rename the current function to `isOpenAtLegacy(hours, timeZone, now)` and point `notify.ts` at it; Task 2 switches `notify.ts` to the new `isOpenAt` and deletes the legacy one.
- [ ] **Step 4:** Unit tests pass; full suite passes.
- [ ] **Step 5:** Commit `feat: schedule math for out-of-hours (margin, holidays, next opening)`.

---

### Task 2: Schema, settings, notifications

**Files:** Modify `prisma/schema.prisma`, `src/shared/db/scoped.ts`, `src/modules/agent/settings.ts`, `src/modules/agent/compose.ts` (context), `src/modules/notifications/notify.ts`, `src/modules/notifications/content.ts`, `src/modules/dev/seed.ts`, i18n files. Migration `prisma migrate dev --name out_of_hours` (hand-add the data step below). Tests: `tests/integration/agent-catalog.test.ts` (settings), `tests/integration/notify.test.ts`, `tests/integration/seed.test.ts`, `tests/integration/agent-schema.test.ts`.

**Interfaces:**
- Produces (schema): `AgentSettings.alwaysOpen Boolean @default(false)`; `NeedsHumanReason.COMPLAINT`; `AgentOutcome.CLOSED_ACK` (comment: "closed: fixed acknowledgement, no model call"); `Conversation.needsHumanWhileClosed Boolean @default(false)`, `Conversation.closedNoticeUntil DateTime?`; model `Closure` (`closure`): `id`, `workspaceId`, `name String`, `startDate DateTime @db.Date`, `endDate DateTime @db.Date`, `note String?`, `createdAt`; `@@unique([workspaceId, id])`, `@@index([workspaceId, endDate])`; in `TENANT_MODELS` + Organization back-relation in `TENANT_RELATIONS`. Read the generated SQL: `crm_core` SetNull FKs untouched.
- Migration data step (SQL appended): `UPDATE "agent_settings" SET "enabled" = false WHERE "enabled" = true AND "alwaysOpen" = false AND "openingHours"::jsonb = '{"sun":[],"mon":[],"tue":[],"wed":[],"thu":[],"fri":[],"sat":[]}'::jsonb;` (compare on all seven arrays being empty: `NOT EXISTS (SELECT 1 FROM jsonb_each("openingHours") e WHERE jsonb_array_length(e.value) > 0)`).
- Produces in `settings.ts`:
  - `loadScheduleInTx(tx: Tx, workspaceId: string): Promise<Schedule>` (hours + `alwaysOpen` + all closures with `endDate ≥ today − 1 day` + org `timezone`).
  - `AgentSettingsView` gains `alwaysOpen: boolean`; `loadAgentSettingsInTx` returns `alwaysOpen` too.
  - `saveAgentProfile(headers, { businessDescription, openingHours, alwaysOpen })` → `AppError("VALIDATION")` when the agent is on and the new schedule has no periods and `alwaysOpen` is false (nothing saved).
  - `setAgentEnabled(headers, true)` → `AppError("VALIDATION")` when `!hasSchedule` (checked inside the transaction). `AppError` carries no details: the screen shows the "enter hours first" text itself when the view has no schedule (Task 8).
- Produces in `compose.ts`: `AgentContext` gains `schedule: Schedule` (loaded with `loadScheduleInTx`); `openingHours` stays for the prompt/guard.
- Produces in `content.ts`: `AlertReason` gains `"COMPLAINT"`; i18n alert body «{name} لديه شكوى» / "{name} has a complaint"; inbox reason labels `COMPLAINT` «شكوى» / "Complaint" in every reason map (ar.json lines ~460, ~636 and en equivalents).
- `notify.ts`: `isOpenAt(schedule, now)` with `loadScheduleInTx`; remove `isOpenAtLegacy`.
- Seed: dev workspaces get real hours (sun–thu 09:00–19:00, sat 10:00–14:00) so the agent can stay on.

- [ ] **Step 1: Failing tests:** enable refused without schedule (`VALIDATION`, no audit row); enable allowed with `alwaysOpen`; profile save with empty week while on → `VALIDATION`, nothing saved; `alwaysOpen` round-trips; `agent-schema.test.ts`: new columns, enum values and the `closure` table exist (the migration's data step is checked by hand on the dev DB: enabled workspaces without hours become disabled — note the result in the ledger); `notify` silent on a holiday date; `COMPLAINT` alert content in ar/en; seed workspaces have `hasSchedule`.
- [ ] **Step 2:** Run those files → FAIL.
- [ ] **Step 3:** Migration, generate, `db:test:prepare`; implement.
- [ ] **Step 4:** Full suite passes (i18n same-keys test included).
- [ ] **Step 5:** Commit `feat: always-open, holidays table, complaint reason; hours required to enable the agent`.

---

### Task 3: Holidays (closures) management

**Files:** Create `src/modules/agent/closures.ts`, `tests/integration/agent-closures.test.ts`. Modify `src/modules/agent/actions.ts`.

**Interfaces:**
- Produces in `closures.ts` (owner + staff, `requireWorkspaceContext`):
  - `type ClosureView = { id: string; name: string; startDate: string; endDate: string; note: string | null; past: boolean }`.
  - `listClosures(headers: Headers): Promise<ClosureView[]>` — sorted by `startDate`; `past` = `endDate < today` (workspace-local).
  - `addClosure(headers, input: { name: string; startDate: string; endDate: string; note?: string }): Promise<ClosureView>` — Zod: name via `cleanedText(1, 60)`, note `cleanedText(0, 200)` or empty, dates `YYYY-MM-DD` real calendar dates, `end ≥ start`, span ≤ 31 days, `endDate ≥ today` (no adding past holidays). Cap 50 per workspace under `pg_advisory_xact_lock(hashtext('closure:' || workspaceId))` → `AppError("CONFLICT")` (as the quick-replies cap). Audit `agent.closure_added` (entity id only).
  - `deleteClosure(headers, id: string): Promise<void>` — other workspace / unknown → `NOT_FOUND`; audit `agent.closure_deleted`.
- Server actions in `actions.ts`: `listClosuresAction`, `addClosureAction`, `deleteClosureAction` (same result shape as the existing actions).

- [ ] **Step 1: Failing tests:** add/list/delete happy path; each validation rule (61-char name, 201-char note, end < start, 32-day span, `2026-02-30`, past end date) → `VALIDATION`; 51st → the cap error; staff allowed; cross-workspace delete → `NOT_FOUND`; audit rows hold no name/note text (`expectNoPii`-style check on `data`).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full suite passes.
- [ ] **Step 5:** Commit `feat: manage holidays (closed date ranges)`.

---

### Task 4: Closed texts (pure)

**Files:** Create `src/modules/agent/closed.ts`, `tests/unit/agent-closed.test.ts`. Modify `src/modules/agent/replies.ts`, i18n files.

**Interfaces:**
- Consumes: `Schedule`, `nextOpening`, `closuresUntil` (Task 1).
- Produces in `closed.ts`:
  - `type ClosedKind = "handoff" | "medical" | "complaint" | "unknown" | "ack"`.
  - `customerLocale(text: string, fallback: Locale): Locale` — any Arabic letter (`\p{Script=Arabic}`) → `ar`; else any Latin letter → `en`; else `fallback`.
  - `formatWhen(at: Date, now: Date, timeZone: string, locale: Locale): string` — same local date → `today`; next date → `tomorrow`; within 6 days → `weekday`; else `date`.
  - `closedText(input: { kind: ClosedKind; schedule: Schedule; now: Date; locale: Locale; clinic: boolean; windowEndsAt: Date | null; noticeActive: boolean }): { text: string; noticeUntil: Date } | null` — returns `null` only for `ack` when `noticeActive`.
- Rules (spec §5.3, §5.4, §5.4.1): `expired = windowEndsAt !== null && (next === null || next + 60 min > windowEndsAt)`. `unknown` + `noticeActive` → `unknownAgain` / `expiredUnknownAgain` (no holiday line, no time). Otherwise: holiday line first when `closuresUntil(now, next)` is non-empty (first closure: name, start, end + note), then the kind's text with `{when}` (`whenFallback` when `next` null). `clinic` → append `emergency` on every returned text (also the "again" ones). `medical` uses the `medical` text (no inline emergency — the clinic rule appends it). `complaint` expired = `complaintApology` + `expiredHandoff`.
- i18n `agentReplies.closed` (ar wording from spec §5.3/§5.4; en equivalents): `handoff`, `medical`, `complaint`, `unknown`, `unknownAgain`, `ack`, `expiredHandoff`, `expiredUnknown`, `expiredUnknownAgain`, `expiredAck`, `complaintApology`, `holiday` («نحن في {name} من {start} إلى {end}.»), `emergency` («إذا كانت حالة طارئة، توجّه لأقرب طوارئ فوراً.»), `whenFallback`, `when.today|tomorrow|weekday|date` (e.g. «اليوم الساعة {time}», «يوم {weekday} الساعة {time}», «يوم {day} {month} الساعة {time}»), `weekdays` (7, Sunday first), `months` (12), `am`, `pm`. Also `agentReplies.closedPreview` for the playground note (Task 8).
- `replies.ts`: `fixedReply` unchanged; add `closedCopy(locale)` accessor used by `closed.ts`.

- [ ] **Step 1: Failing tests:** every kind × {web, WhatsApp not expired, WhatsApp expired} exact strings for a Thursday 23:00 Riyadh case (→ «يوم السبت الساعة 9:00 صباحاً»); `unknown` again (normal / expired); `ack` with `noticeActive` → null; holiday starting tomorrow appears with note; clinic appends emergency to all; `formatWhen` today 4:00 مساءً / tomorrow / weekday / «يوم 3 أبريل…» / en «Saturday at 9:00 AM»; never Hijri, never Arabic-Indic digits; `customerLocale` cases (Review Focus 5); `noticeUntil` = next or now+24 h.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Unit + i18n tests pass.
- [ ] **Step 5:** Commit `feat: fixed out-of-hours texts with code-computed next opening`.

---

### Task 5: Model, prompt, guard

**Files:** Modify `src/modules/agent/prompt.ts`, `src/modules/agent/compose.ts`, `src/modules/agent/guard.ts`, `src/modules/agent/model.ts` (JSON schema enum, line ~34), `guard.ts` reply Zod enum (line ~22) and `handoffReason` type (line ~30). Tests: `tests/unit/agent-prompt.test.ts` (+ snapshot), `tests/unit/agent-guard.test.ts`, `tests/unit/agent-model.test.ts`.

**Interfaces:**
- Consumes: `AgentContext.schedule` (Task 2), `isClosedForCustomer`, `closuresUntil` (Task 1).
- Produces: `ComposeResult.handoffReason?: "CUSTOMER_REQUEST" | "MEDICAL" | "COMPLAINT"`; JSON schema enum includes `COMPLAINT`.
- Prompt: rule line (spec §5.5, exact English text) for `COMPLAINT`; data block adds `openNow: boolean` and `closures: [{ name, from, to }]` (next 60 days); rule «When "openNow" is false, never invite the customer to come, call or expect a reply now.» Build the prompt so a workspace with no closures and `openNow: true` differs from today only by the `openNow` field and the complaint rule (update the snapshot deliberately).
- Guard `allowedNumbers`: input gains `closures: Closure[]`; adds each date's day, month, year and numbers in names/notes.

- [ ] **Step 1: Failing tests:** prompt contains the complaint rule and `openNow`/closures; model output `{"outcome":"HANDOFF","handoffReason":"COMPLAINT",…}` parses; guard allows `30` and `2` from a closure «30 مارس – 2 أبريل» and a number in its note.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full suite passes.
- [ ] **Step 5:** Commit `feat: complaint handoff, open-now and holidays in the agent prompt`.

---

### Task 6: Turn — closed replies, flags, skip rule

**Files:** Modify `src/modules/agent/turn.ts`, `src/modules/agent/playground.ts`. Tests: `tests/integration/agent-turn.test.ts`, playground tests in `agent-catalog.test.ts` (wherever `tryAgent` is tested).

**Interfaces:**
- Consumes: `loadScheduleInTx`, `isClosedForCustomer`, `closedText`, `customerLocale`, `ClosedKind`.
- `runAgentTurn` uses one `now` for everything. `closed` is computed **inside the transaction** with the loaded schedule.
- Skip rule (early check and locked re-check): skip `paused` when `agentPaused`, or when `needsHuman && !closed`.
- Locale for every fixed text (old and new) = `customerLocale(transcript ?? trigger.body, workspace default)`.
- Mapping (only when `closed` and outcome ≠ `ANSWERED`): `HANDOFF/CUSTOMER_REQUEST` and the wordless `nonTextHandoff` → `handoff`; `MEDICAL` → `medical`; `COMPLAINT` → `complaint`; `UNKNOWN | GUARD_BLOCKED | FAILED` → `unknown`. `windowEndsAt` = WhatsApp ? `lastInboundAt + 24 h` : null. `noticeActive` = `closedNoticeUntil > now`.
- Writes: handoff kinds → `needsHuman, needsHumanReason, agentPaused: true, needsHumanWhileClosed: true, closedNoticeUntil`; unknown kind → same but `agentPaused` unchanged (false); unanswered question saved as today. **Re-alert:** if the row already had `needsHuman` with reason `AGENT_UNKNOWN | AGENT_ERROR` and the new reason is `CUSTOMER_REQUEST | MEDICAL | COMPLAINT | NON_TEXT`, also `alertPendingSince: null` (any hour).
- Open + `MEDICAL` → model reply + `"\n\n"` + `emergency`. Open + `COMPLAINT` → like `CUSTOMER_REQUEST` (paused).
- Playground `tryAgent`: same mapping with `windowEndsAt: null`, `noticeActive: false`; result gains `closedNow: boolean` (the UI note is Task 8). Writes nothing.

- [ ] **Step 1: Failing tests** (inject `now` and `fakeModel`; hours sun–thu 09:00–19:00 Riyadh):
  - Every row of spec §5.3 on Web Chat and WhatsApp (exact text, flags, `agentPaused`, `needsHumanWhileClosed`, `closedNoticeUntil`).
  - Night `UNKNOWN` then a known question → second turn **answers** (not skipped); next morning 09:05 a new message → skipped `paused`.
  - Two `UNKNOWN` the same night → second gets `unknownAgain`.
  - Review Focus 2: two messages 1 s apart → one closed text.
  - WhatsApp Thursday 22:00 → `expired` texts; Web Chat same time → normal.
  - Re-alert: night `UNKNOWN` (alert sent) then `COMPLAINT` → `alertPendingSince` null → `considerAlert` sends a second alert with reason `COMPLAINT`.
  - 18:40 (margin) `HANDOFF` → closed text «بكرة…»; 10:00 `HANDOFF` → model text unchanged.
  - Open `MEDICAL` in a CLINIC workspace → emergency line appended.
  - English customer in an Arabic workspace → English closed text and English `failed`/`askToWrite`.
  - Playground at night with `HANDOFF` → closed text + `closedNow: true`; nothing written.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full suite passes.
- [ ] **Step 5:** Commit `feat: out-of-hours replies and flags in the agent turn`.

---

### Task 7: Acknowledgement, staff, sweep, undelivered

**Files:** Modify `src/modules/agent/turn.ts`, `src/modules/messaging/staff.ts`, `src/modules/whatsapp/sweep.ts`, `src/modules/whatsapp/undelivered.ts`. Tests: `agent-turn.test.ts`, `web-chat-staff.test.ts` / `agent-staff.test.ts`, `sweep.test.ts`, `whatsapp-outbox.test.ts`.

**Interfaces:**
- Consumes: `isWatched` (`notifications/watch.ts`), `closedText({ kind: "ack" })`, `AgentOutcome.CLOSED_ACK`.
- Turn: when `closed` and the turn would skip for `paused` or `daily_limit`, and not `isWatched`, and (WhatsApp ⇒ window open): in one transaction (conversation locked, re-check no newer inbound / staff message) append `closedText(ack)` as `AI` (`PENDING` on WhatsApp), set `closedNoticeUntil`, then **set `awaitingReply: true`** (Review Focus 1), finish the run `CLOSED_ACK`; `scheduleDrain` on WhatsApp. `closedText` returned null → skip as before. Never when the agent is off, not configured, or `window_closed`.
- `staff.ts` reply: also `needsHumanWhileClosed: false`; and when `isClosedForCustomer(schedule, now)` → `closedNoticeUntil = nextOpening ?? now + 24 h`. `resumeAgent`: `needsHumanWhileClosed: false`.
- `sweep.ts` `agentCanAnswer` condition: `c."agentPaused" = false` (drop `needsHuman = false`; `runAgentTurn` decides with the schedule) — also so a lost night turn on a paused conversation gets its `closedAck`: condition becomes just "agent enabled".
- `undelivered.ts`: unchanged pause; also `needsHumanWhileClosed: true` when closed (load schedule).

- [ ] **Step 1: Failing tests:**
  - Paused conversation (staff replied at noon), customer writes 23:00 → one `closedAck`, `awaitingReply` true, alert sent; a second message 23:10 → nothing sent, run skipped.
  - Review Focus 3: daytime `HANDOFF` still pending, night message → `closedAck`, agent still paused.
  - Daily limit reached at night → `closedAck` (no model call: `fakeModel` asserts not called).
  - Staff replied at 23:00 → customer writes 23:05 → no `closedAck`.
  - Watched conversation → no `closedAck`.
  - Agent off / WhatsApp window closed → nothing sent.
  - Sweep: lost night turn on a paused conversation → `closedAck` once; on an open-hours paused conversation → skipped as today.
  - Undelivered at night → `needsHumanWhileClosed` true, paused.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full suite passes.
- [ ] **Step 5:** Commit `feat: once-per-night acknowledgement when the agent will not answer`.

---

### Task 8: Screens

**Files:** Modify `src/app/(app)/settings/agent/{page.tsx,hours-editor.tsx,profile-form.tsx,agent-toggle.tsx,playground.tsx}`, create `src/app/(app)/settings/agent/closures-card.tsx`; modify `src/modules/inbox/list.ts` (+ `merge.ts` if row shape changes), `src/app/(app)/inbox/inbox-row.tsx`, the thread header / info panel component that shows the reason, i18n files. Tests: component tests next to existing ones (`tests/unit/*.test.tsx`), `inbox-list.test.ts`.

**Interfaces:**
- Consumes: `listClosuresAction`, `addClosureAction`, `deleteClosureAction` (Task 3); `alwaysOpen` in `saveAgentProfile` / `AgentSettingsView` (Task 2); `TryAgentResult.closedNow` (Task 6).
- Inbox row view gains `arrivedClosed: boolean` (= `needsHuman && needsHumanWhileClosed`) and `windowExpired: boolean` (WhatsApp, needs a reply, window closed via `isWindowOpen`). Chips «وصل خارج الدوام» / «انتهت المهلة» (en: "Arrived after hours" / "Reply window closed"), same chip style as existing ones.
- Settings: «مفتوح دائماً (24 ساعة)» switch hides the week grid; toggle shows the `VALIDATION` reason «أدخل ساعات العمل أولاً، أو اختر مفتوح دائماً»; holidays card (list, add form with name/from/to/note, delete, past collapsed). Playground shows `agentReplies.closedPreview` above a closed reply.

- [ ] **Step 1: Failing tests:** list rows carry both flags; chips render (ar/en); closures card add/delete calls; always-open hides grid; playground note when `closedNow`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** Full suite passes; browser check ar + en (dev server on :3100, `.superpowers/tools/inbox/pw`): settings page, holidays card, inbox chips.
- [ ] **Step 5:** Commit `feat: always-open switch, holidays card, after-hours inbox labels`.

---

### Task 9: Docs and acceptance

**Files:** Modify `CLAUDE.md` (Agent bullet: closed rules, `closed.ts`, `closedNoticeUntil`, ack restores `awaitingReply`, hours required), spec status line.

- [ ] **Step 1:** `npm run typecheck`, `npm run lint`, full `npx vitest run` → all green.
- [ ] **Step 2:** Owner reviews every Arabic and English fixed text in `agentReplies.closed` (spec §5.3 says final wording is the owner's); adjust i18n only.
- [ ] **Step 3: Acceptance with the owner** (record evidence in the ledger): hours set so now is closed → Web Chat: unknown question then a known one (answered); ask for a person (closed text, silent after); clinic workspace medical message (emergency line); English message (English text); WhatsApp real number: same + a holiday covering tomorrow (holiday line), staff reply at night (no ack), Push silent.
- [ ] **Step 4:** Final review (fresh reviewer, most capable model) of the whole branch; fix "important" findings with tests.
- [ ] **Step 5:** Commit docs; ask the owner about push / PR (repo public).
