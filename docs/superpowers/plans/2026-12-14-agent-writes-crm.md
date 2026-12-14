# The Agent Writes to the CRM — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The agent records clinic appointment requests (read-back → yes, checked by code), customer facts (GENERAL, REAL_ESTATE) and a two-line handoff summary, on Web Chat and WhatsApp, inside and outside opening hours.

**Architecture:** The one structured reply per turn gains extra fields whose JSON schema depends on the workspace template (`agent/extras.ts`). `composeReply` parses them apart from the core reply, so a bad extra field is dropped and never fails the turn. `turn.ts` writes them inside its existing locked transaction, through new in-transaction CRM functions (`crm/leads.ts`, `crm/appointments.ts`) and a new `agent/record.ts`. Every customer-facing promise about the appointment (open, closed, or 24 h window expired) is written by code (`closed.ts`), never by the model.

**Tech Stack:** Next.js 16, Prisma (`prisma migrate dev`), zod, next-intl, Vitest (unit + integration on real Postgres), OpenRouter strict `json_schema`.

**Spec:** `docs/superpowers/specs/2026-12-14-agent-writes-crm-design.md`. §9 and §10 override §5.1: there is no single `appointment` field. It is replaced by `appointmentDraft` + `appointmentConfirmed`, plus the callback phone.

## Global Constraints

- One model call per message; `max_tokens` stays 1500.
- Code checks everything the model writes before it is stored or sent; a malformed *extra* field is dropped and logged (field names only), and the reply still goes out. Only the existing core fields can make a turn FAILED.
- Nothing is written for `GUARD_BLOCKED` / `FAILED` turns, nor by the playground.
- The agent never overwrites a STAFF fact; facts `null` = skip, never delete.
- Never change a MANUAL pending appointment request; one PENDING request per customer.
- The agent never says an appointment is confirmed, never offers a slot, never says *when* the team confirms (code appends that line).
- No clinic facts; the handoff summary lives only on the conversation (`handoffSummary`), cut to 300, in the business default language.
- `callbackPhone` is E.164, typed by the customer (never transcript-only, never invented), is not a contact identity, and never appears in logs or activity data (`expectNoPii`).
- Activity data: ids, statuses, keys, booleans only. Logs: ids, outcome, field names only.
- Arabic in Gulf tone, digits always Latin; every UI string in `ar.json` + `en.json`; logical classes only.
- Existing tests keep passing (unit 413, integration 493 at branch start); TDD for every new behaviour. Never run integration tests while the full suite runs (shared DB).
- Schema changes only via `npx prisma migrate dev`; after `prisma generate` the owner restarts `npm run dev`.

## Review Focus

1. **Phone typed in Arabic-Indic digits or with spaces** ("٠٥٠ ١٢٣ ٤٥٦٧"): must match the model's "0501234567" as the same E.164 number. Task 2 tests it.
2. **The model sets `appointmentDraft` and `appointmentConfirmed` in the same reply** (free model sloppiness): only a draft stored on an *earlier* read-back counts. The new draft is ignored, and with no earlier draft nothing is recorded. Task 7 tests it.
3. **A second "yes" after the request is recorded** ("تمام شكراً" with `appointmentConfirmed: true` again): no duplicate, no "couldn't record" handoff. It is ignored because an AGENT pending request exists. Task 7 tests it.
4. **Budget said only in a voice note** ("ميزانيتي ستين ألف" transcribed as "60 ألف"): accepted, because transcripts count as the customer's words for facts. Task 6 tests it.
5. **Customer whose only lead is CONVERTED**: a new lead is opened for the new facts, and the converted lead stays untouched. Task 3 tests it.

---

### Task 0: Schema and staff clearing of the handoff summary

**Files:**
- Modify: `prisma/schema.prisma`, new migration `agent_writes_crm`
- Modify: `src/modules/messaging/staff.ts`
- Test: `tests/integration/agent-staff.test.ts`

**Interfaces:**
- Produces: `Conversation.handoffSummary String?`, `Conversation.appointmentDraft Json?` (shape `AppointmentDraft`, Task 7), `AppointmentRequest.windowExpired Boolean @default(false)`, `AppointmentRequest.callbackPhone String?`; `AgentState.handoffSummary: string | null`.

