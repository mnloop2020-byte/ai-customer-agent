# The agent writes to the CRM: design

Date: 2026-12-14 · **Approved by the owner 2026-12-14** · **Implemented on `feat/agent-crm` (Tasks 0–9, 2026-12-18); acceptance pending** · Branch: `feat/agent-crm` (from `feat/sign-in-design` 1c00b35, because the inbox banner it touches was redesigned there) · Roadmap step 3

## 1. Intent

Today the agent answers customers but leaves no trace in the CRM. Staff re-read whole conversations to learn
what the customer wanted, and the Instagram teaser already promises "ويسجل طلبات المواعيد لفريقك", which the
product cannot do yet (a known launch gap). This part makes the agent record three things:

1. **Appointment requests** (clinics): the agent collects the service and the preferred time, reads them
   back, and records a request after the customer says yes. Staff confirm or decline it, as today.
2. **Customer facts** ("what we know"): real estate gets the agent asking gently for the five facts; the
   general template records its two facts when the customer says them.
3. **Handoff summary**: on every handoff the agent writes two lines for the staff member who picks it up.

Success: a clinic receptionist opens the appointments page in the morning and finds requests the agent
recorded overnight, each with service and preferred time; a real-estate agent opens a handed-off customer and
sees type, deal, area, budget and timeline without reading the chat; any handoff banner says in two lines
what the customer wants.

## 2. Goals, non-goals, anti-goals

Goals: the three records above, on Web Chat and WhatsApp, inside and outside opening hours, with the same
safety level as today's replies (code checks everything the model writes before it is stored or sent).

Non-goals (now): the agent booking or confirming a real slot or a calendar; the agent cancelling or moving a
confirmed appointment; lead temperature, deal tracking, lead status changes (5b / backlog); medical facts;
a morning summary; push alerts for new appointment requests (see §9, owner question); new Home statistics.

Anti-goals (failure even if it "works"):
- The agent tells a customer an appointment is confirmed, or names a time the team will see them.
- A request is recorded that the customer never agreed to.
- The agent overwrites what a staff member typed.
- The agent interrogates customers (several questions per message, repeating an ignored question).
- An invented number (budget, price) is stored as if the customer said it.
- Health details leave the conversation (no clinic facts, summary stays on the conversation).

## 3. Owner decisions (2026-12-14)

- **After recording an appointment the agent keeps answering (option أ)**; the conversation is NOT handed off
  or paused. The request shows on the appointments page and in Home's "ينتظرك الآن".
- **Outside hours** the same rules as Part 4c apply to appointments:
  1. open → the customer hears the request is recorded and the team will contact them to confirm;
  2. closed → the code writes when the team will confirm: the next opening ("بكرة الأحد من الساعة 9 الصباح");
  3. WhatsApp, next opening after the 24 h window closes → recorded as usual, the customer is told honestly
     "if you don't get a confirmation, message us <next opening>" (no promise of a reply), and staff see the
     request marked "انتهت المهلة" so they know to call the customer instead;
  4. the agent only goes silent where it already does (customer asked for a person, medical, complaint).
- **Real estate: the agent asks gently** for missing facts.
- **Handoff summary** as proposed: only on handoff, stored on the conversation only, written in the business's
  language.
- **Approach 1** (§4).

## 4. Approaches

1. **Extend the agent's single structured reply (chosen).** Three more fields in the JSON the model already
   returns each turn; code validates each one and writes it in the same transaction as the reply. One model
   call per message, about 20–50 more output tokens, builds on the tested CRM functions. Risk: more work for
   the model in one reply; the code checks keep mistakes from reaching the CRM or the customer.
2. **A second extraction call after the reply.** Simpler reply, but double cost and latency, two failure
   points, and the agent would say "recorded" before anything is recorded.
3. **Tool calling.** Ruled out earlier (2026-12-13): cheap/free models are weak at it and it does not fit the
   strict `json_schema` reply format.

## 5. Design

### 5.1 Reply format (model.ts, guard.ts)

The JSON schema becomes a function of the workspace template (`agentReplyJsonSchema(template)`), because the
facts object has different keys per template and strict mode needs every key listed. New fields, all required
by the schema and nullable:

| field | type | when filled |
|---|---|---|
| `appointment` | `{ service: string, preferredTime: string } \| null` | CLINIC only: the turn where the customer agreed to the read-back. Other templates: schema has it fixed to `null` (or omitted; builder's call). |
| `facts` | object with the template's fact keys, each value or `null` | any value the customer stated or confirmed in this conversation; `null` = not mentioned. CLINIC: no facts (field null / omitted). |
| `summary` | `string \| null` | required (non-empty) when `outcome` is `HANDOFF`; `null` otherwise. |

`agentReplySchema` (zod) re-checks: service/preferredTime 1–120 chars; facts through `factsInputSchema(template)`
with `null` meaning "skip" (never "delete"); summary 1–300 chars. A malformed *extra* field does not fail the
turn: the field is dropped and logged (ids only) and the reply still goes out. Only the existing fields can make
a turn FAILED.

### 5.2 Prompt (prompt.ts)

New data in the `<business>` block (escaped as today), under a `customer` key, only what is relevant:
- `knownFacts`: the open lead's current facts (any source), so the agent does not ask again;
- CLINIC: `appointments`: this customer's pending requests and upcoming confirmed ones (service, preferred
  time text, status, confirmed time in the workspace zone).

