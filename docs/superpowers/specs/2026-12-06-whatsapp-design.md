# Part 3b — WhatsApp (text) Design

> **Date:** 2026-12-06
> **Status:** Approved by the owner (2026-12-06)
> **Depends on:** [Product decisions](2026-11-20-product-decisions-design.md) §5 (WhatsApp & messaging rules), [Messaging + Web Chat](2026-11-30-messaging-webchat-design.md), [Agent + catalog](2026-11-30-agent-catalog-design.md), [Inbox](2026-11-30-inbox-design.md), [Notifications](2026-12-05-notifications-design.md). Parts 1, 2, 3a, 4a, 4b, 5a are merged into `main` (`efe7551`).
> **Branch:** `feat/whatsapp` from `main` (`efe7551`)
> **Next step after approval:** implementation plan, then step-by-step execution with the owner.

---

## 1. Intent

العميل في الخليج يراسل المنشآت على WhatsApp، لا على موقعها. هذا الجزء يجعل WhatsApp **قناة ثانية** بجانب شات الموقع: العميل يراسل رقم المنشأة ← الرسالة تُحفظ في نفس طبقة الرسائل ← الـ Agent يرد من معلومات المنشأة ← المحادثة تظهر في نفس الـ Inbox ← الموظف يتدخل ويرد من المنصة، والرد يصل العميل على WhatsApp.

**المرحلة الأولى (قرار المالك، 2026-12-06): الرسائل المكتوبة فقط.** النجاح = المالك يمسك جواله، يراسل رقم Meta التجريبي، ويرى بعينه: رد الـ Agent خلال ثوانٍ، المحادثة في الـ Inbox، رد الموظف يصل جواله، وحالة كل رسالة (أُرسلت / وصلت / قُرئت / فشلت).

Without a commercial registration there is no Meta business verification, so all testing uses Meta's free **test business number** (up to 5 allow-listed recipient phones) reached through a temporary public HTTPS tunnel. The design must still be the real thing: when Embedded Signup arrives, only *how a number gets linked* changes — receiving, sending, the agent and the inbox stay as built here.

This part also delivers what 3a promised: **a message is never lost**. Today a server restart during an agent turn leaves the customer unanswered (`agent/trigger.ts`: "Until a queue arrives (Part 3b)…"). The outbox and the periodic sweep (§5.6) fix that for Web Chat too.

## 2. Goals / Non-goals / Anti-goals

### Goals
- **Receive** customer text messages from the WhatsApp Cloud API webhook, verified by signature, stored once (Meta retries for up to 7 days and may deliver duplicates).
- **Customer identity:** a new customer gets a contact named from their WhatsApp profile name; a returning one reuses their contact and conversation (one conversation per contact and channel, as in 3a).
- **Agent replies on WhatsApp** through the same `runAgentTurn`, unchanged in its rules (catalog only, guard, handoff).
- **Staff reply from the inbox and the customer page** to a WhatsApp conversation; same rules as Web Chat (a staff reply clears "needs you" and pauses the agent).
- **Delivery status** on every outbound message: sent ✓, delivered ✓✓, read (blue) ✓✓, failed — from Meta's status webhooks.
- **Retry:** a failed staff message shows "لم تُرسل" with a "أعد المحاولة" button.
- **Non-text messages** (voice, image, video, document, sticker, location, contacts, unsupported): stored as a labelled placeholder; the agent asks the customer to write (§5.4).
- **24-hour window:** after 24 h without a customer message the composer is locked with an explanation (§5.5).
- **Blue ticks** are sent to the customer only when the agent or a staff member *replies*, never on merely opening the conversation (§5.7).
- **Never lose a message:** outbox + immediate send + a sweep every minute that retries sends and recovers agent turns lost to a restart — for WhatsApp and Web Chat (§5.6).
- **Alerts** work for WhatsApp exactly as for Web Chat (`considerAlert` after every inbound message).

### Non-goals (later parts)
- Voice-to-text, viewing voice/images/files in the inbox, media storage (owner decision 2026-12-06, option 1: one media store built once, with voice-to-text).
- Embedded Signup / self-serve number linking, per-workspace access tokens, Tech Provider review (needs commercial registration).
- Template messages and anything outside the 24-hour window (Part 6 follow-ups).
- Sending location as a map, images, buttons, lists; reactions; typing indicators.
- Merging a WhatsApp customer with a Web Chat visitor (product rule: no automatic identity merge).
- Out-of-hours behaviour, assignment (later parts, as in 4b).
- Production hosting and a stable webhook URL (hosting is undecided).