- [ ] **Step 1: Write failing tests** in `agent-staff.test.ts`:
  - `"staff reply clears handoffSummary"`: set `needsHuman: true, handoffSummary: "يبغى موعد"` on a conversation (through `scopedDb`), call the staff send → row `handoffSummary === null`.
  - `"resume clears handoffSummary"`: same with `resumeAgent`.
  - `"agent state carries the summary only while needsHuman"`: the staff conversation view's `agent.handoffSummary === "يبغى موعد"` when `needsHuman`, `null` when `needsHuman` is false but the column is set.
- [ ] **Step 2:** `npx vitest run tests/integration/agent-staff.test.ts`. Expected: FAIL (column / field missing).
- [ ] **Step 3:** Add the four columns. Run `npx prisma migrate dev --name agent_writes_crm` and check that the generated SQL only adds columns (it must not touch the hand-edited composite FKs; `crm-schema.test.ts` guards this). In `staff.ts`: add `handoffSummary: null` to both clearing `updateMany`s (staff send, `resumeAgent`); add `handoffSummary` to `AGENT_STATE_SELECT`; `agentStateOf` returns `handoffSummary: c.needsHuman ? c.handoffSummary : null`.
- [ ] **Step 4:** `npm run db:test:prepare`, then run the test file. Expected: PASS. `npm run typecheck`.
- [ ] **Step 5: Commit** `feat: schema for agent CRM writes; staff clears the handoff summary`

---

### Task 1: Template-dependent reply format and the extras parser

**Files:**
- Create: `src/modules/agent/extras.ts`
- Modify: `src/modules/agent/model.ts`, `src/modules/agent/compose.ts` (pass the schema only)
- Test: `tests/unit/agent-extras.test.ts`, `tests/unit/agent-model.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type AppointmentDraftInput = { service: string; preferredTime: string; phone: string | null };
  export type AgentExtras = {
    appointmentDraft?: AppointmentDraftInput;   // CLINIC only
    appointmentConfirmed?: true;                // CLINIC only
    facts?: Record<string, string | number>;    // GENERAL / REAL_ESTATE; nulls removed
    summary?: string;                           // trimmed, cut to 300
  };
  export function agentReplyJsonSchema(template: WorkspaceTemplate): Record<string, unknown>;
  export function parseExtras(raw: unknown, template: WorkspaceTemplate): { extras: AgentExtras; dropped: string[] };
  // model.ts
  export type ModelClient = { generate(messages: ChatMessage[], schema: Record<string, unknown>): Promise<ModelResult> };
  ```
  `AGENT_REPLY_JSON_SCHEMA` is removed (it becomes the common part inside `extras.ts`).

- [ ] **Step 1: Write failing tests** (`agent-extras.test.ts`):
  - `agentReplyJsonSchema("CLINIC")`: `required` = the 5 core fields + `summary`, `appointmentDraft`, `appointmentConfirmed`; there is no `facts`. `appointmentDraft` is `anyOf: [{object service/preferredTime/phone, all required, phone ["string","null"], additionalProperties false}, {type:"null"}]`. `appointmentConfirmed` is `{type:"boolean"}`.
  - `agentReplyJsonSchema("REAL_ESTATE")`: `facts.required` = exactly `["propertyType","dealType","area","budget","timeline"]`. `budget.type` is `["number","null"]`. `propertyType.enum` is the 5 choices + `null`. It has no appointment keys. Every object in the schema has `additionalProperties: false` (walk the tree).
  - `agentReplyJsonSchema("GENERAL")`: facts `need`, `preferredTime` (string|null).
  - `parseExtras`, CLINIC: a valid draft → `extras.appointmentDraft` equal to it; `service` of 121 chars → `dropped` contains `"appointmentDraft"` and the other extras are kept; `appointmentConfirmed: false` → absent; `facts` present in raw → ignored, not dropped.
  - `parseExtras`, REAL_ESTATE: `{ budget: -5, area: "الملقا", dealType: "lease", propertyType: null }` → `facts` `{ area: "الملقا" }`, `dropped` `["facts.budget","facts.dealType"]`; `appointmentConfirmed: true` → ignored.
  - `summary`: `""` or `null` → absent, not dropped; 350 chars → cut to 300; `42` → dropped `["summary"]`.
  - `parseExtras(null, …)` → `{ extras: {}, dropped: [] }`.
  - `agent-model.test.ts`: `openRouterModel(...).generate(messages, schema)` sends `response_format.json_schema.schema` equal to the given object (update existing tests to pass a schema).
