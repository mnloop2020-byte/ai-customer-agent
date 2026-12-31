# The agent after a hand-off: no more silence — design

Status: rules approved by the owner 2026-12-31 · branch `feat/agent-after-handoff` (from `feat/evals` 48cf570)

## 1. Intent

Today, during opening hours, any hand-off (even one unknown question) silences the agent in that conversation until
staff press "resume". A customer who then asks something the agent knows gets nothing and may leave. A staff reply
silences it for good, so a customer who returns a week later also gets nothing from the agent.

Success: a customer is never left with a question the catalog answers unanswered because of an earlier hand-off, and
one whose request waits hears from us once. The team still sees every conversation that needs it.

## 2. Rules (approved)

1. **After a hand-off the agent keeps answering what it knows.** The conversation stays flagged "needs you".
2. **It does not promise twice.** A further question it cannot answer gets no reply; the question is saved for the team.
3. **Medical and complaint: it stops**, as today. Only the reassurance goes out.
4. **Reassurance:** once per hand-off, 10 minutes after it, only during opening hours, with no promised time, together
   with a second alert to the team. Not while a team member has the conversation open.
5. **A staff reply stops the agent at once**, as today. It returns by itself 24 hours after the last staff message.
   The resume button still works.

The two durations, the stopping reasons and their order live in one file (`agent/after-handoff.ts`), same values for
every workspace.

Non-goals: per-workspace settings, a settings screen, changing the night texts, RAG.

## 3. Approaches

- **A. Keep answering + one reassurance (chosen).** Extends what the agent already does at night for unknown questions.
- B. Reassurance only: smaller, but a question we can answer stays unanswered.
- C. Keep answering even for medical and complaints: risky (a cheerful price reply to an angry or hurting customer).

## 4. Design

### 4.1 Two states instead of one
- `needsHuman` = the team owes this customer something. It no longer stops the agent.
- `agentPaused` = the agent is silent. Set by: a MEDICAL or COMPLAINT hand-off, a staff reply, an undelivered reply.
  `agentPaused` without `needsHuman` therefore always means "staff replied"; only that pause ends by itself, checked
  when the customer's next message arrives. No timer, no new column for it.

### 4.2 A turn in a flagged conversation
Reasons have a rank: unknown / error = 0 · asked for a person / wordless = 1 · medical / complaint = 2.

| Outcome | Already flagged | What happens |
|---|---|---|
| ANSWERED | any | reply sent; the flag stays |
| not answered, higher rank than the flag | yes | reply sent as for a first hand-off, new reason, alert again |
| not answered, same or lower rank | yes | open: no message, the customer's message stays "awaiting reply"; the reason is kept |

- UNKNOWN and GUARD_BLOCKED still save the question. Facts are still recorded.
- Closed: "unknown" keeps its short night text ("I noted this one too"). A repeated request for a person is silent once
  this closed stretch has had its notice; before that it gets the night text with the next opening.
- "Could not record the appointment" is always sent: the customer has just said yes and must not believe it is booked.
- The prompt of a flagged conversation gets one extra rule: the team already knows, answer only the latest message, do
  not promise again. Other prompts do not change.

### 4.3 Reassurance
- One new column, `conversation.reassureAt`: when it is due; null = nothing to send. Set with a first or higher-rank
  flag, cleared when sent, on a staff reply, on resume, and on an undelivered reply.
- Due: 10 minutes after a daytime hand-off. For a hand-off at night: **60 minutes after the next opening** (my call: the
  customer was told "the team replies at 9:00"; the night's queue needs time, and `closed.ts` already allows 60 minutes).
- Sent by the every-minute sweep, on every channel, as an "AI" message with a fixed text in the customer's language.
  The message does not mark the conversation answered.
- Watched → tried again next minute. Closed by then → moved to after the next opening. Agent off → dropped.
- No customer text, alert only: when the WhatsApp window is closed, and when an appointment read-back waits for a "yes"
  (a message in between would make the code reject that "yes").
- The second alert says "still waiting for a reply" and goes out even if the first was read.

Texts — ar: «طلبك ما زال عند الفريق، وسيردون عليك هنا.» · en: "Your request is still with the team, and they will reply to you here."

### 4.4 Screens
- Flagged but not paused: the pane says the agent still answers what it knows, and offers "Handled, no reply needed"
  (same action as resume). Without it, a request settled by phone could not be cleared: today's button only shows while paused.
- Paused by a staff reply: "returns by itself 24 hours after the team's last message, or now with the button".
- Paused by medical / complaint / undelivered: "will not reply until you resume it".

## 5. Known limits
- The reassurance needs the every-minute sweep (host cron in production, `npm run sweep:loop` locally).
- The agent may answer while a team member is typing, since only a sent reply stops it.
- Conversations paused before this change stay paused until staff reply or resume.

## 6. Acceptance
Automatic tests for each rule, then the owner tries in the browser: unknown question → known question answered →
10 minutes → one reassurance and a second alert → staff reply → agent silent.