New rules, per template:
- **CLINIC:** when the customer wants an appointment, ask for whatever is missing of service and preferred
  day/time (one question at a time), then read both back and ask for agreement. Only in the reply that follows
  an explicit yes set `appointment`. Say it is a request the team will confirm; never say it is confirmed,
  never offer or promise a specific slot, and never say *when* the team will confirm (the system adds that).
  If the customer already has a pending request and wants to change it, the same read-back → yes → `appointment`.
  If they want to cancel or change a *confirmed* appointment: HANDOFF with `CUSTOMER_REQUEST`.
- **REAL_ESTATE:** after answering the customer's message, you may ask ONE short question about one missing
  fact (`knownFacts` minus what the conversation already gave). Never more than one question per reply; never ask
  again something you already asked in this conversation; no question in a HANDOFF/UNKNOWN reply or when the
  customer is upset.
- **All templates with facts (GENERAL, REAL_ESTATE):** fill `facts` only with what the customer said or
  confirmed; never guess; budget as a plain number in the business currency.
- **All:** when `outcome` is `HANDOFF`, write `summary`: 1–2 sentences in the business's default language
  saying what the customer wants and anything staff need to continue (e.g. what was already answered). No
  diagnosis or medical advice; for MEDICAL only what they asked about, in their words' meaning.

### 5.3 Turn (turn.ts) — inside the existing locked transaction, after the guard

Order: everything below runs only when the result is `ANSWERED`, `UNKNOWN` or `HANDOFF` (not `GUARD_BLOCKED`
or `FAILED`: the customer does not see the model's words then). The playground never writes (§5.6).

**Facts.**
1. Drop `null` values. Budget (money facts) must appear among the numbers the customer typed or said (same
   number sets the guard builds; a transcript-only number is accepted — the agent already asked it back), else
   that fact is dropped.
2. Nothing left → done. Else find the contact's open lead (NEW/QUALIFIED); none → open one (activity
   `LEAD_OPENED`, actor AI) with a code-built title: REAL_ESTATE "<type> <للبيع/للإيجار> – <area>" from the known
   facts, GENERAL "<need>" cut to 60 chars, in the workspace default locale; falls back to a generic
   "اهتمام جديد" / "New interest". A unique-index conflict (another conversation opened one) → use that lead.
3. Write through an in-transaction variant of `updateLeadDetails` (refactor: the headers version calls it), source
   `{ type: "AGENT", ref: runId }`. Existing rules hold: STAFF values are never overwritten; activity
   `DETAILS_UPDATED` actor AI.

**Appointment** (CLINIC only; ignored otherwise):
1. The contact has a PENDING request → update its service and preferred time (whatever its source) and record
   `APPOINTMENT_REQUESTED` with `{ appointmentId, changed: true }`. No pending → create one, `source: AGENT`,
   linked to the open lead if any (no lead is opened for a clinic). One pending request per customer.