- [ ] **Step 2:** `npx vitest run tests/unit/agent-extras.test.ts tests/unit/agent-model.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `extras.ts`. Fact value schemas come from `TEMPLATES[template].fields`, reusing the rules of `factsInputSchema` (text 1–200, money ≥ 0, choice enum), parsed **per key** so one bad fact drops only itself. Draft strings: trimmed, 1–120 chars; `phone` is a string ≤ 30 chars or null. CLINIC ignores facts; the others ignore appointment keys. In `model.ts`, `generate` takes the schema. `compose.ts` passes `agentReplyJsonSchema(context.workspace.template)`.
- [ ] **Step 4:** Run the two files again, then `npx vitest run tests/unit` and `npm run typecheck`. Expected: PASS (the `fakeModel` helper ignores the second argument).
- [ ] **Step 5: Commit** `feat: agent reply format per template with checked extra fields`

---

### Task 2: Customer amounts and phones

**Files:**
- Create: `src/modules/agent/customer-numbers.ts`
- Test: `tests/unit/agent-customer-numbers.test.ts`

**Interfaces:**
- Produces:
  ```ts
  /** Amounts the customer wrote or said: plain numbers and number × multiplier word. Rounded to 2 decimals. */
  export function customerAmounts(texts: string[]): Set<number>;
  /** E.164 phones found in the texts (runs of digits/spaces/dashes, optional +), via normalizePhone. */
  export function phonesIn(texts: string[], country: string): Set<string>;
  ```
- Consumes: `asciiDigits` from `crm/fold.ts`, `normalizePhone` from `crm/normalize.ts`.

- [ ] **Step 1: Write failing tests:**
  - `customerAmounts(["ميزانيتي 800 ألف"])` has `800000` and `800`. `"1.5 مليون"` → `1500000`. `"800k"` and `"800K"` → `800000`. `"٨٠٠ الف"` → `800000`. `"2 ملايين"` → `2000000`. `"1,200,000"` → `1200000`. `"3 million"` and `"3m"` → `3000000`. `"60 آلاف"` → `60000`.
  - `phonesIn(["رقمي 0501234567"], "SA")` → `{"+966501234567"}`. `["٠٥٠ ١٢٣ ٤٥٦٧"]` → same. `["+971 50 123 4567"]` → `{"+971501234567"}`. `["عندي 3 أطفال وأبي موعد 5"]` → empty.
- [ ] **Step 2:** Run the test. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement. Multipliers: `ألف|الف|آلاف|الاف` ×1 000; `مليون|ملايين` and `million|m|M` ×1 000 000; `k|K` ×1 000. The word may follow the number with or without a space; Latin letters need a word boundary after them.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat: read customer amounts and phone numbers for agent facts`

---

### Task 3: In-transaction CRM writes for the agent

**Files:**
- Modify: `src/modules/crm/leads.ts`, `src/modules/crm/appointments.ts`
- Create: `src/modules/crm/lead-title.ts`
- Modify: `src/shared/i18n/messages/{ar,en}.json` (keys `leadTitle.buy` "للبيع"/"for sale", `leadTitle.rent` "للإيجار"/"for rent", `leadTitle.fallback` "اهتمام جديد"/"New interest", placed next to `facts`)
- Test: `tests/integration/agent-crm-writes.test.ts`, `tests/unit/lead-title.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // leads.ts — updateLeadDetails now resolves the member, then calls this; lockLead takes workspaceId
  export async function applyLeadDetailsInTx(
    tx: Tx, workspaceId: string, leadId: string,
    updates: Record<string, string | number | null | undefined>,
    source: FactSource, actor: { type: "USER"; id: string } | { type: "AI" }, memberId?: string,
  ): Promise<string[]>; // changed keys
  export async function openLeadForAgentInTx(
    tx: Tx, input: { workspaceId: string; contactId: string; title: string },
  ): Promise<{ leadId: string; opened: boolean }>;
  // lead-title.ts (pure)
  export function agentLeadTitle(template: WorkspaceTemplate, facts: Record<string, string | number>, locale: Locale): string;
  // appointments.ts
  export async function recordAgentAppointmentInTx(tx: Tx, input: {
    workspaceId: string; contactId: string; service: string; preferredTimeText: string;
    callbackPhone: string | null; windowExpired: boolean;
  }): Promise<{ kind: "created" | "updated"; appointmentId: string } | { kind: "manual_pending" }>;
  ```

