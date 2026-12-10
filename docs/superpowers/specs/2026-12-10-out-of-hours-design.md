# Part 4c — Out-of-hours behaviour — Design

> **Date:** 2026-12-10
> **Status:** Approved by the owner (2026-12-10) · Implemented on `feat/out-of-hours` (Tasks 1–8); owner review of the fixed texts and acceptance pending
> **Depends on:** [Product decisions](2026-11-20-product-decisions-design.md) §5 "Human handoff" (out-of-hours rule) and §4 (Clinic template), [Agent + catalog](2026-11-30-agent-catalog-design.md) (opening hours, outcomes, guard), [Inbox](2026-11-30-inbox-design.md), [Notifications](2026-12-05-notifications-design.md) §5.4 (silent Push outside hours), [WhatsApp](2026-12-06-whatsapp-design.md) (24 h window, outbox, sweep), [Media + voice](2026-12-09-media-voice-design.md). Parts 1–5a, 3b and 3d are merged into `main` (`ba879c5`).
> **Branch:** `feat/out-of-hours` from `main` (`ba879c5`)
> **Next step after approval:** implementation plan, then step-by-step execution with the owner.

---

## 1. Intent

أغلب المنشآت (خصوصاً العيادات) لها دوام محدد، مثلاً 9 صباحاً إلى 7 مساءً. اليوم الـ Agent يرد 24 ساعة، لكن عند التحويل لموظف أو عند سؤال لا يعرفه يقول «سيتابع معك أحد من الفريق» حتى لو كانت الساعة 2 فجراً، ثم يتوقف عن الرد حتى الصباح. هذا وعد كاذب، وصمت طويل.

قرار المنتج: **خارج الدوام يخبر الـ Agent العميل بوقت التواصل المتوقع حسب ساعات العمل، ويحفظ الطلب لقائمة اليوم التالي. لا وعود غير واقعية.**

طلب المالك (2026-12-10): **حماية قوية جداً**. لذلك كل وعد بوقت، وكل موعد، يكتبه **الكود** لا النموذج.

**النجاح:** مريض يكتب الساعة 11 ليلاً الخميس «أبغى أكلم موظف» → يصله «سجّلنا طلبك… يرد عليك أحد من الفريق يوم السبت الساعة 9:00 صباحاً» (لأن الجمعة مغلقة)، والـ Agent لا يرد بعدها، وصباح السبت يجد الموظف المحادثة مثبتة في «تحتاجك» بعلامة «وصل خارج الدوام». ومريض آخر يسأل سؤالاً لا يعرفه الـ Agent → يُحفظ سؤاله للفريق، ويستمر الـ Agent بالرد على أسئلته الأخرى طوال الليل.

## 2. Goals / Non-goals / Anti-goals

### Goals
- A single code-side notion of **"closed for the customer"**: outside the weekly periods, in the **last 30 minutes** before a closing time, or on a **holiday** date.
- A code-computed **next opening** (day + time) that skips closed days and holidays.
- Outside hours, when the outcome is not `ANSWERED`, **the code replaces the model's reply with a fixed text** (ar/en) that states the next opening.
- A customer whom the agent will not answer at night (paused conversation, daily limit) still gets a code-written acknowledgement with the next opening, once per night (§5.4).
- **Decision ج (who keeps answering at night):** `UNKNOWN` (and `GUARD_BLOCKED`, `FAILED`) outside hours do **not** pause the agent; a customer who asked for a person, a medical question, a complaint, or two wordless messages → agent goes silent until staff reply.
- New handoff reason **`COMPLAINT`**.
- **Emergency line** on every clinic `MEDICAL` handoff, inside and outside hours.
- **WhatsApp 24 h window:** if the window will close before staff can reply, tell the customer honestly to write again at the next opening (no promise), and mark the conversation for staff.
- **Holidays:** a list of closed date ranges (name + optional owner-written note) shown in the closed text.
- **Opening hours are required** to turn the agent on; a 24 h business picks **"always open"** explicitly.
- Inbox labels: **«وصل خارج الدوام»** and **«انتهت المهلة»**.

### Non-goals (later)
- Automatic "we're open now" message at opening / messaging after the 24 h window (needs WhatsApp templates, Part 6).
- Morning summary Push/email at opening (owner chose the existing inbox, option أ).
- A separate "night requests" screen (rejected).
- Per-workspace closing margin (owner chose a fixed 30 min).
- Recurring yearly holidays, Hijri dates, overnight periods (close after midnight, still unsupported as in 5a).
- Per-member schedules / assignment.

