# Part 3a — Messaging Core + Web Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner preference:** executed inline, one task at a time; explain each task to the owner **in Arabic** (English only for technical terms) before and after; wait for the owner's go-ahead before the next task.

**Goal:** A channel-agnostic conversation/message store, a public Web Chat page per workspace (`/chat/<slug>`) where an anonymous visitor becomes a customer, and staff replies from the customer page — both sides updated by polling.

**Architecture:** New `src/modules/messaging/*` on top of Parts 1–2. Two tenant tables (`conversation`, `message`); every message insert locks its conversation row and takes `lastSeq + 1`, so per-conversation order is gap-free and commit-ordered. Visitor functions take a `PublicChatScope` resolved from the slug (the one deliberate exception to "workspace from session"); staff functions use `requireWorkspaceContext`. Thin route handlers set the visitor cookie and map errors; a shared polling hook drives both UIs.

**Tech Stack:** As Parts 1–2 (Next.js 16.2.4, Prisma 7.8, Better Auth 1.7.26, next-intl 4.15.3, Zod 4, Vitest, shadcn/ui, Redis limiter). No new dependencies.

**Spec:** [docs/superpowers/specs/2026-11-30-messaging-webchat-design.md](../specs/2026-11-30-messaging-webchat-design.md) (including §5.8 security additions)

## Global Constraints

- Everything in `CLAUDE.md` and the Part 1–2 plans' Global Constraints applies (branch `feat/messaging`, attribution line, no push without the owner, i18n for every string in `ar`+`en`, logical classes only, no business logic or tenant-table Prisma in routes/actions/components, TDD, `prisma migrate dev` only, run `npx prisma generate` after a migration — Prisma 7 `migrate dev` does not regenerate the client).
- Commit only when `npx vitest run` exits 0.
- New tenant tables follow the CRM rules: `workspaceId`, `@@unique([workspaceId, id])`, composite FKs `(workspaceId, xId)`, indexes starting with `workspaceId`, registered in `TENANT_MODELS`/`TENANT_RELATIONS`.
- Message body: trimmed, control characters removed except `\n`, bidi controls U+202A–U+202E and U+2066–U+2069 removed (ZWJ/ZWNJ kept), **1–2000** characters. Visitor name: same cleaning, **1–60** characters.
- Every visitor/staff messaging response and the public page send `Cache-Control: private, no-store`. Request bodies over **16 KB** → 413 before parsing.
- Rate limits (Redis `checkRateLimit`): start **20/hour per IP** and **500/day per workspace**; send **20/minute per visitor**; read **60/minute per visitor**. Over limit → `AppError("RATE_LIMITED", String(retryAfterSec))` → HTTP 429 with `Retry-After`; every hit logs `logger.warn({ workspaceId, limit })` (no IP, name or body); the first workspace-daily hit of a day also writes audit `webchat.daily_limit_reached`.
- Visitor cookie: 32 random bytes, base64url; name `wc_` + first 12 hex chars of `sha256(workspaceId)`; `HttpOnly; SameSite=Lax; Path=/; Max-Age=7776000` (90 days, re-sent on every page visit); `Secure` when `NODE_ENV=production`. DB stores only `sha256(token)` hex as the `WEB_VISITOR` identity value. A token whose identity `lastUsedAt` is older than 90 days is rejected (NOT_FOUND); `lastUsedAt` is written at most once per 24 h.
- The visitor never receives internal ids other than message ids (no conversation, contact or workspace id).
- Polling: **3 s** while active, **15 s** after **2 minutes** without new messages, paused while the tab is hidden, honours `Retry-After`.
- Never log names, message bodies or tokens. Activity entries: ids/channel only.
- Visitors never see staff names; outbound messages show the workspace name to visitors.
- Web Chat is off by default; only the owner toggles it; a missing slug and a disabled chat return the **same** 404.

## Review Focus

1. **Visitor double-submits on a flaky network** (same `clientMessageId` twice, possibly concurrently) → one stored message, both calls return it. Test in Task 2.
2. **Two staff reply and the visitor sends at the same moment** → `seq` strictly 1..n with no gap or duplicate, and a reader polling between commits never skips a message. Test in Task 2.
3. **A cookie from workspace A presented on workspace B's slug**, or a forged/expired token → 404, no data. Test in Task 3.
4. **Chat disabled while a visitor has the page open** → their next send/read gets 404 and the page shows "chat unavailable" instead of spinning. Tests in Tasks 3 and 7.
5. **Message containing HTML/script or RTL/LTR mixed text** → stored as typed, rendered as plain text with `<bdi>`, never as markup. Test in Task 2 (stored verbatim) and checked in Task 7's browser run.
6. **A visitor reuses a staff message's `clientMessageId`** → `CONFLICT`, the staff message is not returned as theirs. Test in Task 2.
7. **A huge request body or a cached response** → 413 before parsing; every messaging response is `private, no-store`. Tests in Task 6.