- [ ] **Step 1: Write failing tests.**
  `lead-title.test.ts`:
  - REAL_ESTATE `{propertyType:"apartment", dealType:"rent", area:"الملقا"}`, `ar` → `"شقة للإيجار – الملقا"`.
  - Only `{area:"الملقا"}` → `"الملقا"`.
  - `{}` → `"اهتمام جديد"`; `en` → `"New interest"`.
  - GENERAL `need` of 80 chars → its first 60 chars.

  `agent-crm-writes.test.ts` (set up like `appointments.test.ts`; call the functions inside `scopedDb({workspaceId}).$transaction`):
  - `applyLeadDetailsInTx` with AGENT source over a STAFF `area` → `area` unchanged; returns only the other keys; activity `DETAILS_UPDATED` actor AI.
  - AGENT over an AGENT value → replaced, `ref` stored.
  - `openLeadForAgentInTx` with no lead → `opened: true`, currency from country, activity `LEAD_OPENED` actor AI. With an open lead → same id, `opened: false`, no activity. With only a CONVERTED lead → a new lead, and the converted one is unchanged (Review Focus 5).
  - `openLeadForAgentInTx` racing with an open lead inserted by another transaction (insert one first, then call) → returns the existing id and does not throw.
  - `recordAgentAppointmentInTx`: none pending → `created`, `source AGENT`, `leadId` = the open lead's id if any, activity `{appointmentId}`. AGENT pending → `updated`, still 1 PENDING row, activity `{appointmentId, changed: true}`. A `callbackPhone: null` update keeps the stored phone. MANUAL pending → `manual_pending` and the row is unchanged.
  - `expectNoPii(activities, ["+966501234567", "تنظيف"])`.
- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `openLeadForAgentInTx` must not raise P2002 inside the turn's transaction: that error would abort the whole transaction and lose the reply. Use one statement:
    ```sql
    INSERT INTO "lead" ("id","workspaceId","contactId","title","currency","updatedAt")
    VALUES (${randomUUID()}, ${workspaceId}, ${contactId}, ${title}, ${currency}, now())
    ON CONFLICT ("workspaceId","contactId") WHERE "status" IN ('NEW','QUALIFIED') DO NOTHING
    RETURNING "id"
    ```
    No row returned → read the open lead.
  - `recordAgentAppointmentInTx` first locks the contact row (`SELECT id FROM "contact" WHERE id=… AND "workspaceId"=… FOR UPDATE`), so two agent turns for the same customer cannot both create. If `ActivityData` does not allow booleans, widen it to allow them.
  - `updateLeadDetails` keeps its behaviour (its existing tests pass unchanged).
- [ ] **Step 4:** Run both files, then `tests/integration/leads.test.ts` and `tests/integration/appointments.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: in-transaction lead and appointment writes for the agent`

---

### Task 4: Customer context in the prompt and the new rules

**Files:**
- Create: `src/modules/agent/customer.ts`
- Modify: `src/modules/agent/prompt.ts`
- Test: `tests/unit/agent-prompt.test.ts` (update snapshots intentionally), `tests/integration/agent-customer-context.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CustomerContext = {
    knownFacts: Record<string, string | number>; // the open lead's facts, any source; {} if none
    appointments?: Array<{                       // CLINIC only: PENDING + upcoming CONFIRMED
      service: string; preferredTime: string; status: "PENDING" | "CONFIRMED";
      enteredBy: "team" | "assistant"; confirmedFor?: string; // "YYYY-MM-DD HH:mm" in the workspace zone
    }>;
    needsPhone?: boolean; // CLINIC only: the contact has no PHONE and no WHATSAPP_USER identity
  };
  export async function loadCustomerContext(tx: Tx, input: { contactId: string; template: WorkspaceTemplate; timeZone: string; now: Date }): Promise<CustomerContext>;
  // prompt.ts
  PromptInput.customer?: CustomerContext   // shown in <business> under "customer" only when given
  ```

