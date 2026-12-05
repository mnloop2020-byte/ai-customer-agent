# Part 4a — Team Inbox Design

> **Date:** 2026-11-30
> **Status:** Approved by the owner (2026-11-30)
> **Depends on:** [Product decisions](2026-11-20-product-decisions-design.md), [Messaging + Web Chat](2026-11-30-messaging-webchat-design.md), [Agent + catalog](2026-11-30-agent-catalog-design.md). 5a is **complete** (all tasks, final review and fixes; PR #5, head `0f22b3b`); its files (`messaging/staff.ts`, the conversation panel, the agent flags) are final. PR #5 is merged into `main` (`f2ae852`).
> **Branch:** `feat/inbox` from `main` (after PR #5 is merged)
> **Next step after approval:** implementation plan, then step-by-step execution with the owner.

---

## 1. Intent

اليوم، لكي يرد الموظف على عميل، يفتح صفحة ذلك العميل بالذات. مع عشرات العملاء، ومع الـ Agent الذي يحوّل المحادثات "تحتاج تدخل"، الموظف يحتاج **مكاناً واحداً** يرى فيه كل المحادثات ويرد عليها بترتيب يُظهر ما يحتاجه أولاً.

**قرار المالك:** يجب أن **يشبه WhatsApp** في الشكل والسلوك، حتى لا يحتاج الموظف أي تعلّم. المستخدم الأساسي موظف/ة الاستقبال أو المبيعات أمام الكمبيوتر طوال اليوم؛ صاحب المنشأة يتابع من جواله بنفس الصفحة.

The product decisions list four things under "Part 4" (handoff, notifications, saved replies, out-of-hours). Handoff was built in 5a. This part (**4a**) is the inbox itself plus saved replies; notifications and out-of-hours behaviour move to **4b**.

## 2. Goals / Non-goals / Anti-goals

### Goals
- صفحة **صندوق الوارد** (`/inbox`) بشكل WhatsApp: قائمة المحادثات في جانب، والمحادثة المفتوحة في الجانب الآخر.
- **فريق واحد بلا إسناد** (قرار المالك: "نبدأ بالأبسط"): أي موظف يرد على أي عميل، قائمة واحدة مشتركة.
- ترتيب WhatsApp: **الأحدث نشاطاً في الأعلى**، و**المحادثات التي تحتاج تدخل مثبّتة 📌 في الأعلى** بوسم برتقالي حتى يرد عليها موظف.
- **غير مقروءة** مشتركة للفريق: رقم أخضر بعدد رسائل العميل غير المقروءة؛ عندما يفتح **أي** موظف المحادثة تصبح مقروءة للجميع.
- **"لم يُرد"**: علامة رمادية صغيرة على أي محادثة آخر رسالة فيها من العميل (`awaitingReply`)، تبقى حتى بعد القراءة وتختفي فقط عندما يرد موظف أو الـ Agent. شبكة أمان ضد "فتحتها وانشغلت".
- أزرار تصفية في الأعلى مثل WhatsApp: **الكل · غير مقروءة · تحتاجك** (مع أعدادها).
- **بحث** باسم العميل أو رقمه (🔍).
- معلومات العميل في **لوحة تنزلق** عند الضغط على اسمه (مثل "معلومات جهة الاتصال" في WhatsApp)، لا عمود ثالث دائم.
- **الردود المحفوظة**: كتابة `/` في خانة الرد تُظهر القائمة وتختار منها (طريقة WhatsApp Business). المالك والموظف يضيفون ويعدّلون.
- **الجوال**: القائمة أولاً؛ الضغط يفتح المحادثة بملء الشاشة مع زر رجوع (مثل تطبيق WhatsApp).
- فواصل التاريخ ("اليوم"، "أمس") بين الرسائل.
- كل ما بُني في 5a يظهر هنا كما هو: وسم الـ Agent ومصادره، شريط "تحتاج تدخل" وزر "أعد التشغيل للـ Agent".
- التحديث بدون إعادة تحميل الصفحة (polling).

### Non-goals (4b and later)
- الإشعارات: البريد، إشعارات الجوال (PWA push)، صوت التنبيه.
- سلوك خارج ساعات العمل.
- إسناد المحادثات لموظف، وقائمة "محادثاتي"، وقائمة "غير مُسندة".
- لوح "المساعد" (AI يقترح ردوداً على الموظف).
- إغلاق/أرشفة المحادثات (لا زر "تم" — قرار المالك: سلوك WhatsApp).
- البحث في نص الرسائل.
- المرفقات والصوت والصور (تأتي مع WhatsApp في 3b).
- إرسال WhatsApp (3b). محادثات WhatsApp الموجودة — إن وُجدت — تُعرض للقراءة فقط كما في صفحة العميل.

### Anti-goals (فشل حتى لو عمل تقنياً)
- **عميل ينتظر ولا يراه أحد**: محادثة "قرأها" موظف ثم نُسيت. (لهذا علامة "لم يُرد"، والتثبيت لـ "تحتاجك".)
- موظف يحتاج شرحاً ليفهم الشاشة.
- الصندوق أبطأ أو أثقل من فتح صفحة العميل.
- نص الرسائل في السجلات أو audit (نفس قاعدة 3a/5a).
- رؤية محادثات منشأة أخرى.

## 3. Constraints

- Everything in `CLAUDE.md`: tenancy through `scopedDb`, composite FKs, `TENANT_MODELS`, i18n `ar`/`en` with logical classes, no business logic in routes/actions/components, TDD, `prisma migrate dev` only, messages through `appendMessageInTx` only, bodies rendered as text in `<bdi>`.
- Hosting is not decided: no long-lived connections; works on serverless.
- No new runtime dependencies unless unavoidable.
- The existing customer page and its conversation panel keep working; the inbox reuses the same message components and polling hook so improvements reach both.
- Owner and staff have the same rights in the inbox and on saved replies.

## 4. Approaches Considered

**How the screen learns about new messages:**

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | **Polling**: the list asks "anything changed since X?" every 3 s while active, 15 s when idle, never while the tab is hidden; the open conversation uses the existing polling hook. | Proven in 3a, works on any hosting, no new dependency. Messages appear 1–3 s late — unnoticeable in customer service (the agent itself takes seconds). |
| B | Server-Sent Events + Redis pub/sub | Instant, but long-lived connections, reconnect logic, and some hosts (e.g. Vercel) cut them; may need rebuilding once hosting is chosen. |
| C | Third-party realtime (Pusher/Ably) | Instant and managed, but monthly cost, another vendor, and message data passes through a third party (PDPL review not done). |

**Owner chose A.** The list's "changes since" read is one module function behind one route, so B can replace it later without touching the screens.

**Read state:** team-wide (one "read up to" mark per conversation) rather than per user — follows from "one team, no assignment". Per-user read would show the same conversation as unread to every staff member and double the work.

**"Done" button vs WhatsApp behaviour:** owner chose WhatsApp behaviour (no close button); the "not replied" mark covers the risk a close button would have covered.

## 5. Design

### 5.1 Data (changes)
- `conversation.lastReadSeq Int @default(0)` — the team has read every message up to this `seq`. Unread count = INBOUND messages with `seq > lastReadSeq`.
- Opening a conversation (inbox **or** customer page) and each poll that shows new messages to an open conversation marks it read: `lastReadSeq = max(lastReadSeq, seq shown)`. Conditional write (never moves backwards).
- Messages sent by staff or the agent do not change unread (only INBOUND counts).
- New tenant table `quick_reply`: `id`, `workspaceId`, `title` (1–60, shown in the `/` list and searched), `body` (1–2000, cleaned like `messageBody`), `createdAt`, `updatedAt`. `@@unique([workspaceId, id])`, index on `workspaceId`. Up to **100** per workspace. Deleting a saved reply is a real delete (no history needed).
- Index for the list: `conversation (workspaceId, lastMessageAt)`.
- Existing columns reused: `awaitingReply` ("لم يُرد"), `needsHuman` / `needsHumanReason` / `agentPaused` (5a), `lastMessageAt`.

### 5.2 The list
- Each row: avatar and customer name, last message preview (one line, plain text, from the last message of any sender; agent/staff previews prefixed "أنت:"/"الـ Agent:"), time of last message (time today, "أمس", else date), green unread count, grey "لم يُرد" mark, orange "تحتاجك" tag + 📌 when `needsHuman`.
- Order: `needsHuman` first (newest first among them), then everything else by `lastMessageAt` desc.
- Filters: **الكل** · **غير مقروءة** (unread > 0) · **تحتاجك** (`needsHuman`), each with its count. Search (customer name or phone, the same matching as the customers list) applies inside the current filter.
- Pages of 50, more on scroll.
- Changes: the list polls a "changed since `<cursor>`" read that returns rows whose `lastMessageAt`, read mark or agent flags changed after the cursor, plus fresh filter counts; the screen merges them and re-sorts.
- **Attention count n** (one definition app-wide, **owner's decision**): conversations that need a human **or** are waiting for a reply (`awaitingReply`). Unread conversations the agent fully handled do **not** count — they keep their green badge in the list only, so "(n)" always means "someone is waiting for a person". Consequences checked with the owner:
  - agent off → every new customer message counts; agent answered → it does not; agent skipped (daily limit, not configured, paused) → it counts (safety net);
  - a staff member opened it but did not reply → still counts until someone replies;
  - a closing "شكراً" counts until someone replies (the price of no close button);
  - while an agent turn is running (a few seconds) the count may show and then clear.
- Tab title: `(n) …` on every app page, including the customers list (which today shows its own count; it switches to this one so a tab never shows two different numbers).
- Rail: the Inbox icon goes to `/inbox`, with a dot when n > 0. The dot and the tab title stay live on **every** app page through one light, app-wide count poll (every 15 s while the tab is visible, stopped while hidden, rate-limited like other reads), so a receptionist on a customer page still sees a new chat arrive.
- `/` (today an empty placeholder "until the Inbox") redirects to `/inbox`, so staff land in the inbox after sign-in. The rail's "performance" item, which also pointed to `/`, is hidden until the dashboard part (7).

### 5.3 The open conversation
- Header: customer name (tap → customer info panel), channel chip.
- Messages: the existing message list (bubbles, sender label, agent label + sources, time) plus date separators.
- Agent banner and "أعد التشغيل للـ Agent" exactly as on the customer page (5a).
- Composer: the existing staff reply (Enter sends, Shift+Enter new line). Saved replies open from a **⚡ button** next to the box, or by typing `/` at the start of the box (WhatsApp Business habit); on the Arabic keyboard layout the same key types "ظ", so "ظ" alone at the start also opens the list. The list filters by what follows; choosing one inserts its body into the box (it is not sent automatically, so the staff member can edit it).
- Opening marks the conversation read (5.1).
- Customer info panel (slides in): name, phone/email, "زائر الموقع" badge, current interest and status, next step, last notes (read-only), and "افتح صفحة العميل". Editing stays on the customer page.

### 5.4 Mobile (narrow screens)
List only; tapping opens the conversation full-screen with a back button; the info panel opens full-screen. The URL changes with the open conversation so the browser/phone back button works and a conversation can be linked to (4b notifications will open these links).

### 5.5 Saved replies
- Managed in **الإعدادات ← الردود المحفوظة** (list, add, edit, delete) and reachable from a "إدارة" link at the bottom of the `/` list.
- Owner and staff both manage them; audit `quick_reply.created/updated/deleted` with ids only.
- Seed: three demo replies for the clinic (greeting, location, "we'll get back to you").

### 5.6 Module layout
- `src/modules/inbox/`: the list read and "changed since" read, mark-read, search; `quick-replies.ts`; `actions.ts`.
- `messaging/staff.ts`: opening a conversation marks it read (also from the customer page).
- `src/app/(app)/inbox/…` screens; the conversation pane reuses `MessageList`, `useMessagePolling`, the agent banner and composer from the customer page (extracted into shared components where needed).
- Customers list keeps its filters and counts unchanged.

## 6. Acceptance criteria

1. (Agent off) A visitor writes → within ~3 s the conversation is at the top of the inbox with a green "1" and the grey "لم يُرد" mark; the tab title shows "(1)" on every app page and the rail dot appears. (With the agent on, its reply clears "لم يُرد" within seconds; the conversation stays unread until a person opens it.)
2. A staff member opens it → the green count disappears for the whole team (a second staff member's inbox updates by polling); "لم يُرد" stays until someone replies.
3. The agent hands a conversation over → it is pinned at the top with the orange tag and the reason; after a staff reply it unpins and sorts by time.
4. Filters "غير مقروءة" and "تحتاجك" show exactly those conversations with correct counts; search by name and by phone works inside a filter.
5. Typing `/` shows saved replies; choosing one fills the box without sending; staff can edit then send.
6. Saved replies: add/edit/delete by owner and staff; 101st → refused; another workspace's id → not found.
7. On a phone-size screen: list → conversation full screen → back returns to the list at the same place.
8. Opening a conversation from the customer page also marks it read.
8b. (Agent on) A conversation the agent answered fully shows a green unread badge in the list but does **not** raise the tab title "(n)" or the rail dot; a conversation it handed over does.
9. Isolation: workspace B cannot list, read, mark read or see the saved replies of workspace A (404/empty).
10. No message text in logs, audit or activity; saved-reply audit carries ids only.
11. typecheck, lint, build, all tests; browser run with two staff contexts + a visitor in Arabic and English, with screenshots.

## 7. Calls I made (owner can override)

- Pinned "تحتاجك" conversations are ordered newest first among themselves (not oldest first).
- The last-message preview shows any sender's last message, prefixed for staff/agent.
- Reading from the customer page also counts as read (one team, one state).
- Saved replies: 100 per workspace, title up to 60, body up to 2000; real delete.
- The info panel is read-only; editing stays on the customer page.
- No sound or browser notifications in 4a.
- `/` redirects to `/inbox`; the "performance" rail item is hidden until Part 7.
- The rail dot and tab title are live on every app page (one count poll every 15 s), and the customers list's tab title uses the same count.
- Saved replies open from a ⚡ button as well as `/` (and "ظ", the same key on the Arabic layout).
- Page size 50; polling intervals the same as 3a (3 s active / 15 s idle / stopped while hidden).

## 8. Left to the builder

Exact query shapes and cursor format for the "changed since" read; whether the open conversation lives at `/inbox/[conversationId]` or `/inbox?c=…`; component extraction from the customer page; visual details within the existing glass visual direction (owner wants it to feel premium — soft transitions when opening a conversation and the info panel); avatar colours; empty states.

## 9. Open before launch (not blocking 4a)

Notifications and out-of-hours (4b); per-user assignment if teams grow; load testing the list with thousands of conversations; moving from polling to push if hosting allows.