---

### Task 0: Ledger

- [ ] Create the plan workspace with `sdd-workspace` and a ledger whose first line names this plan; pre-flight rows: Task 1 schema consumed by Tasks 2–5; Task 2 `appendMessageInTx`/`MessageView` by Tasks 3–4; Task 6 routes by Tasks 7–8; Task 7 polling hook by Task 8.

---

### Task 1: Messaging schema, migration and isolation registration

**Files:** Modify `prisma/schema.prisma`, `src/shared/db/scoped.ts`; Create migration `<ts>_messaging` (generated), `tests/integration/messaging-schema.test.ts`.

**Interfaces (Prisma):**
- `enum ConversationChannel { WEB_CHAT WHATSAPP }`, `enum MessageDirection { INBOUND OUTBOUND }`, `enum MessageSenderType { CONTACT USER AI SYSTEM }`, `enum MessageStatus { RECEIVED PENDING SENT DELIVERED READ FAILED }`.
- `conversation` { id cuid, workspaceId, contactId, channel, lastSeq Int @default(0), awaitingReply Boolean @default(false), lastMessageAt DateTime @default(now()), lastInboundAt?, lastOutboundAt?, createdAt; @@unique([workspaceId, id]); @@unique([workspaceId, contactId, channel]); @@index([workspaceId, awaitingReply]); contact relation composite `(workspaceId, contactId)` `onDelete: Cascade` }
  - `awaitingReply` is a cached form of the spec's "lastInboundAt > lastOutboundAt", maintained in the same locked transaction (Task 2) so the customers list can filter/count it by index.
- `message` { id cuid, workspaceId, conversationId, seq Int, direction, senderType, senderUserId String? (no FK, like `contactActivity.actorId`), body String, status, clientMessageId String?, providerMessageId String?, createdAt; @@unique([workspaceId, id]); @@unique([conversationId, seq]); @@unique([conversationId, clientMessageId]); @@unique([workspaceId, providerMessageId]); conversation relation composite `(workspaceId, conversationId)` `onDelete: Cascade` }
- `Organization.webChatEnabled Boolean @default(false)` (Prisma only — not a Better Auth additional field, so no auth endpoint can set it).
- `ActivityType` += `CONVERSATION_STARTED`.
- `contactIdentity.lastUsedAt DateTime?` (visitor token expiry; null for other kinds).
- `TENANT_MODELS` += `conversation, message`; `TENANT_RELATIONS` += `tenantConversations, tenantMessages` (Organization back-relations).

- [ ] **Step 1: Failing tests** (raw `prisma`, as in `crm-schema.test.ts`):
```ts
test("one conversation per contact and channel", async () => {});            // 2nd insert → P2002
test("seq is unique per conversation, clientMessageId too", async () => {});  // P2002 each
test("a conversation cannot point at another workspace's contact", async () => {}); // FK error
test("deleting a contact removes its conversations and messages", async () => {});
test("webChatEnabled defaults to false", async () => {});
test("contactIdentity.lastUsedAt is optional", async () => {});
```
- [ ] **Step 2:** Run `npx vitest run tests/integration/messaging-schema.test.ts` → FAIL.
- [ ] **Step 3:** `npx prisma migrate dev --create-only --name messaging`; read the SQL and confirm it does **not** drop/recreate the hand-edited `ON DELETE SET NULL (col)` FKs from `crm_core`; then `npx prisma migrate dev`, `npx prisma generate`, `npm run db:test:prepare`; update `scoped.ts` lists.
- [ ] **Step 4:** Run → PASS; `crm-schema.test.ts`, isolation and guard tests still green.
- [ ] **Step 5: Commit** — `feat: add conversation and message schema with tenant-safe relations`

---

### Task 2: Conversation core

**Files:** Create `src/modules/messaging/conversations.ts`, `src/modules/messaging/body.ts`, `tests/integration/conversations.test.ts`, `tests/unit/message-body.test.ts`.