- [ ] **Step 1: Write failing tests.**
  Prompt (unit):
  - CLINIC rules mention `appointmentDraft` and `appointmentConfirmed`, say never to confirm or offer a time, say to read back again if the customer changed anything or asked something else after the read-back, and say that a pending request entered by the assistant is changed with a new read-back → yes, while cancelling or changing a confirmed request, or one entered by the team, is a HANDOFF `CUSTOMER_REQUEST`.
  - With `needsPhone: true`, the rules ask for a mobile number before the read-back and include it in the read-back. With `false` or absent, that rule is missing.
  - REAL_ESTATE: a rule allowing at most ONE question about a missing fact per reply, never repeating one already asked, never in HANDOFF/UNKNOWN replies.
  - GENERAL + REAL_ESTATE: a rule to fill `facts` only with what the customer said; budget as a plain number; never repeat the budget back in `reply`. CLINIC: no facts rule.
  - All templates: a rule requiring `summary` on HANDOFF in the business default language (named) and `null` otherwise; for clinics, no diagnosis in it.
  - `customer` given → the data block has `"customer"` with `knownFacts`; a fact containing `</business>` is escaped (`<`). Not given → no `"customer"` key.
  Loader (integration):
  - Only the open lead's facts (a CONVERTED lead's are excluded).
  - CLINIC: pending + upcoming confirmed are listed, past confirmed and declined are not. `confirmedFor` is in the workspace zone (e.g. `Asia/Riyadh` 06:00Z → `"… 09:00"`). `enteredBy` follows the source.
  - A Web Chat visitor has `needsPhone: true`; a WhatsApp contact (PHONE or WHATSAPP_USER) has `false`.
  - A non-clinic has neither `appointments` nor `needsPhone`.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Implement. Write the exact wording yourself (spec §5.2, §9.1, §9.2, §10), in the style of the existing rules. Keep the existing rules unchanged.
- [ ] **Step 4:** Run, review the snapshot diff (only the new rules and the customer key), `npx vitest run -u` for that file only, then rerun. Expected: PASS.
- [ ] **Step 5: Commit** `feat: agent prompt knows the customer's facts and appointments`

---

### Task 5: Compose returns extras; the code-written appointment lines

**Files:**
- Modify: `src/modules/agent/compose.ts`, `src/modules/agent/closed.ts`, `src/modules/agent/replies.ts`
- Modify: `src/shared/i18n/messages/{ar,en}.json` under `agentReplies`
- Test: `tests/unit/agent-closed.test.ts`, `tests/integration/agent-turn.test.ts` (one compose case)

**Interfaces:**
- Produces:
  ```ts
  // compose.ts
  ComposeResult.extras: AgentExtras;   // {} unless outcome is ANSWERED/UNKNOWN/HANDOFF
  ComposeResult.droppedExtras: string[];
  // AgentContext gains `customer?: CustomerContext` (passed through to the prompt)
  // closed.ts
  export function windowExpiresFirst(next: Date | null, windowEndsAt: Date | null): boolean; // closedText uses it too
  export function appointmentLine(input: { schedule: Schedule; now: Date; locale: Locale; windowEndsAt: Date | null }): { text: string; windowExpired: boolean };
  // replies.ts
  export function appointmentCopy(locale: Locale): { open: string; closed: string; expired: string; notRecorded: string };
  export function summaryText(locale: Locale, key: "changeManual" | "notRecorded"): string;
  ```
  Copy (ar / en):
  - `appointment.open`: "والفريق بيتواصل معك لتأكيد الموعد." / "The team will contact you to confirm."
  - `appointment.closed`: "والفريق بيتواصل معك لتأكيد الموعد {when}." / "The team will contact you {when} to confirm."
  - `appointment.expired`: "إذا ما وصلك تأكيد، راسلنا {when}." / "If you don't get a confirmation, message us {when}."
  - `appointment.notRecorded`: "ما قدرت أسجل الطلب، الفريق بيتواصل معك." / "I couldn't record the request; the team will contact you."
  - `summary.changeManual`: "يبغى يعدّل طلب موعد." / "Wants to change an appointment request."
  - `summary.notRecorded`: "طلب موعد وما اكتمل تسجيله." / "Asked for an appointment; it could not be recorded."

- [ ] **Step 1: Write failing tests** (`agent-closed.test.ts`):
  - Open now → `appointment.open`, `windowExpired: false`.
  - Saturday 23:00 Riyadh, opening Sunday 09:00 → text contains `"بكرة الساعة 9:00 صباحاً"`.
  - The last 30 minutes before closing → the closed variant.
  - WhatsApp `windowEndsAt` earlier than next opening + 1 h → the expired text, `windowExpired: true`.
  - Web Chat (`null`) → never expired.
  - English locale.
  - Existing `closedText` tests unchanged.

  `agent-turn.test.ts`: a fake reply with extras and an invalid `facts.dealType` → the run is ANSWERED (the turn does not fail).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement: `composeReply` calls `parseExtras(generated.json, template)` only when `checkReply` is ok. `appointmentLine` uses `isClosedForCustomer`, `nextOpening`, `formatWhen`.
- [ ] **Step 4:** Run, plus `tests/unit/i18n.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: compose returns checked extras; code-written appointment lines`

---

### Task 6: Turn writes facts and the handoff summary