### Anti-goals (failure even if it "works")
- Any wrong day or time promised to a customer.
- Telling a customer at night "someone will contact you shortly" (or any "قريباً" fixed text while closed).
- A clinic medical handoff without the emergency line.
- The agent continuing to answer a customer who asked for a person, complained, or asked a medical question.
- The closed notice repeated on every message of the same night.
- A business with no hours being treated as "open 24 h" by assumption.
- Promising a reply on WhatsApp that the 24 h window makes impossible.

## 3. Today (verified in code, `main` `ba879c5`)

- Hours: `src/modules/agent/hours.ts` — weekly `OpeningHours` (0–2 periods/day, `close` may be `"24:00"`, no overnight), workspace `timezone`. `isOpenAt()` treats a week with **no periods as open**. Stored in `AgentSettings.openingHours` (JSON).
- Agent turn: `src/modules/agent/turn.ts` — skips when `agentPaused || needsHuman`; any outcome ≠ `ANSWERED` sets `needsHuman + reason + agentPaused`. Fixed texts (`guardBlocked`, `failed`, `askToWrite`, `nonTextHandoff`) in `replies.ts` + i18n `agentReplies`; three of them say "قريباً".
- `NeedsHumanReason`: `NON_TEXT, AGENT_UNKNOWN, CUSTOMER_REQUEST, MEDICAL, AGENT_ERROR`. Model `handoffReason`: `CUSTOMER_REQUEST | MEDICAL` (`compose.ts`, JSON schema).
- Prompt (`prompt.ts`) gets the hours and the local time; clinic rule → `HANDOFF/MEDICAL`.
- Guard (`guard.ts` `allowedNumbers`) allows numbers from hours and the current time.
- Notifications: `notify.ts` uses `isOpenAt` → Push silent (or two vibrations, per member) outside hours.
- `setAgentEnabled` (owner only) needs `OPENROUTER_API_KEY`; `saveAgentProfile` (owner + staff) saves description + hours.

## 4. Approaches (owner chose 1, 2026-12-10)

Who writes the reply outside hours when the outcome is not `ANSWERED`?

1. **Code replaces the model's reply with a fixed text** containing the code-computed next opening. **Chosen.** The model never writes a promise or a time; every case is testable. Cost: less warm wording; if one message holds a known and an unknown question, the known part is lost — acceptable because the agent keeps answering at night (ج), so the customer can ask again.
2. Give the model "closed, next opening Sat 09:00" and let it write everything. Natural, but it can write "غداً" for "السبت" or promise a call — rejected (contradicts the strict-protection request).
3. Keep the model's reply and append a fixed line. Risk of contradiction ("someone will contact you now" + "the team replies Saturday") — rejected.

`ANSWERED` replies are never replaced (inside or outside hours).

## 5. Design

### 5.1 Data