**Interfaces:**
- `body.ts`: `messageBody: z.ZodType<string>` (rules in Global Constraints); `visitorName: z.ZodType<string>`.
- `type MessageView = { id: string; seq: number; direction: "INBOUND" | "OUTBOUND"; senderType: "CONTACT" | "USER" | "AI" | "SYSTEM"; senderName: string | null; body: string; status: MessageStatus; clientMessageId: string | null; createdAt: Date }`.
- `openConversationInTx(tx: Tx, input: { contactId: string; channel: ConversationChannel }): Promise<{ conversationId: string; created: boolean }>` — returns the existing one or creates it and writes `CONVERSATION_STARTED` (`actor SYSTEM`, data `{ conversationId, channel }`).
- `appendMessageInTx(tx: Tx, conversationId: string, msg: { direction; senderType; senderUserId?: string; body: string; clientMessageId?: string; status: MessageStatus }): Promise<MessageView>` — `SELECT … FOR UPDATE` on the conversation (scoped by workspace, else `NOT_FOUND`); if `clientMessageId` already exists in this conversation return that message **only when `senderType` and `senderUserId` match**, else `AppError("CONFLICT")`; else `seq = lastSeq + 1`, insert, update `lastSeq`, `lastMessageAt`, `lastInboundAt|lastOutboundAt`, `awaitingReply` (INBOUND → true, OUTBOUND → false) and the contact's `lastActivityAt`. No activity entry per message. `senderName` is left `null` (callers fill it per audience). Leave the comment `// Part 5: the agent is triggered here, after commit, for INBOUND messages.` in the visitor caller (Task 3), not here.
- `messagesAfter(db: ScopedTx, conversationId: string, after: number, take = 100): Promise<{ messages: MessageView[]; lastSeq: number }>` — `seq > after` ascending, `take` clamped 1..100.

- [ ] **Step 1: Failing tests**
```ts
// unit
test("body is trimmed, control chars removed but newlines kept", () => expect(messageBody.parse("  hi\u0007\nthere ")).toBe("hi\nthere"));
test("bidi overrides are removed, ZWNJ is kept", () => expect(visitorName.parse("\u202Eسارة\u200C")).toBe("سارة\u200C"));
test("empty and 2001-char bodies are rejected", ...);
test("names longer than 60 chars are rejected", ...);
// integration
test("20 concurrent appends get seq 1..20 with no gaps", async () => { /* Promise.all of 20 separate transactions */ });
test("the same clientMessageId twice (concurrently) stores one message and returns it to both", async () => {});
test("a clientMessageId already used by another sender → CONFLICT", async () => {}); // Review Focus 6
test("messagesAfter returns only newer messages in order and the current lastSeq", async () => {});
test("inbound sets awaitingReply, outbound clears it; contact lastActivityAt moves", async () => {});
test("a body with <script> is stored verbatim", async () => {});
test("openConversationInTx is idempotent and logs CONVERSATION_STARTED once without PII", async () => { /* expectNoPii */ });
test("appending to another workspace's conversation → NOT_FOUND", async () => {});
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add conversation core with ordered, idempotent messages`

---

### Task 3: Visitor side

**Files:** Create `src/modules/messaging/visitor.ts`, `tests/integration/web-chat-visitor.test.ts`.

**Interfaces:**
- `type PublicChatScope = { readonly kind: "public-chat"; workspaceId: string; workspaceName: string }` — **not** assignable to `WorkspaceContext` (no `userId`/`role`); only functions in this file accept it.
- `resolvePublicChat(slug: string): Promise<PublicChatScope | null>` — `null` when the slug is unknown **or** `webChatEnabled` is false (reads `prisma.organization`, a non-tenant table).
- `startVisitorChat(scope, input: { token: string | null; name: string; clientMessageId: string; body: string; ip: string }): Promise<{ token: string; message: MessageView; created: boolean }>` — a valid token appends the message to its existing conversation (`created: false`, start limits not consumed, send limit applies); otherwise checks both start limits, then in one `scopedDb({ workspaceId }).$transaction`: create contact (`displayName`, `searchText` via `toSearchText`), identity `{ kind: WEB_VISITOR, source: WEB_CHAT, value: sha256(token), verified: false, lastUsedAt: now }`, `CONTACT_CREATED` (`actor SYSTEM`), `openConversationInTx(…WEB_CHAT)`, the first INBOUND message. No customer exists without a message.
- `postVisitorMessage(scope, token: string, input: { clientMessageId: string; body: string }): Promise<MessageView>` — send limit keyed by identity id; `appendMessageInTx` INBOUND/CONTACT/RECEIVED.
- `visitorMessages(scope, token: string, after: number): Promise<{ messages: MessageView[]; lastSeq: number }>` — read limit; `senderName` = `scope.workspaceName` for OUTBOUND, `null` for INBOUND.
- Unknown/forged token, a token from another workspace, or one unused for 90 days → `AppError("NOT_FOUND")`. `clientMessageId` must be a UUID → else `VALIDATION`. Each valid use bumps `lastUsedAt` if older than 24 h.
- `hasVisitorChat(scope, token: string | null): Promise<boolean>` — for the page to choose start screen vs chat.
- Rate-limit hits log `logger.warn({ workspaceId, limit })`; the first workspace-daily hit per day writes audit `webchat.daily_limit_reached` (`actorType SYSTEM`).
- Exports for routes: `VISITOR_COOKIE_MAX_AGE = 7776000`, `visitorCookieName(workspaceId: string): string` (`wc_` + 12 hex of sha256).