**Files:**
- Create: `src/modules/agent/record.ts`
- Modify: `src/modules/agent/turn.ts`
- Test: `tests/integration/agent-turn-crm.test.ts`

**Interfaces:**
- Consumes: `parseExtras` output (Task 1), `customerAmounts` (Task 2), `openLeadForAgentInTx`, `applyLeadDetailsInTx`, `agentLeadTitle` (Task 3), `loadCustomerContext` (Task 4).
- Produces:
  ```ts
  export async function recordFactsInTx(tx: Tx, input: {
    workspaceId: string; contactId: string; template: WorkspaceTemplate; locale: Locale; runId: string;
    facts: Record<string, string | number>; customerTexts: string[]; // typed + transcripts
  }): Promise<void>;
  ```

- [ ] **Step 1: Write failing tests** (`fakeModel` returns core + extras; REAL_ESTATE unless stated):
  - "أبي شقة للإيجار في الملقا ميزانيتي 60 ألف", model facts `{propertyType:"apartment", dealType:"rent", area:"الملقا", budget:60000, timeline:null}` → an open lead titled `"شقة للإيجار – الملقا"`, 4 facts with `source AGENT, ref = runId`, activities `LEAD_OPENED` + `DETAILS_UPDATED` (actor AI).
  - Model `budget: 70000` that the customer never said → no budget; the other facts are stored.
  - A STAFF `area` is kept.
  - Budget said only in a voice-note transcript ("60 ألف") → stored (Review Focus 4; use the media helpers as in existing transcript tests).
  - A `GUARD_BLOCKED` turn carrying facts → no lead.
  - A CLINIC whose model sends `facts` → no lead.
  - GENERAL `need` → lead title = need cut to 60.
  - HANDOFF with `summary` → `conversation.handoffSummary` set (cut 300). ANSWERED with a summary → not stored. A closed-hours HANDOFF → the closed text is sent and the summary stored. A NON_TEXT handoff → no summary.
  - `expectNoPii(activities, ["الملقا"])`.