- `AgentSettings.alwaysOpen Boolean @default(false)`.
- New enum value `NeedsHumanReason.COMPLAINT`.
- New table **`closure`** (holiday / closed dates): `id`, `workspaceId` (RLS-scoped like other workspace tables), `name` (1–60 chars, e.g. «إجازة عيد الفطر»), `startDate` / `endDate` (`DATE`, inclusive, in the workspace's time zone; `end ≥ start`; range ≤ 31 days), `note` (0–200 chars, optional, owner-written, e.g. «كل عام وأنتم بخير 🌙»), `createdAt`. At most 50 rows per workspace (past rows count; owner can delete them).
- `Conversation.needsHumanWhileClosed Boolean @default(false)` — set together with `needsHuman` when it is set while closed; cleared whenever `needsHuman` is cleared. Drives the «وصل خارج الدوام» label.
- `Conversation.closedNoticeUntil DateTime?` — the next-opening instant already announced to this conversation (once-per-night rule, §5.4).
- **Migration of existing workspaces (my call):** there is no real business yet. Any workspace with `enabled = true`, `alwaysOpen = false` and no periods → `enabled = false` (the settings page explains why). Dev seed gets real hours.

### 5.2 Schedule logic (`hours.ts`, pure functions, fully unit-tested)

Input: `{ openingHours, alwaysOpen, closures, timeZone }` + `now`.

- **`hasSchedule`** = `alwaysOpen` or at least one period.
- **`isHoliday(date)`**: local date inside any closure range.
- **`isOpenAt(now)`** (used by notifications): holiday → closed; `alwaysOpen` → open; no schedule → open (alerts never muted by missing data — unchanged); else inside a period.
- **`isClosedForCustomer(now)`** (used by the agent): holiday → closed; `alwaysOpen` → open; not inside a period → closed; inside a period whose (continuous) end is ≤ 30 min away → closed. A period ending `"24:00"` followed by a next-day period starting `"00:00"` counts as continuous (no false margin at midnight).
- **`nextOpening(now)`**: the first instant after `now` at which `isClosedForCustomer` becomes false — i.e. the start of the next period that is not on a holiday (for `alwaysOpen`, 00:00 of the first non-holiday day). Searches at most 60 days ahead; none found → `null`.
- **`formatWhen(instant, now, locale)`** → «اليوم الساعة 4:00 مساءً» / «بكرة الساعة 9:00 صباحاً» / «يوم السبت الساعة 9:00 صباحاً» (within 6 days) / «يوم 3 أبريل الساعة 9:00 صباحاً» (further); English equivalents. 12-hour clock with صباحاً/مساءً, Gregorian dates.

### 5.3 What the customer gets (both channels; outcome after the model, or the wordless path)

When **open for the customer**: exactly as today, plus:
- `MEDICAL` (clinic): the model's reply + a new line «إذا كانت حالة طارئة، توجّه لأقرب طوارئ فوراً.»
- `COMPLAINT`: model reply, handoff like `CUSTOMER_REQUEST` (paused).

When **closed for the customer** (`ANSWERED` unchanged):

| Outcome | Reply (code, fixed) | Flags |
|---|---|---|
| `HANDOFF` / `CUSTOMER_REQUEST`, `NON_TEXT` (2nd wordless) | `closedHandoff`: «وصل طلبك وسجّلناه للفريق. دوامنا انتهى الحين، ويرد عليك أحد من الفريق {when}.» | needsHuman, paused |
| `HANDOFF` / `MEDICAL` | `closedMedical`: «سجّلنا طلبك، ويرد عليك أحد من الفريق {when}. إذا كانت حالة طارئة، توجّه لأقرب طوارئ فوراً.» | needsHuman, paused |
| `HANDOFF` / `COMPLAINT` | `closedComplaint`: «نعتذر لك عن اللي صار، وسجّلنا ملاحظتك للفريق. يرد عليك أحد من الفريق {when}.» | needsHuman, paused |
| `UNKNOWN`, `GUARD_BLOCKED`, `FAILED` | first time this closed stretch: `closedUnknown`: «سجّلت سؤالك للفريق، ويردون عليك {when}. وإذا عندك سؤال ثاني تفضل.» — later in the same stretch: `closedUnknownAgain`: «سجّلت هذا السؤال للفريق بعد.» | needsHuman, **not paused**; unanswered question saved as today |
| wordless 1st (`askToWrite`) | unchanged (asks to write; no promise) | — |

- `{when}` = `formatWhen(nextOpening)`. If `nextOpening` is `null`: «عند عودتنا» / "when we're back".
- **Holiday:** if a closure lies between now and `nextOpening` (today, or starting before the next opening — §5.4.1), the text starts with «نحن في {name} من {start} إلى {end}.» + the owner's `note` if any, then the line above (its `{when}` is after the holiday). The holiday line follows the same once-per-stretch rule as `closedUnknown` for `UNKNOWN`-type outcomes.
- **WhatsApp window (decision أ):** if `nextOpening` is `null` or `nextOpening + 60 min > lastInboundAt + 24 h` (staff would have under an hour to reply — my call), use the `…Expired` variants, which promise nothing: handoff/medical/complaint → «دوامنا انتهى الحين. فضلاً راسلنا {when} ويخدمك الفريق.» (+ emergency line for medical, + apology for complaint); unknown → «ما عندي جواب هذا السؤال الحين. فضلاً راسلنا {when} ونخدمك.» Web Chat has no window → never `Expired`.
- All fixed texts live in the i18n files (`agentReplies`), Gulf tone, in the language of the customer's latest message (§5.4.1); final wording is reviewed by the owner during the plan.

### 5.4 Agent turn changes (`turn.ts`)

- Skip rule becomes: skip if `agentPaused`, or if `needsHuman` **and** open for the customer. (At night a conversation flagged by an `UNKNOWN` keeps being answered; once open, today's rule applies — staff take over.)
- The closed check and `nextOpening` are computed **inside the transaction** with the same `now` used for the prompt.
- Setting `needsHuman` while closed also sets `needsHumanWhileClosed = true`. Any existing code that clears `needsHuman` (staff reply, resume) also clears it.
- Once-per-stretch: `closedUnknown` (and the holiday line) is used when `closedNoticeUntil` is null or `≤ now`; then `closedNoticeUntil = nextOpening` (or `now + 24 h` when `nextOpening` is null). Otherwise `closedUnknownAgain`.
- `turn.ts` loads `alwaysOpen` and closures with the settings (`loadAgentSettingsInTx`).
- The sweep (lost-turn recovery) runs the same `runAgentTurn`, so it follows the same rules with its own `now`; its lost-turn query (which today skips every `needsHuman` conversation) is aligned with the new skip rule.
- **Expired + once-per-stretch (my call):** the first `UNKNOWN`-type reply of a stretch uses the full `Expired` text (with the holiday line if any); later ones use `closedUnknownExpiredAgain`: «ما عندي جواب هذا السؤال الحين.» (no promise, no time).
- **Undelivered agent reply (`whatsapp/undelivered.ts`, my call):** unchanged — a delivery failure pauses the conversation at any hour (a technical problem the team must see; further sends would likely fail too). If it happens while closed it also sets `needsHumanWhileClosed`.
- **Alert on a more serious reason (my call, strict protection):** when a conversation already flagged at night with an `UNKNOWN`-type reason (`AGENT_UNKNOWN`, `AGENT_ERROR`) is handed off for `CUSTOMER_REQUEST`, `MEDICAL`, `COMPLAINT` or `NON_TEXT`, a new alert is sent with the new reason (`alertPendingSince` is reset as part of that handoff), so staff see the real reason in the Push/email.
- The emergency line depends on the `MEDICAL` reason, which only the clinic prompt produces.
- **Closed acknowledgement when the agent will not answer (owner decision أ, 2026-12-10):** while closed for the customer, if the turn would skip because the conversation is **paused** (a staff conversation, an unresolved daytime handoff) or because of the **daily limit**, the code sends — with **no model call**, at most once per closed stretch (`closedNoticeUntil`) — `closedAck`: «وصلت رسالتك، ويرد عليك الفريق {when}.» (WhatsApp `Expired` variant: «وصلت رسالتك. دوامنا انتهى الحين، فضلاً راسلنا {when} ويخدمك الفريق.»; holiday line first when on a holiday). The agent stays paused; nothing else changes. Every closed text of §5.3 (handoff, medical, complaint, unknown) also sets `closedNoticeUntil`, so a customer who asked for a person at night does not get a second notice. Not sent when the agent is **off/disabled** or **not configured** (no automatic message from a business that does not use the agent), or when the WhatsApp window is already closed (`window_closed`, nothing can be sent). The run is recorded with its own outcome (name left to the builder; no message text in `agent_run`).

### 5.4.1 Self-review additions (2026-12-10, my calls — owner asked for the strictest coverage)

- **Staff talking live at night:** a staff reply sent while closed sets `closedNoticeUntil = nextOpening`, so no `closedAck` («يرد عليك الفريق السبت…») interrupts a conversation the owner is handling at 11 pm. Also no `closedAck` while someone is watching the conversation (the 4b Redis watch mark; Redis error → treat as not watching).
- **Holiday that starts after now:** the holiday line is shown whenever a closure lies between now and `nextOpening` (e.g. written the night before Eid: «نحن في إجازة عيد الفطر من 30 مارس إلى 2 أبريل…»), not only when today is a holiday.
- **Clinic safety net:** for a CLINIC workspace, every closed text that is not `ANSWERED` (unknown, handoff, complaint, ack) ends with the emergency line — the free model may mislabel a medical message as `UNKNOWN`, and at night no person will read it for hours.
- **Language of fixed texts:** every fixed text (old and new) follows the customer's latest message — Arabic letters → ar, Latin letters only → en, otherwise the workspace default — instead of always the workspace default.
- **Playground ("Try the agent"):** shows what a customer would receive **now**, including the closed replacement, with a small note «خارج الدوام الآن: هذا ما سيصل للعميل», so the owner testing at night does not see a model text that customers never get. It still writes nothing.
- **Time zones with daylight saving:** all schedule math goes through the workspace time zone (Intl), never fixed offsets; tests include a DST zone even though Saudi Arabia has none.
- **Hours or holidays edited during a closed stretch:** the next `nextOpening` is recomputed on every turn; an already-sent notice is not corrected (acceptable: the change is the owner's own and staff see the conversation).

### 5.4.2 Known residual risks (not solved by this part)

- The model may label a complaint or a medical message as `UNKNOWN`: the agent then keeps answering at night (clinics still get the emergency line). Measured in the postponed paid-model test.
- WhatsApp conversations over a closed day or holiday always get the `Expired` text until Part 6 templates exist.

### 5.5 Model changes (`prompt.ts`, `compose.ts`)

- `handoffReason` enum + JSON schema: add `COMPLAINT`. Rule: «If the customer complains about the service, staff, waiting, or is clearly upset, set outcome "HANDOFF" with handoffReason "COMPLAINT" and apologise briefly.»
- Data block adds `openNow` (closed-for-customer, inverted) and upcoming closures (next 60 days: name, dates) so the model answers "are you open in Eid?" correctly. Rule: «When `openNow` is false, never invite the customer to come, call or expect a reply now.»
- Guard `allowedNumbers`: add the closures' dates (day, month, year) and the numbers in their names/notes.
- The `HANDOFF` rule text stays ("tell them briefly that someone from the team will continue") — outside hours the code replaces it anyway.

### 5.6 Settings (`/settings/agent`)

- Hours form: an **«مفتوح دائماً (24 ساعة)»** switch above the week grid (when on, the grid is hidden/disabled).
- `setAgentEnabled(true)` → `VALIDATION` with a clear message if `!hasSchedule` («أدخل ساعات العمل أولاً، أو اختر مفتوح دائماً»). `saveAgentProfile` refuses to save an empty schedule while the agent is on.
- New **«الإجازات»** card (owner + staff, like the profile): list upcoming/current closures (past ones collapsed, deletable), add (name, from, to, optional note), delete. Audit rows `agent.closure_added` / `agent.closure_deleted`. Validation per §5.1.

### 5.7 Inbox & notifications

- Row and thread header: label **«وصل خارج الدوام»** when `needsHuman && needsHumanWhileClosed`; label **«انتهت المهلة»** for WhatsApp conversations that need a reply (`needsHuman` or `awaitingReply`) whose window is closed (computed from `lastInboundAt`, as the composer lock already does).
- `COMPLAINT`: reason label «شكوى» in the inbox/info panel; notification body «{name} لديه شكوى» (ar/en via i18n).
- `notify.ts`: uses the new `isOpenAt` (holidays → silent like outside hours; **no** 30-min margin — owner: alerts near closing stay normal).

## 6. Testing & acceptance

- **Unit (pure):** `isClosedForCustomer`, `nextOpening`, `formatWhen`: split shifts (9–13, 16–22), the 30-min margin, Thursday night → Saturday (Friday closed), holiday in the middle of the week, holiday + `alwaysOpen`, `"24:00"`→`"00:00"` continuity, nothing in 60 days → null, time-zone boundaries (Asia/Riyadh vs UTC host).
- **Turn (DB tests):** the §5.3 table, row by row, for Web Chat and WhatsApp; `Expired` variants; once-per-stretch; `closedAck` for paused / daily-limit (and not for off / not configured / window closed); re-alert on a more serious reason; staff reply at night suppresses `closedAck`; watched conversation; holiday starting tomorrow; clinic emergency line on every closed text; fixed-text language from the customer's message; playground closed preview; skip rule at night vs morning; `needsHumanWhileClosed` set/cleared; emergency line inside hours; sweep path.
- **Settings:** enable refused without schedule; empty schedule refused while on; closures validation, 50 cap, cross-workspace isolation; migration.
- **Browser check (ar + en):** always-open switch, holidays card, inbox labels.
- **Acceptance with the owner:** hours set so "now" is closed → Web Chat: unknown question then a known one; ask for a person; WhatsApp real number: same + a holiday today; Push stays silent.

## 7. Left to the builder

Exact field/column names; where the schedule helpers live (stay in `hours.ts`); the final i18n wording (owner reviews); how the settings form validates dates client-side; how labels look (follow the existing inbox chips).