- [ ] **Step 1: Failing tests**
```ts
test("resolvePublicChat: unknown slug and disabled chat both give null", async () => {});
test("start creates contact + WEB_VISITOR identity (token hash only) + the first message", async () => { /* identity.value !== token, === sha256 */ });
test("start with an invalid body creates nothing (no contact without a message)", async () => {});
test("start with a valid token adds to the same conversation without a new contact", async () => {});
test("a token unused for 90 days → NOT_FOUND; lastUsedAt bumps at most daily", async () => {});
test("the workspace daily cap writes one webchat.daily_limit_reached audit per day", async () => {});
test("workspace A's token on workspace B's scope → NOT_FOUND for post and read", async () => {}); // Review Focus 3
test("visitor sees the workspace name on staff replies, never the staff name", async () => {}); // uses Task 4's sendStaffMessage, or appendMessageInTx directly
test("the 21st start from one IP within an hour → RATE_LIMITED with retry seconds", async () => {});
test("the 21st message in a minute → RATE_LIMITED", async () => {});
test("after the owner disables chat, resolvePublicChat returns null", async () => {}); // Review Focus 4 (module side)
test("activity has no visitor name or body", async () => { /* expectNoPii(…, [name, body]) */ });
```
- [ ] FAIL → implement → PASS → **Commit** — `feat: let web visitors start a chat and exchange messages`

---

### Task 4: Staff side and "awaiting reply"

**Files:** Create `src/modules/messaging/staff.ts`, `tests/integration/web-chat-staff.test.ts`; Modify `src/modules/crm/contacts.ts` (+ its tests), `tests/integration/crm-isolation.test.ts`.

**Interfaces:**
- `getContactConversation(headers, contactId): Promise<{ conversationId: string; channel: ConversationChannel; messages: MessageView[]; lastSeq: number } | null>` — latest 100 messages.
- `staffMessagesAfter(headers, conversationId, after: number): Promise<{ messages: MessageView[]; lastSeq: number }>`.
- `sendStaffMessage(headers, conversationId, input: { clientMessageId: string; body: string }): Promise<MessageView>` — OUTBOUND/USER/SENT, `senderUserId = ctx.userId`; a `WHATSAPP` conversation → `VALIDATION` until 3b.
- Staff `senderName`: USER → the user's current name; CONTACT → contact `displayName`.
- `listContacts` opts += `awaitingReply?: boolean`; `ContactListItem` += `awaitingReply: boolean`; `ContactList` += `awaitingReplyCount: number` (contacts with any conversation where `awaitingReply = true`).
- `ContactListItem` and `ContactDetail` += `webVisitor: boolean` (the contact has a `WEB_VISITOR` identity and no PHONE/EMAIL identity); used by Task 8's badge.
- Owner and staff have the same rights here; other workspace ids → `NOT_FOUND`; ids through `requireId`.

- [ ] Tests: staff reply clears `awaitingReply` and appears in `visitorMessages` with the workspace name; staff of workspace B on A's conversation → NOT_FOUND for all three functions (add to `crm-isolation.test.ts`); `listContacts({ awaitingReply: true })` returns only waiting customers and the count matches; contact without a conversation → `getContactConversation` returns `null`.
- [ ] FAIL → implement → PASS → **Commit** — `feat: let staff read and answer web chats; flag customers awaiting a reply`