- [ ] **Step 2:** `npx vitest run tests/integration/agent-turn-crm.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `turn.ts`: select `contactId` with the conversation, load `loadCustomerContext` alongside `loadAgentContext`, and pass `customer` in the context. Inside the locked transaction, after the reply is appended and only for ANSWERED/UNKNOWN/HANDOFF:
  - call `recordFactsInTx` when `extras.facts` is non-empty and the template has facts (not CLINIC);
  - for a model HANDOFF, write `handoffSummary` in the same `updateMany` as the flag.

  `recordFactsInTx` drops money facts not in `customerAmounts(customerTexts)`. With nothing left it returns without opening a lead; otherwise it calls `openLeadForAgentInTx` (title from all facts known after this turn), then `applyLeadDetailsInTx` with `{type:"AGENT", ref: runId}` and actor AI. Log `droppedExtras` (names only) in the existing "agent turn" log line.
- [ ] **Step 4:** Run the file, then `tests/integration/agent-turn.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the agent records customer facts and a handoff summary`

---

### Task 7: Turn records appointment requests (draft → confirm)

**Files:**
- Modify: `src/modules/agent/record.ts`, `src/modules/agent/turn.ts`
- Test: `tests/integration/agent-turn-crm.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type AppointmentDraft = { service: string; preferredTime: string; phone: string | null; messageId: string }; // conversation.appointmentDraft
  export type AppointmentDecision =
    | { kind: "none" }
    | { kind: "recorded"; windowExpired: boolean }
    | { kind: "not_recorded"; summary: "changeManual" | "notRecorded" };
  export async function decideAppointmentInTx(tx: Tx, input: {
    workspaceId: string; contactId: string; conversationId: string; triggerSeq: number;
    draft: AppointmentDraft | null; confirmed: boolean; windowExpired: boolean;
  }): Promise<AppointmentDecision>;
  ```
- Consumes: `recordAgentAppointmentInTx` (Task 3), `appointmentLine`, `appointmentCopy`, `summaryText` (Task 5), `phonesIn` (Task 2).

**Rules (spec §9.1, §9.2, §9.6, §10).** All under the conversation lock, CLINIC only, outcome ANSWERED/UNKNOWN/HANDOFF. Add `appointmentDraft` to the locked `SELECT`.
1. `confirmed`: the draft is valid when the latest message before the trigger with sender AI or USER is the AI message `draft.messageId`.
   - Valid → `recordAgentAppointmentInTx`: `manual_pending` → `not_recorded/changeManual`; otherwise `recorded`.
   - Invalid → an AGENT PENDING request for the contact → `none` (a second "yes"; Review Focus 3); a MANUAL one → `not_recorded/changeManual`; neither → `not_recorded/notRecorded`.
   - The draft is cleared either way. A draft sent in the same reply is ignored (Review Focus 2).
2. Not confirmed, outcome ANSWERED, and `extras.appointmentDraft` present → store it **after** appending the reply (`messageId` = the appended AI message). When `customer.needsPhone`, store it only if `phone` normalizes and is in `phonesIn(typed customer texts, country)`, saved as E.164; otherwise store nothing.
3. Any other turn → clear a stored draft.

**Effects:**
- `recorded` + ANSWERED: the reply = model text + `"\n"` + `appointmentLine(...).text`. The request's `windowExpired` comes from the same call. Neither `closedNoticeUntil` nor `needsHuman` is set.
- `recorded` + UNKNOWN/HANDOFF: today's reply rules, no line.
- `not_recorded`: the reply is replaced. When closed it is `closedText("handoff")`, otherwise `appointment.notRecorded`. The turn flags `CUSTOMER_REQUEST` with pause, writes `handoffSummary = summaryText(defaultLocale, …)`, and the run outcome is `HANDOFF`.

- [ ] **Step 1: Write failing tests** (CLINIC; a WhatsApp contact unless stated):
  - The read-back turn with a draft → `appointmentDraft.messageId` = the AI reply's id; no request.
  - The next turn "إيه" with `appointmentConfirmed` → 1 PENDING AGENT request with the service and time; the reply ends with `appointment.open`; the draft is null; the conversation is neither needsHuman nor paused; activity `APPOINTMENT_REQUESTED` actor AI.
  - Confirmed with no draft → the reply is `appointment.notRecorded`, needsHuman `CUSTOMER_REQUEST` + paused, `handoffSummary` = `summary.notRecorded`, run `HANDOFF`, no request.
  - A staff message between the read-back and "yes" → not recorded.
  - Draft and confirmed in one reply with no earlier draft → not recorded (RF 2).
  - A second "yes" after recording → still 1 request, no handoff, no line (RF 3).
  - Change the time with a new read-back and yes → the same request, updated; 1 PENDING; activity `changed: true`.
  - A MANUAL pending request, then read-back and yes → unchanged; `summary.changeManual`.
  - Draft on one turn, then the customer asks something else (no extras) → the draft is cleared.
  - Web Chat visitor: draft without a phone → not stored. A phone the customer typed as "٠٥٠ ١٢٣ ٤٥٦٧", with the model giving "0501234567" → stored as `+966501234567`, and after confirming `callbackPhone` = it. A phone the customer never typed → not stored.
  - Closed (Web Chat, Saturday 23:00, opening Sunday 09:00) → the line contains "بكرة"; `closedNoticeUntil` stays null; not needsHuman.
  - WhatsApp over a closed weekend where the window ends before opening + 1 h → the expired line; `windowExpired: true`.
  - Confirm with a HANDOFF MEDICAL outcome → the request is recorded; the reply is the handoff text + emergency line, with no appointment line.
  - A GENERAL workspace whose model sends `appointmentConfirmed` → nothing.
  - `expectNoPii(activities, ["+966501234567", "تنظيف"])`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement as above. Keep `turn.ts` readable: one call to `decideAppointmentInTx` before the append, and one draft store or clear after it.
- [ ] **Step 4:** Run the file, then `tests/integration/agent-turn.test.ts`, `tests/integration/whatsapp-inbound.test.ts`, `tests/integration/sweep.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the agent records clinic appointment requests after a checked yes`

---

### Task 8: Playground shows what would be recorded

**Files:**
- Modify: `src/modules/agent/playground.ts`, `src/app/(app)/settings/agent/playground.tsx`, `{ar,en}.json`
- Test: `tests/integration/agent-catalog.test.ts` (or wherever `tryAgent` is tested; grep for it)

**Interfaces:**
- Produces:
  ```ts
  TryAgentResult.wouldRecord?: {
    appointmentDraft?: AppointmentDraftInput; appointmentConfirmed?: true;
    facts?: Record<string, string | number>; summary?: string;
  }; // only for ANSWERED/UNKNOWN/HANDOFF with something to show
  ```
  The playground passes `customer: { knownFacts: {}, ...(CLINIC ? { appointments: [], needsPhone: true } : {}) }` (it behaves like a new website visitor). Money facts are filtered with `customerAmounts` over the playground's customer messages, like the live turn.

- [ ] **Step 1: Write failing tests:**
  - REAL_ESTATE: `tryAgent` with facts → `wouldRecord.facts` returned; lead count stays 0.
  - CLINIC confirm → `wouldRecord.appointmentConfirmed`; appointment count stays 0.
  - HANDOFF → `wouldRecord.summary`.
  - GUARD_BLOCKED → no `wouldRecord`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. In the UI, add a small muted box under the agent's reply: "سيسجّل المساعد:" followed by the facts (labels from `facts.*`, choices from `facts.choices.*`), the request (service · time · phone), and the summary. In the closed preview the text is the closed one, but the box still shows the would-be records.
- [ ] **Step 4:** Run, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: playground shows what the agent would record`