### Anti-goals (فشل حتى لو عمل تقنياً)
- رسالة عميل تضيع، أو تُحفظ مرتين، أو تُعالج مرتين (ردّان من الـ Agent على نفس الرسالة).
- رسالة من خارج Meta (توقيع غير صحيح) تُقبل وتُنشئ عميلاً أو رداً.
- رسالة تصل منشأة أخرى غير صاحبة الرقم.
- العميل يرى "قُرئت" ثم لا يرد عليه أحد بسبب فتح المحادثة فقط.
- الموظف يكتب رداً بعد 24 ساعة ويظن أنه وصل.
- رقم جوال، اسم، نص رسالة، أو مفتاح Meta في الـ logs.
- أي طريقة ربط غير رسمية (Baileys، whatsapp-web.js) — ممنوع بقرار المنتج.

## 3. Constraints (verified against Meta's docs on 2026-12-06)

| Fact | Source |
|---|---|
| Test number: free, up to **5** recipient phones, each verified by a WhatsApp code; others fail with error 131030 | Get Started, changelog |
| Webhook verification: `GET` with `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` → echo the challenge with 200 if the token matches | Create webhook endpoint |
| Every `POST` carries `X-Hub-Signature-256` = HMAC-SHA256 of the **raw body** with the app secret | Create webhook endpoint |
| Failed deliveries are retried for up to **7 days**; "your server should handle deduplication"; batches of up to 1000 updates; no API to fetch past webhooks | Create webhook endpoint |
| HTTPS with a valid certificate is required (no self-signed) | Create webhook endpoint |
| Incoming payload: `contacts[].profile.name`, `contacts[].wa_id`, `contacts[].user_id` (BSUID), `messages[].from`, `messages[].from_user_id`, `messages[].id` (wamid), `type` | messages webhook reference |
| **Usernames:** a user who adopted a WhatsApp username may hide their phone — `wa_id`/`from` can be omitted; BSUID identifies them. `user_id` is omitted when BSUIDs are not enabled for the business. A BSUID change arrives as a `system` message `user_changed_user_id` | messages reference, changelog |
| Status updates (`sent`, `delivered`, `read`, `failed` + `errors`) arrive in a `statuses` array on the same webhook | messages reference |
| Customer service window: 24 h from the user's last message, reset by each new one; outside it only approved templates | Service messages |
| Mark as read: `POST /<phone-number-id>/messages {messaging_product, status:"read", message_id}`; marks earlier messages too; within 30 days | Mark messages as read |
| Media IDs expire after 7 days, media URLs after 5 minutes | Media |
| Unsupported types arrive as `type: "unsupported"` (error 131051) | Unsupported messages reference |
| Quick Tunnel (`cloudflared tunnel --url …`): free, no account, random URL that changes on every start, debug use only | Cloudflare docs |

Other constraints: Next.js 16 (read `node_modules/next/dist/docs/` before route/`after()` code); hosting undecided, so nothing may require a specific host; owner has no budget (no paid services); PostgreSQL is the source of truth; pin exact versions of any new dependency (none expected — `fetch` is enough).

## 4. Approaches

The real question is **who makes sure an outbound message is eventually sent, and a lost agent turn is eventually run**.

| | Approach | Trade-off |
|---|---|---|
| **1 (chosen)** | **Outbox in PostgreSQL + immediate send in `after()` + a sweep every minute** triggered by a protected route | No new process or dependency; any host; the same drain code can later run inside a dedicated worker. A send lost to a crash waits up to ~1 minute. |
| 2 | Separate long-running worker process polling the outbox every second | Faster recovery, better under load; a second process to run and watch, and it forces a host that keeps processes alive — hosting is undecided. |
| 3 | BullMQ queue on Redis + worker | Ready-made retries; new dependency, still a separate worker, and queued work lives in Redis (less durable than Postgres). Power not needed before thousands of workspaces. |

**Owner chose 1 (2026-12-06).** Move to 2 later by running the same `drain` function in a loop.

## 5. Design

### 5.1 Linking a number (test phase)