---

### Task 5: Web Chat settings

**Files:** Create `src/modules/messaging/web-chat-settings.ts`, `tests/integration/web-chat-settings.test.ts`.

**Interfaces:**
- `getWebChatSettings(headers): Promise<{ enabled: boolean; url: string }>` — `url = new URL("/chat/" + slug, env.BETTER_AUTH_URL).toString()`; owner and staff.
- `setWebChatEnabled(headers, enabled: boolean): Promise<void>` — `requireWorkspaceContext(headers, { role: "owner" })` (staff → FORBIDDEN); no-op when unchanged; audit `webchat.enabled` / `webchat.disabled` (`entityType "Workspace"`).

- [ ] Tests: default disabled; owner enables → `resolvePublicChat(slug)` non-null; staff → FORBIDDEN and unchanged; one audit row per real change.
- [ ] FAIL → implement → PASS → **Commit** — `feat: let owners turn web chat on and share its link`

---

### Task 6: HTTP layer

**Files:** Create `src/shared/security/same-origin.ts`, `src/app/api/public/chat/[slug]/start/route.ts` (POST), `src/app/api/public/chat/[slug]/messages/route.ts` (GET, POST), `src/app/api/conversations/[conversationId]/messages/route.ts` (GET), `src/modules/messaging/actions.ts` (`"use server"`: `sendStaffMessageAction`, `setWebChatEnabledAction`, using the shared `run()`/`ActionResult`), `tests/unit/same-origin.test.ts`, `tests/integration/web-chat-routes.test.ts`; Modify `src/proxy.ts` (`PUBLIC_PREFIXES` += `"/chat/"`), `tests/unit/proxy.test.ts`.

**Interfaces:**
- `isSameOrigin(headers: Headers, appUrl: string = env.BETTER_AUTH_URL): boolean` — `Origin` header must equal `new URL(appUrl).origin`; missing `Origin` → false.
- `readJsonBody(request: Request, maxBytes = 16384): Promise<unknown>` in `src/shared/http/read-json.ts` — throws `PayloadTooLargeError` (→ 413) when `Content-Length` or the streamed size exceeds the cap, `AppError("VALIDATION")` (→ 400) on invalid JSON.
- `noStore(response: Response): Response` sets `Cache-Control: private, no-store`; every messaging route response goes through it.
- Public routes: resolve scope (null → 404 `{ error: "NOT_FOUND" }`), POSTs require `isSameOrigin` (else 403), read the token from `visitorCookieName(workspaceId)`, call Task 3, `start` sets the cookie (attributes in Global Constraints) and returns only `{ message }`. JSON in/out; `after` query parsed as a non-negative integer (else 400).
- Errors via `toHttpResponse`; `RATE_LIMITED` adds `Retry-After: <error.message>`.
- Staff route: session required (`UNAUTHENTICATED` → 401), calls `staffMessagesAfter`.
- Actions call `revalidatePath("/customers")` and `/customers/<contactId>` where relevant.

- [ ] Tests (call the exported handlers with `new Request(…)`): start → `Set-Cookie` with `HttpOnly`, `SameSite=Lax`, `Max-Age=7776000`, cookie name without the workspace id, response without conversation/contact ids; a 17 KB body → 413; every response has `Cache-Control: private, no-store`; cookie round-trip post+read; POST without/with foreign `Origin` → 403; disabled and unknown slug → identical 404 bodies; 429 carries `Retry-After`; staff GET without session → 401; `/chat/x` is public in the proxy.
- [ ] FAIL → implement → PASS → **Commit** — `feat: add web chat and conversation HTTP endpoints`

---

### Task 7: Polling hook and public chat page

**Files:** Create `src/shared/ui/chat/polling.ts`, `src/shared/ui/chat/use-message-polling.ts`, `src/shared/ui/chat/message-list.tsx`, `src/app/chat/[slug]/page.tsx`, `src/app/chat/[slug]/visitor-chat.tsx`, `src/app/chat/[slug]/not-found.tsx`, messages `{ar,en}.json` (`webChat.*`), `tests/unit/polling.test.ts`.