---

### Task 9: Screens: summary in the banner, expired chip and phone on requests

**Files:**
- Modify: `src/shared/ui/chat/conversation-pane.tsx`, `src/modules/crm/appointments.ts` (`AppointmentItem`, list query), `src/app/(app)/appointments/pending-card.tsx`, `{ar,en}.json`
- Test: `tests/integration/appointments.test.ts`, new `tests/unit/agent-crm-screens.test.tsx` (render helper as in `out-of-hours-screens.test.tsx`)

**Interfaces:**
- Produces: `AppointmentItem.windowExpired: boolean`, `callbackPhone: string | null`, `contactPhone: string | null` (the contact's PHONE identity, latest `lastUsedAt` first, then latest `createdAt`).
  New keys:
  - `conversation.handoffSummary` "ملخص المساعد:" / "Assistant's summary:"
  - `appointments.windowExpired` "انتهت المهلة" / "Window expired"
  - `appointments.noPhone` "لا يوجد رقم" / "No number"
  - `appointments.call` "اتصال" / "Call"

- [ ] **Step 1: Write failing tests:**
  - `listAppointmentRequests` returns `callbackPhone` and `contactPhone` (both set; and a visitor with neither → nulls).
  - Pane: `needsHuman` + `handoffSummary` → renders "ملخص المساعد:" and the text inside `<bdi>`; no summary → none.
  - PendingCard: `windowExpired` → the chip; `callbackPhone` → `href="tel:+966501234567"` (preferred over `contactPhone`); neither → "لا يوجد رقم".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Put the summary under the reason line, wrapping on mobile. Show the phone with `dir="ltr"` inside `<bdi>`; put the chip next to the origin line in attention colours (existing tokens).
- [ ] **Step 4:** Run, then `npx vitest run tests/unit`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: handoff summary in the banner; expired chip and call link on requests`

---

### Task 10: Docs, full suite, acceptance with the owner

**Files:**
- Modify: `CLAUDE.md` (Agent bullet: extras per template, draft → confirm checked by code, facts provenance and amount check, summary lifecycle, callbackPhone not an identity), spec status line.

- [ ] **Step 1:** Update the docs and commit `docs: agent writes to the CRM`.
- [ ] **Step 2:** Full suite in the background: `npm test`. Expected: all pass (count it: 413 + 493 + new). Then `npm run typecheck && npm run lint && npm run build`.
- [ ] **Step 3: Real-model smoke check (owner's free key).** Run `.superpowers/tools/inbox/real-model.ts` (adapt it to pass `agentReplyJsonSchema`) once per template. Expected: no `http 400` (the provider accepts the `anyOf` nullable object) and parseable JSON. If the provider rejects `anyOf`, flatten `appointmentDraft` into three nullable top-level strings and record that ruling.
- [ ] **Step 4: Acceptance with the owner** (spec §7, dev workspaces, `npm run dev` restarted after `prisma generate`):
  - Clinic Web Chat: ask → the number is requested → read-back → yes → the request appears on /appointments with the assistant icon and the phone.
  - Change the time → the same request is updated. A second yes → no duplicate.
  - At night → the next-opening line.
  - WhatsApp over a closed weekend → the honest line + "انتهت المهلة".
  - Real estate: one question per reply, never repeated; facts on the customer page marked as from the assistant; a staff-edited fact is not overwritten; an invented budget is dropped.
  - Handoff in all three templates → the summary appears in the banner and is gone after staff resolve it.
  - The playground shows the would-be records.
  - Read every agent reply: none says the appointment is confirmed or names a time.
- [ ] **Step 5:** Final review on the whole branch (fresh reviewer), fix, commit; then ask the owner about push / PR.