- New tenant table **`whatsapp_number`**: `workspaceId`, `phoneNumberId` (Meta's id; **globally unique** — it routes a webhook to exactly one workspace), `wabaId`, `displayPhoneNumber`, `createdAt`. One number per workspace in 3b.
- Linked **by the platform owner** with a dev script (e.g. `npm run whatsapp:link -- <workspace-slug> <phoneNumberId> <wabaId> <displayPhone>`), not from a screen. Product decision: no screen where a business pastes Meta keys (rejected option B); the real screen is Embedded Signup, later.
- Secrets in env (all four or WhatsApp is "not configured"): `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN` (a System User token — the temporary token from the dashboard expires within hours), `WHATSAPP_GRAPH_VERSION` (pinned, e.g. `v23.0`; verify the current version when implementing). Plus `CRON_SECRET` for the sweep route. Documented in `.env.example`.
- A webhook for a `phone_number_id` that is not linked → logged (ids only) and acknowledged with 200 (so Meta stops retrying), nothing stored.
- Resolving `phoneNumberId → workspace` is the one unscoped lookup (like `resolvePublicChat` for Web Chat): it returns a narrow scope accepted only by the WhatsApp inbound module.

### 5.2 Receiving (webhook)

Route `src/app/api/whatsapp/webhook/route.ts` (thin; logic in `src/modules/whatsapp/*`):

- **GET** — verification: `hub.mode === "subscribe"` and `hub.verify_token` equals the env token (constant-time compare) → 200 with `hub.challenge` as plain text; else 403.
- **POST**:
  1. Read the **raw body** (size cap, e.g. 1 MB → 413), verify `X-Hub-Signature-256` with the app secret (constant-time). Missing/invalid → 401, nothing parsed, nothing stored.
  2. Parse with zod, tolerant of unknown fields (Meta adds fields). Signed but unparseable → error log (ids only) and **500**, so Meta keeps retrying for up to 7 days while the bug is fixed — there is no API to fetch past webhooks, so acknowledging would lose the message for good. Retries are safe because of de-duplication (§5.3). *(Risk review, owner OK 2026-12-06.)*
  3. For each `entry[].changes[]` with `field === "messages"`: resolve the workspace by `metadata.phone_number_id`, then process `messages[]` and `statuses[]` (§5.3, §5.8). Each item is handled on its own: one bad item never drops the others.
  4. Return **200 after the inbound rows are committed** (so an acknowledged message is always stored). Agent turns, alerts and sends run afterwards in `after()`.
- If storing fails (database down), return 500 → Meta retries; de-duplication (§5.3) makes the retry safe.
- No rate limit by IP on this route (Meta's servers); the signature is the gate.

### 5.3 Inbound message → customer, conversation, message

- **Identity** (handles usernames):
  - New `IdentityKind` **`WHATSAPP_USER`** — value = BSUID (`from_user_id` / `contacts[].user_id`).
  - Phone (`from` / `wa_id`, normalized to E.164 by `crm/normalize.ts`) stored as a `PHONE` identity with source `WHATSAPP`, when present.
  - Lookup order: BSUID identity → phone identity → new contact. If the phone already belongs to a contact (e.g. entered by staff), that contact is reused — a documented identity, not a guess. Identities found missing on a known contact are added (e.g. the BSUID on a contact first known by phone).
  - **BSUID and phone point to different contacts** (rare): the BSUID's contact gets the message (it is the person's WhatsApp account); the phone is not added (it would violate uniqueness) and nothing is merged (product rule); an id-only warning is logged. *(Builder-check call.)*
  - At least one of BSUID or phone must exist; neither → log ids, skip the item.
  - `system` message `user_changed_user_id` → update that contact's `WHATSAPP_USER` value; no customer-visible message.
  - Uniqueness is enforced by the database (`(workspaceId, kind, value)`); concurrent first messages from the same person resolve by catching P2002 and re-reading, as in CRM.
- **New contact:** `displayName` = `profile.name` (cleaned like `visitorName`; fallback: the phone, else a localized "WhatsApp customer"). The name is set **only on creation**; staff edits are never overwritten.
- **Conversation:** `openConversationInTx({ contactId, channel: "WHATSAPP" })`.
- **Length:** WhatsApp allows ~4096 characters; the stored body limit becomes **1–4096 for inbound WhatsApp text** (the shared 2000 limit stays for Web Chat and staff), so a long customer message is never dropped or cut. *(Builder-check call.)*
- **Message:** appended with `appendMessageInTx` carrying `providerMessageId = wamid`. De-duplication: the existing unique `(workspaceId, providerMessageId)` — a duplicate is detected (P2002, or a read inside the locked transaction) and ignored **without** scheduling a second agent turn. The customer's timestamp from Meta is kept (`providerTimestamp`) for the window rule.
- After commit: `scheduleAgentTurn(workspaceId, messageId)` (unchanged: agent turn, then `considerAlert`).
- Reactions (`type: "reaction"`) are ignored (not stored, no reply). Other unknown system events: ignored with an id-only log.

### 5.4 Non-text messages (owner decision 2026-12-06: option 1, no media store)

- New `Message.contentType` enum: `TEXT` (default), `AUDIO`, `IMAGE`, `VIDEO`, `DOCUMENT`, `STICKER`, `LOCATION`, `CONTACTS`, `UNSUPPORTED`. Existing rows are `TEXT`.
- A non-text message is stored with its type; `body` holds the caption if there is one, otherwise empty (the body rule becomes "1–2000 characters for TEXT; 0–2000 for other types"). The media itself is **not** downloaded or stored.
- Inbox, customer page and agent history show a localized label from the type (e.g. "🎤 رسالة صوتية", "🖼 صورة" + caption), never a stored Arabic string.
- **Agent behaviour**, without calling the model:
  - First non-text message (the previous customer message was text, or none) → a fixed localized reply asking the customer to write their question (new `agentReplies` key; WhatsApp-friendly, no promise). Outcome recorded on `agent_run` (new outcome or skip reason — builder's choice), no "needs you".
  - **Second non-text message in a row** (no customer text between them) → handoff: `needsHuman` with new reason **`NON_TEXT`**, agent paused, a fixed reply that a team member will continue, and the normal alert. (Owner accepted this proposal.)
  - **Media with a caption** (owner decision 2026-12-06, option 1): the caption counts as **text**. The agent answers it through the normal model path; the prompt is told the customer attached an image/video/file it cannot see, and when the question depends on the attachment ("how much is this?") it asks the customer to name or describe it in words. A captioned message also counts as text for the "second non-text in a row" rule. Only media **without** a caption takes the "please write" / handoff branch above.
  - All usual skip rules still apply first (agent off, paused, needs human, superseded, daily limit).
- Applies only to WhatsApp; Web Chat only sends text.

### 5.5 The 24-hour window (owner decision 2026-12-06: option 1)

- `windowOpenUntil = lastInboundAt (customer's Meta timestamp) + 24 h`, minus a 5-minute safety margin (clock skew, sends in flight). Stored or derived from `conversation.lastInboundAt` — builder's choice, but one function decides it (`whatsapp/window.ts`), used by the server and shown to the client.
- **Window closed:**
  - Staff send → refused with a dedicated error (not stored); the composer is replaced by: "مرّت ٢٤ ساعة على آخر رسالة من العميل. لا يمكن الرد حتى يراسلك هو من جديد." (inbox and customer page).
  - An agent reply or a queued message whose window closes before it is sent → `FAILED` (no template fallback).
- The client also re-checks on its poll so the lock appears without a reload; the server check is the authority.

### 5.6 Sending: outbox, immediate attempt, sweep (approach 1)

- **The message table is the outbox.** A WhatsApp outbound message (agent or staff) is appended with `status: PENDING`. New columns: `sendAttempts` (int), `nextAttemptAt` (timestamp), `claimedUntil` (timestamp), `failureCode` (Meta error code / internal code — no text). Web Chat keeps `SENT` on insert.
- `agent/turn.ts` and `messaging/staff.ts` choose the status by channel (WhatsApp → `PENDING`); `sendStaffMessage` no longer rejects WhatsApp conversations (it rejected them until 3b).
- **Immediate attempt:** after the transaction commits, `after()` calls `drainConversation(workspaceId, conversationId)`.
- **Drain** (single implementation, `whatsapp/outbox.ts`):
  1. **Claim** atomically: `UPDATE … SET claimedUntil = now()+60s WHERE status='PENDING' AND (claimedUntil IS NULL OR claimedUntil < now()) AND nextAttemptAt <= now() …` — two drains never send the same message.
  2. **Order:** within one conversation, send in `seq` order; a later message waits while an earlier one is pending.
  3. Check the window (§5.5), then `POST /<phoneNumberId>/messages` with `{messaging_product:"whatsapp", to/recipient, type:"text", text:{body}}`. Address by phone (`to`) when known, else by BSUID (`recipient`; Meta lists BSUID sending from July 2026 — verify when implementing).
  4. **Success** → `status SENT`, `providerMessageId = wamid`, clear claim; then mark the customer's latest inbound message as read (§5.7).
  5. **Retryable** (network error, timeout, 5xx, rate-limit/throughput errors such as 130429/131048/131056) → `sendAttempts+1`, `nextAttemptAt` with backoff (≈ 30 s, 1 m, 2 m, 5 m, 10 m); after 5 attempts → `FAILED`.
  6. **Permanent** (window closed 131047, not on the test allow-list 131030, invalid recipient, auth errors) → `FAILED` with `failureCode`. Auth/config errors are logged at error level (ids + code) — they mean the env token is wrong or expired.
- **Sweep route** `POST /api/internal/sweep` protected by `Authorization: Bearer ${CRON_SECRET}` (constant-time compare), runs:
  - `drain()` for due PENDING messages across workspaces (bounded batch per run);
  - **lost-turn recovery** (WhatsApp *and* Web Chat): the **latest message of the conversation** is a customer message, created between ~2 and **15 minutes** ago, agent enabled, conversation not paused/needs-human, and **no `agent_run` row** for it → run `runAgentTurn` + `considerAlert` (the unique `triggerMessageId` keeps it to one reply). The 15-minute ceiling means turning the agent on, or deploying this part, never answers old messages (matches `resumeAgent`: "the agent starts with the customer's next message"). *(Builder-check call.)*
  - **late-message alert:** the latest message of the conversation is a customer message created between **15 minutes and 24 hours** ago, with no `agent_run`, not read by the team (`lastReadSeq < seq`) and no alert pending → `considerAlert` only, never a late automatic reply. Covers an outage longer than 15 minutes: the customer is not forgotten. *(Risk review, owner OK 2026-12-06.)*
  - **stuck-turn recovery:** an `agent_run` with null outcome older than ~5 min (crashed mid-turn) → no second reply (risk of double answer); `considerAlert` so a person is told.
- **Indexes for the sweep** (it scans all workspaces): a global index fitting each query — at least `message(status, nextAttemptAt)` and `conversation(awaitingReply, lastMessageAt)`; checked with `EXPLAIN` on seeded data. *(Risk review.)*
- **Who calls the sweep:** locally, a small script (`npm run sweep:loop`) calls it every 60 s while testing; on hosting, the host's cron. The route is idempotent and safe to call more often.
- **Known limit:** if Meta accepted a send but our process died before storing the wamid, the retry sends the message a second time (Meta has no idempotency key). Rare; accepted and documented.
- Staff **retry** button (FAILED staff messages only, window open) → `PENDING`, `sendAttempts = 0`, drain now. Agent messages are not retried manually.

### 5.7 Blue ticks (owner decision 2026-12-06: option 1, on reply only)

- After a reply (agent or staff) is **successfully sent**, mark the conversation's latest inbound WhatsApp message as read (`status:"read"`, its wamid). Meta marks earlier ones too.
- Opening, reading or polling a conversation never sends a read receipt (`markConversationRead` stays internal team read state).
- Best effort: a failed read receipt is logged (ids + code) and not retried.

### 5.8 Status webhooks

- `statuses[]` → find the outbound message by `(workspaceId, providerMessageId)`; unknown id → ignore.
- Move status **forward only**: `SENT → DELIVERED → READ`; `FAILED` from any non-READ state, storing `errors[0].code` in `failureCode`. Out-of-order or repeated webhooks never move a status backwards (conditional update).
- Status changes touch `conversation.updatedAt` so open screens pick them up through the existing polls (no new poll).

### 5.9 Inbox and customer page

- **Channel mark:** WhatsApp conversations show a small WhatsApp mark in the list row and the conversation header; filters and search unchanged (search by phone already exists).
- **Under each outbound message:** sent ✓ (grey), delivered ✓✓ (grey), read ✓✓ (blue), pending (clock), failed (red "لم تُرسل" + "أعد المحاولة" for staff messages). Web Chat messages keep their current look.
- **Non-text** placeholders as in §5.4.
- **24-hour lock** as in §5.5.
- Customer info panel shows the WhatsApp phone when known (never the BSUID).
- **One customer, two channels** (a WhatsApp phone matching a contact that also has Web Chat): the inbox already lists each conversation as its own row. The customer page keeps showing the most recent conversation (`getContactConversation`) and adds a small link "محادثة أخرى على WhatsApp / الموقع ←" that opens the other one in the inbox. No channel switcher in 3b. *(Builder-check call.)*
- All new strings in `ar.json` and `en.json`; logical classes only; message bodies and names inside `<bdi>`.

### 5.10 Agent

- `runAgentTurn` unchanged except: status by channel (§5.6), schedule a drain after commit for WhatsApp, the non-text branch (§5.4), and non-text labels in history.
- The prompt gains one thing: a note when the customer's message carries an attachment the agent cannot see (§5.4, captioned media). Otherwise nothing channel-specific (replies are already short, WhatsApp-style, no numbered lists).

### 5.11 Security, privacy, logs

- Signature check before parsing; constant-time compares for signature, verify token and cron secret.
- Raw webhook payloads are **never** logged or stored. Logs carry ids only (workspaceId, conversationId, messageId, wamid hash or none, Meta error code). Never: phone, BSUID, profile name, message text, access token, app secret.
- Activity: `CONVERSATION_STARTED`/`CONTACT_CREATED` with ids and channel only (as 3a). Audit: linking a number (`whatsapp.linked`), staff retry.
- `whatsapp_number` is a tenant table (`TENANT_MODELS`, composite FKs); only the resolver reads it unscoped.
- Cross-workspace: a wamid or status for another workspace's number can never touch this workspace's rows (every lookup includes `workspaceId`).

### 5.12 Testing

- TDD; integration tests on real Postgres/Redis as today.
- No test calls Meta: inject a `WhatsAppClient` (send, markRead) with a `fakeWhatsApp` helper (records calls, scripted errors), like `fakeModel` and `fakePush`.
- Webhook tests build signed payloads with a test app secret (valid, invalid, missing signature; raw-body exactness).
- Cover: captioned media answered through the model (with the attachment note) and not counted as non-text; duplicates (same wamid twice → one message, one run); concurrent first messages from one person → one contact; BSUID-only and phone-only senders; phone matching an existing contact; BSUID change; non-text first/second; window open/closed (staff refused, queued → FAILED); drain claim (two drains → one send); ordering per conversation; retry/backoff/permanent errors; status forward-only; read receipt only after reply; sweep recovers a lost turn once and never double-answers; cross-workspace isolation; logs contain no PII (`expectNoPii`).

## 6. Acceptance checks

Automated (tests) and manual with the real test number:

1. Webhook verification succeeds in the Meta dashboard through the Quick Tunnel; a request with a wrong signature is rejected.
2. Owner's phone (allow-listed) sends a text → a contact named from the WhatsApp profile appears, the message is in the inbox under a WhatsApp mark, the agent's answer arrives on the phone within seconds.
3. The same webhook delivered twice (dashboard re-send or test) → one message, one reply.
4. A question the agent cannot answer → handoff reply on the phone, "needs you", Push/email alert as in 4b.
5. Staff replies from the inbox → arrives on the phone; ticks move ✓ → ✓✓ → blue ✓✓; the agent pauses.
6. Opening the conversation without replying → the phone does **not** show blue ticks.
7. A voice note → "please write" reply; a second voice note in a row → handoff + alert; the inbox shows "🎤 رسالة صوتية". A photo with the caption "عندكم موعد بكرة؟" → the agent answers the caption.
8. Conversation whose last customer message is older than 24 h (simulated in tests; optionally real) → composer locked with the explanation.
9. Send with the network to Meta blocked (or a scripted failure) → message stays pending, the sweep sends it when it recovers; a permanent failure shows "لم تُرسل" + retry.
10. Server killed right after a customer message is stored → after restart the sweep answers it exactly once (WhatsApp and Web Chat).
11. A message to a number not on the test allow-list → FAILED with its code, nothing crashes.
12. Logs during all of the above contain no phone, name, text or token.

Known risk to check early: Meta notes "some webhooks will not be sent if your app is in Dev mode". The messages webhook for the test number is expected to work in Dev mode; confirm in check 1–2 before building further.

## 7. Left to the builder

- Exact table/column names, whether `windowOpenUntil` is stored or derived, index choices.
- New `AgentOutcome`/skip reason name for the non-text "please write" reply.
- Webhook body cap, sweep batch size and the exact backoff values (within the shape in §5.6).
- Whether the per-conversation drain and the global sweep share one function with a filter.
- The precise list of retryable vs permanent Meta error codes (from Meta's error-code reference at implementation time).
- Label wording and the WhatsApp mark icon (lucide or a small inline SVG — no brand asset files).

## 8. Later

- Voice-to-text + media store (view voice/images/files in the inbox) — the next WhatsApp step.
- Embedded Signup, per-workspace encrypted tokens, Tech Provider verification and app review videos (after commercial registration).
- Template messages, follow-ups outside the window, opt-in/opt-out (Part 6).
- Send location as a map; images/buttons/lists.
- Stable webhook URL and a real cron on the chosen host; moving drain into a dedicated worker if load requires.