**Interfaces:**
- `nextPollDelay(state: { hidden: boolean; lastNewMessageAt: number; now: number; retryAfterSec?: number }): number | null` — `null` when hidden; `retryAfterSec * 1000` when given; `3000` if new messages within the last `120000` ms, else `15000`.
- `useMessagePolling(opts: { initial: MessageView[]; initialLastSeq: number; fetchAfter: (after: number) => Promise<Response>; send: (msg: { clientMessageId: string; body: string }) => Promise<Response> }): { messages: Array<MessageView & { pending?: boolean; failed?: boolean }>; send(body: string): void; retry(clientMessageId: string): void; unavailable: boolean }` — optimistic append with `crypto.randomUUID()`, replace on success, mark `failed` on error, retry reuses the id; 404 from either call → `unavailable = true` and polling stops.
- `MessageList` renders bodies as text inside `<bdi>`, own messages on the end side, sender name and time under each.
- Page: server component, `Cache-Control: private, no-store`; `resolvePublicChat` (null → `notFound()`); reads the cookie; `hasVisitorChat` false → start screen (name + first message fields, "رسائلك يقرؤها فريق <المنشأة>", send button → `start`); else the chat with `visitorMessages(…, 0)` as initial data. The cookie is re-sent on each visit (90-day refresh) by the first `messages` GET. Language: the visitor's own (cookie / `Accept-Language`, as the sign-in page) — the root layout fixes `lang`/`dir` per request (plan decision; spec said workspace language).
- `unavailable` → banner "المحادثة غير متاحة حالياً" and the input disabled (Review Focus 4).

- [ ] **Step 1: Failing tests**
```ts
test("hidden tab → null", () => expect(nextPollDelay({ hidden: true, lastNewMessageAt: 0, now: 1 })).toBeNull());
test("active within 2 min → 3000; idle → 15000", ...);
test("Retry-After wins", () => expect(nextPollDelay({ hidden: false, lastNewMessageAt: 0, now: 0, retryAfterSec: 7 })).toBe(7000));
```
- [ ] FAIL → implement → PASS; typecheck, lint, i18n key-parity and direction tests green.
- [ ] Browser check (Playwright-core from the scratchpad, as in Part 2): start a chat in `ar` and `en`, send a message containing `<b>x</b>` (shown literally), screenshots.
- [ ] **Commit** — `feat: add public web chat page with polling`

---

### Task 8: Staff screens

**Files:** Create `src/app/(app)/customers/[contactId]/conversation-panel.tsx`, `src/app/(app)/settings/web-chat/page.tsx` + `web-chat-toggle.tsx`; Modify `customer-header.tsx` (enable "المحادثة" when a conversation exists — it scrolls to and focuses the panel; tooltip "لا توجد محادثة بعد" otherwise), `[contactId]/page.tsx` (load `getContactConversation`), `customers/page.tsx` + `customer-table.tsx` ("بانتظار رد" chip with `awaitingReplyCount`, dot on waiting rows), settings navigation (link between Members and Web Chat), messages `{ar,en}.json`.

- [ ] Conversation panel uses `useMessagePolling` with the staff route and `sendStaffMessageAction`; staff see each outbound sender's name.
- [ ] Badge "زائر الموقع · غير موثّق" on customers whose only identity is `WEB_VISITOR` (customer page header and list row); `ContactListItem`/`ContactDetail` gain `webVisitor: boolean` (Task 4 query).
- [ ] Customers list: `router.refresh()` every 30 s while visible; `document.title` prefixed with "(n) " when `awaitingReplyCount > 0`.
- [ ] Settings: owner sees the switch + URL + copy button; staff see the URL only.
- [ ] Verify: full checks; browser run with **two contexts** (visitor + staff): visitor message appears for staff within ~3 s and the customer is flagged; staff reply appears for the visitor within ~3 s and the flag clears; owner disables chat → visitor banner (Review Focus 4). Screenshots ar/en.
- [ ] **Commit** — `feat: add conversation panel, awaiting-reply filter and web chat settings`

---

### Task 9: Seed, docs and acceptance

**Files:** Modify `src/modules/dev/seed.ts` (enable Web Chat in the clinic workspace; one demo visitor conversation with a waiting message, created through Task 3 functions), `tests/integration/seed.test.ts` (still idempotent), `CLAUDE.md` (Messaging rules: the `PublicChatScope` exception, message ordering by locked `seq`, visitor token hashing, no message bodies in logs/activity), `README.md` status line.

- [ ] Acceptance: walk spec §6 criteria 1–8 with evidence (test names / screenshots) in the ledger; full `npm test`, `typecheck`, `lint`, `build`; owner manual test with the seed accounts.
- [ ] **Commit** — `chore: seed a demo web chat and document messaging rules`