2. The customer-facing line about confirmation is code-written and appended to the model's reply
   (new texts in `replies.ts`/`closed.ts`, customer's language, same `formatWhen`):
   - open: "والفريق بيتواصل معك لتأكيد الموعد." / "The team will contact you to confirm.";
   - closed (incl. the last 30 min and holidays): "…لتأكيد الموعد {next opening}.";
   - WhatsApp and the window closes before next opening + 1 h (Part 4c rule): "إذا ما وصلك تأكيد، راسلنا
     {next opening}." and the request carries `windowExpired` (§5.4) so staff see "انتهت المهلة";
   - clinic emergency line: not added here (an appointment is not a closed notice).
   When the outcome is not ANSWERED (e.g. HANDOFF in the same message), the request is still recorded and the
   reply follows today's rules (closed text at night); the confirmation line is added only to ANSWERED replies.
3. Outside hours this does not set `closedNoticeUntil` or `needsHuman`: recording an appointment is not a flag.

**Summary.** On every HANDOFF that came from the model (not NON_TEXT, which has no model), store
`conversation.handoffSummary` (cut to 300). Cleared wherever `needsHuman` is cleared today (staff.ts ×2) and
replaced on the next handoff.

### 5.4 Schema

- `Conversation.handoffSummary String?`
- `AppointmentRequest.windowExpired Boolean @default(false)` — set when recorded under rule 3 of §3; shown as
  "انتهت المهلة"; the request card then shows the customer's phone so staff can call.
- No new activity types (`APPOINTMENT_REQUESTED` with `changed: true` covers updates).

### 5.5 Screens

- Inbox banner (conversation-pane): under the reason, "ملخص المساعد: …" when `handoffSummary` is set.
- Appointments page: the existing origin icon already shows AGENT; add the "انتهت المهلة" chip + phone.
- Customer page facts card: already shows AGENT vs STAFF facts; nothing new expected (verify in browser).
- Home: pending appointments already counted; nothing new.

### 5.6 Playground ("Try the agent")

Shows, under the reply, what *would* be recorded (appointment, facts, summary) and writes nothing. Lets owners
check the clinic read-back and real-estate questions before going live.

## 6. Constraints

- Free model today (nemotron :free); its labels are unreliable. Code checks must make wrong extra fields harmless.
- No medical field may ever be added to a template (existing rule in templates.ts).
- One model call per message; `max_tokens` 1500 stays.
- Existing tests (unit 413, integration 493) keep passing; TDD for new behaviour.
- Arabic replies in Gulf tone; digits always Latin.

## 7. Acceptance (with the owner, free model, dev workspaces)

Clinic Web Chat: ask → read-back → yes → request on /appointments with AGENT icon; change time → same request
updated; second "yes" does not duplicate; night → next-opening line; WhatsApp over a closed weekend → honest
line + "انتهت المهلة". Real estate: one question per reply, never repeated, facts appear on the customer page
marked as from the assistant, a staff-edited fact is not overwritten, invented budget is dropped. Handoff in all
three templates → summary in the banner, gone after staff resolve. Playground shows the would-be records.

## 8. Left to the builder

Exact prompt wording; whether non-clinic schemas omit `appointment` or pin it to null; the in-tx refactor
shape for leads/appointments; i18n keys; how the banner lays out the summary on mobile.

## 9. Calls made after the builder check (my calls — owner may correct)

1. **Agreement is checked by code, not trusted to the model.** Two steps:
   - read-back turn: the model fills `appointmentDraft { service, preferredTime }`; code stores it on
     `conversation.appointmentDraft` (Json?, with the AI reply's message id);
   - next turn: the model sets `appointmentConfirmed: true`; code records the request ONLY if a draft exists
     whose message is the latest AI message before the trigger (no staff message between). Then the draft is
     cleared. Any other turn clears a stale draft (the customer moved on). The model can no longer record a
     request the customer did not see read back.
   This replaces the single `appointment` field of §5.1.
2. **A pending request entered by staff (MANUAL) is never changed by the agent.** The prompt sees each request's
   source; a wish to change a staff-entered pending request, or any confirmed one, is a HANDOFF
   `CUSTOMER_REQUEST`. Code enforces it: the update path touches only `source: AGENT` pending requests; if a MANUAL
   pending exists, nothing is recorded and the turn flags needsHuman `CUSTOMER_REQUEST` (summary written by code:
   "يبغى يعدّل طلب موعد"). One pending request per customer stays true.
3. **Budgets like "800 ألف", "1.5 مليون", "800k".** The facts check (new code, not the reply guard) reads customer
   numbers with a multiplier word after them (ألف/الف/آلاف, مليون/ملايين, k/K, million, m/M) and accepts the
   model's budget if it equals one of them (or a plain number the customer typed). The reply guard is NOT
   changed: the prompt tells the agent never to repeat the budget back to the customer.
4. `windowExpired Boolean` (§5.4) is the field; §5.3's `windowExpiredAt` was a typo.
5. WhatsApp with a hidden phone (BSUID only): the "انتهت المهلة" card says "لا يوجد رقم" instead of a phone.

6. **The confirm turn never claims what code did not do.** If the model sets `appointmentConfirmed` but code
   records nothing (no valid draft, MANUAL pending), the model's reply is replaced by a fixed text ("ما قدرت أسجل
   الطلب، الفريق بيتواصل معك") and the conversation is flagged needsHuman `CUSTOMER_REQUEST` with a code-written
   summary (at night: the Part 4c closed handoff text instead).

## 10. Owner decision after the builder check (2026-12-14)

**Web Chat visitor without a phone → option أ: the agent asks for a mobile number before the read-back.**
- Only when the contact has no phone identity (Web Chat visitors usually; WhatsApp always has a phone or BSUID and
  is never asked).
- The read-back includes the number ("أسجل لك الطلب على الرقم 0501234567، موافق؟"); the draft carries
  `phone`.
- Code: the phone must appear in the customer's typed messages (not a transcript-only number) and pass
  `normalize.ts` (E.164) — else the draft is not stored and the confirm turn follows call 6.
- Stored on the request as `AppointmentRequest.callbackPhone String?` (E.164), NOT as a contact identity: no
  merging of contacts by an agent-collected number (a staff member can add it to the customer by hand).
  It is personal data: never logged, never in activity data (`expectNoPii`).
- The appointments card shows the callback phone (or the contact's phone) with a call link; "لا يوجد رقم" when
  neither exists.
