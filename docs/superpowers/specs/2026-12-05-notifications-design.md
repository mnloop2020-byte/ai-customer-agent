# Part 4b — Notifications Design

> **Date:** 2026-12-05
> **Status:** Draft — awaiting the owner's approval
> **Depends on:** [Product decisions](2026-11-20-product-decisions-design.md) §5–6, [Agent + catalog](2026-11-30-agent-catalog-design.md), [Inbox](2026-11-30-inbox-design.md). 4a is merged into `main` (`69f4d53`); 5a max_tokens fix merged (`5547af0`).
> **Branch:** `feat/notifications` from `main` (`5547af0`)
> **Next step after approval:** implementation plan, then step-by-step execution with the owner.

---

## 1. Intent

اليوم "تحتاجك" تظهر فقط لمن يفتح التطبيق: نقطة في الشريط الجانبي ورقم في عنوان التبويب. صاحب المنشأة في اجتماع أو خارج المحل لا يعرف أن عميلاً ينتظره، فيبقى العميل بلا رد. قرار المنتج: **تنبيه فوري للتحويلات بدون قيود قوالب WhatsApp**، عبر ثلاث قنوات MVP: داخل التطبيق، البريد، Push (PWA).

The product decisions put four things in Part 4; 4a built the inbox and saved replies. Earlier notes listed notifications, out-of-hours, assignment and the assistant panel under 4b. **Owner decision (2026-12-05): 4b = notifications only**; the other three become later parts.

## 2. Goals / Non-goals / Anti-goals

### Goals
- **متى يرنّ الجوال** (اقتراح قبله المالك): في حالتين فقط —
  1. الـ Agent حوّل المحادثة لإنسان (`needsHuman`): طلب موظف، شكوى، سؤال بلا جواب، رد محجوب بالـ guard.
  2. رسالة عميل **لن يرد عليها أحد غير إنسان**: الـ Agent مطفأ في المنشأة، أو موقوف في هذه المحادثة، أو غير مُعدّ، أو وصل حده اليومي، أو فشل.
- **لا تنبيه** عندما يجيب الـ Agent بنجاح (تبقى "غير مقروءة" في الـ Inbox فقط كما في 4a).
- **تنبيه واحد لكل محادثة** حتى يفتحها أحد الفريق أو يرد عليها (5 رسائل متتالية = تنبيه واحد).
- **المستلمون:** كل أعضاء المنشأة (owner + staff) — امتداد لقرار 4a "فريق واحد بلا إسناد". كل شخص يتحكم بقنواته لنفسه.
- **القنوات:**
  - **Push (PWA):** إشعار على الجوال/الكمبيوتر حتى والتطبيق مغلق. الضغط عليه يفتح المحادثة نفسها.
  - **البريد:** يُرسل **فوراً** مع الـ Push (قرار المالك: الخيار 1). كل شخص يستطيع إيقافه لنفسه.
  - **داخل التطبيق:** صوت تنبيه عندما يزيد عدد "تحتاجك" والتبويب مفتوح.
- التطبيق **قابل للتثبيت** (PWA: manifest + أيقونات + service worker) — شرط للـ Push على iPhone.
- صفحة **إعدادات التنبيهات** لكل مستخدم.
- **التوسّع** (طلب المالك): يبقى صحيحاً وخفيفاً مع عدد كبير من المنشآت — القواعد في §5.9.

### Non-goals (later parts)
- سلوك خارج ساعات العمل (رد خاص للعميل، قائمة اليوم التالي) — جزء لاحق. في 4b فقط: الـ Push خارج ساعات العمل يصل **صامتاً** (§5.4).
- إسناد المحادثات لموظف، ولوحة المساعد.
- بريد التذكير المتأخر ("لم يفتحها أحد منذ 15 دقيقة") — يحتاج worker؛ يأتي بعد 3b (الخيار 2 الذي أُجّل).
- تنبيه المالك عبر WhatsApp، والملخص اليومي — بعد الـ MVP (قرارات المنتج).
- ساعات صمت داخل التطبيق، أو تفضيلات لكل نوع حدث.
- عمل التطبيق بدون إنترنت (offline caching).
- إعادة محاولة الإرسال عند الفشل (تأتي مع الـ worker، الطريقة B).

### Anti-goals (فشل حتى لو عمل تقنياً)
- **عميل ينتظر ولا يصل تنبيه لأحد** في الحالتين أعلاه.
- **إزعاج:** تنبيه لكل رسالة، أو تنبيه بينما الموظف يرى المحادثة أمامه، أو تنبيه لمحادثة أجاب عنها الـ Agent.
- تنبيه يصل لعضو منشأة أخرى، أو لعضو أُزيل من المنشأة.
- نص رسالة العميل على شاشة القفل أو في البريد أو السجلات.
- تنبيه يفتح صفحة "غير موجود" لأن المنشأة النشطة مختلفة.
- خادمنا يرسل طلبات لعناوين يختارها المستخدم (SSRF عبر عنوان اشتراك Push مزيّف).

## 3. Constraints

- Everything in `CLAUDE.md`: tenancy through `scopedDb` (new tenant tables in `TENANT_MODELS`, `workspaceId` + composite FKs), i18n `ar`/`en` with logical classes, thin routes/actions, TDD, `prisma migrate dev` only, logs with ids only.
- Hosting is not decided: no long-lived connections, no always-on worker; works on serverless. Work after the response runs in `after()` like the agent turn.
- Web Push needs a **secure context**: `localhost` works in development; a phone on the LAN over plain HTTP does not (testing on a real phone needs HTTPS — a tunnel or a deployed preview).
- iPhone: Push works only for an app **installed to the home screen** (iOS 16.4+). The settings page must say so.
- One new runtime dependency is justified: `web-push` (Web Push encryption and VAPID signing are not something to hand-write). Pin the exact version.
- The agent's own logic (`turn.ts`, `compose.ts`, `guard.ts`) does not change; notifications hook in around it.

## 4. Approaches

| | Approach | Trade-off | Decision |
|---|---|---|---|
| **A** | **Send at the moment of the event**, in `after()` after the message/agent transaction commits; dedupe with an atomic flag on the conversation; Push via `web-push`, email via `sendEmail`. | Simple, fits the current stack, no new infrastructure. A failed send is logged, not retried — the conversation still shows in the inbox, so nothing is lost. | **Chosen (owner, 2026-12-05)** |
| B | Outbox table + background worker that sends and retries. | More reliable at high volume; needs an always-on process, tied to the undecided hosting. Will exist in 3b. | Later: `notify()` is the single entry point, so moving to B changes only its inside. |
| C | Third-party push service (OneSignal, Firebase). | Less code; a third party sees alert data (PDPL review), extra account and dependency, nothing `web-push` cannot do for free. | Rejected |

## 5. Design

### 5.1 When an alert is considered

One place decides: `considerAlert(workspaceId, triggerMessageId)` in a new module `src/modules/notifications`. It runs **after** the processing of every customer message has finished:

- `scheduleAgentTurn` (agent/trigger.ts) changes from "run the turn" to "run the turn, then `considerAlert`", inside the same `after()`. It already runs for every customer message (web chat start and later messages), including when the agent is off (`runAgentTurn` returns early) — so both cases go through one path, and the alert sees the state *after* the agent had its chance.
- A thrown error in the turn must not stop `considerAlert` (try/finally).
- Future channels (WhatsApp in 3b) must call the same `considerAlert` after their inbound processing; it is channel-agnostic.

`considerAlert` reads the conversation and alerts when **all** hold:
1. The trigger is still the **latest** customer message in the conversation (otherwise the newer message's own processing decides — this avoids alerting while the agent is still answering the newer message).
2. The conversation needs a person: `needsHuman`, **or** `awaitingReply` (the last message is still the customer's — nobody answered).
3. The team has not already seen it: `lastReadSeq < trigger.seq`.
4. **Nobody is watching it right now** (§5.1.1).
5. No alert is pending for this conversation (§5.2).

#### 5.1.1 "Someone is watching" (owner decision, 2026-12-05)

Rule 3 alone does not protect a watched conversation when the agent will not answer (agent off, or paused after a staff reply — the normal live chat): `considerAlert` runs well under a second after the message, while the open pane reports "read" only on its next poll (up to 3 s + debounce). Without this rule every customer reply in a live staff chat would ring every member, including the one typing.

- Every poll of an open conversation pane (inbox or customer page — the existing `seq > last seen` request, every 3 s while visible) also sets a short-lived **watch mark** for that conversation in **Redis** (key per workspace + conversation). **TTL 30 s**, because a quiet open pane polls only every 15 s (`IDLE_DELAY_MS` in `shared/ui/chat/polling.ts`; 3 s only after a recent message) — a shorter TTL would expire between polls and alert a watched conversation. Cost: after a pane closes, alerts resume within ≤ 30 s. If the server slows the pane with Retry-After, the mark may expire and an alert is sent (the safe side). No extra request, no database write.
- `considerAlert` skips the alert while a watch mark exists. Closing the pane, hiding the tab or losing the connection lets the mark expire, and alerts resume.
- Only an **attended** pane sets the mark (owner decision, 2026-12-05): the tab is visible (the poll already stops when hidden), the window has focus, **and** there was user input (pointer, key, touch, scroll) in the last 2 minutes. A pane left open on an unattended computer (lunch break) does not set it, so alerts still go out. The poll request carries a flag ("attended") and the server sets the mark only then. (Read marking from 4a is unchanged.) The mark is per conversation, team-wide — one person watching is enough, like read state.
- Redis unavailable → treat as "nobody watching" (alert rather than miss a customer) and log a warning.

Owner rejected: a fixed quiet period after a staff reply (a customer could wait unseen if the staff member left), and accepting the noise.

Why state-based and not "on handoff" + "on agent off": one rule covers handoff, agent off, paused, not configured, daily limit and model failure — including future cases — without touching each branch of `turn.ts`.

### 5.2 One alert per conversation

New column `conversation.alertPendingSince DateTime?` (name is the builder's).

- **Set** atomically: `UPDATE … SET alertPendingSince = now() WHERE id = ? AND alertPendingSince IS NULL` — only the caller whose update changed a row sends. Safe with several servers and concurrent messages.
- **Cleared** when the team engages:
  - `markConversationRead` moves `lastReadSeq` (someone opened it),
  - a staff reply (`messaging/staff.ts`, same transaction that clears `needsHuman`),
  - "resume agent" (also clears `needsHuman`).
- After it is cleared, the next qualifying customer message alerts again (WhatsApp behaviour).

Not shown in the UI; it is only the dedupe mark. Unread/attention logic from 4a is unchanged.

### 5.3 Recipients and preferences

- Recipients: every `member` of the workspace at send time (owner and staff). A removed member gets nothing (their subscriptions are deleted with the membership — cascade).
- Per-member preference: **email on/off**. Default (owner decision, 2026-12-05): **on for the owner role, off for staff** — staff usually sit at the app (sound + Push), the owner is the one away; a business with the agent off would otherwise flood every staff inbox. Anyone can change their own setting. Stored in a new tenant table (e.g. `notification_settings`: `workspaceId`, `memberId`, `emailEnabled`), row created lazily; missing row = defaults.
- Push is per **device**: a device receives Push when it has a subscription. Turning Push off on a device for one workspace deletes **that workspace's row only** on the server; the browser subscription itself is kept, because the same endpoint may serve the user's other workspaces (the browser `unsubscribe()` is called only when no workspace of this user uses it any more).
- **Signing out stops Push on that device** (my call, for shared/handed-over phones): on sign-out the client sends its endpoint and the server deletes this user's rows for that endpoint in **all** their workspaces, then the browser unsubscribes. Done in the app's sign-out flow before/alongside the Better Auth sign-out call (no direct auth-table writes). A session that simply expires is not tracked in 4b (later: link subscriptions to sessions).
- In-app sound is per device/browser (local setting, default on), not stored on the server.
- A user in two workspaces has separate settings and subscriptions per workspace.

### 5.4 Push

- Library `web-push`. Keys from env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` or https URL). Validated in `shared/config/env`; when missing, Push is off (settings page says "not available") and email/in-app still work — like the agent without an OpenRouter key. The public key reaches the browser from the server (prop), not via `NEXT_PUBLIC_*`, so it can change without a rebuild.
- New tenant table `push_subscription`: `workspaceId`, `memberId`, `endpoint`, `p256dh`, `auth`, `createdAt`, `lastSuccessAt`; unique `(workspaceId, endpoint)`; composite FK to member, cascade on delete. Subscribing again from the same device updates the row (upsert by endpoint).
- **Limit:** 10 devices per member per workspace; subscribing an 11th removes the oldest.
- **SSRF guard:** `endpoint` must be `https:` and its host must belong to a known push service (Google FCM, Mozilla, Apple, Microsoft WNS — exact host list is the builder's, from current docs); length-limited. Anything else → VALIDATION.
- **Outside working hours** (owner decision, 2026-12-05): when the workspace's opening hours (`agent/hours.ts`, in the workspace time zone) say "closed" at send time, each member's own setting decides how the Push is shown:
  - **Silent** (default): `silent: true` in the service worker — listed, no sound, no vibration.
  - **Normal with two vibrations**: a normal notification with a two-pulse pattern (e.g. `vibrate: [200, 150, 200]`).
  Email is unchanged. A workspace with no hours set counts as open. The setting is per member per workspace (stored with the email preference), not per device.
  **Platform limits (tell the user on the settings page):** a web app cannot vibrate without sound — "normal" follows the phone's own sound settings; Android usually honours the vibration pattern; iPhone ignores the pattern and uses its normal alert; desktops do not vibrate. Whether iOS honours `silent` must be checked during the build; if not, record it as a known limit.
- Send: `urgency: "high"` (`normal` when silent), short TTL (e.g. 1 hour — an alert older than that is not useful), payload encrypted by `web-push`.
- Response **404/410** → delete that subscription. Other failures → log (ids + status code), keep it.
- **Test button** on the settings page sends a test Push to this device only (rate-limited, e.g. 5 per minute per member).

### 5.5 Service worker and PWA

- `src/app/manifest.ts` (Next.js metadata convention): name, short name, `start_url: "/inbox"`, `display: "standalone"`, theme colour from the visual direction, 192/512 icons (+ maskable). Language/direction from the default locale.
- `public/sw.js`: handles **only** `push` (show the notification) and `notificationclick` (focus an open app window on the target URL, or open one). No caching, no offline mode. Registered from the app layout for signed-in users (scope `/`, `updateViaCache: "none"`).
- Notifications use `tag = conversationId`, so a second alert for the same conversation replaces the first instead of stacking.
- **iPhone hint:** on iOS Safari when not installed, the settings page shows "Add to Home Screen first" (share → Add to Home Screen).

### 5.6 What an alert says

No message text anywhere (lock screen, email, logs). Content (in the **recipient's** language, `user.locale`):

- **Title:** workspace name.
- **Body:** contact display name + reason, e.g. «سارة تطلب موظفاً» / «سؤال لم يجد الـ Agent جوابه» / «رسالة جديدة تنتظر رداً» (one text per `needsHumanReason`, plus one for "nobody answered"). Exact wording via the i18n files.
- **Link:** opens the conversation in the right workspace — e.g. `/inbox/<conversationId>?w=<workspaceId>`; if `w` is not the active workspace and the user is a member, switch to it (reuse `workspaces/switch.ts`), then open. Not a member → normal NOT_FOUND. (Mechanism is the builder's; the behaviour is fixed.)
- **Email:** same content + a button to the link + a footer link to the notification settings. Subject = title + reason. Plain, small HTML + text version.

Contact display name on the lock screen is a deliberate trade-off: without it the alert is not actionable (WhatsApp shows names too). It is the only personal data in an alert.

### 5.7 In-app sound

The app-wide attention poll from 4a (`use-attention.ts`, 15 s, visible tab only) also returns the number of conversations with an **alert pending** (`alertPendingSince` set — §5.2). When that number **increases** and the device's sound setting is on, play a short sound. (My call: not the attention count itself — `awaitingReply` is true for the 2–5 s before the agent answers, so the sound would sometimes ring for a conversation the agent answered.) The rail dot and tab title keep using the attention count exactly as in 4a. No browser `Notification` from the page — system notifications come only from Push, so a device with Push never shows two. Up to 15 s delay is accepted. Browsers block sound before any user interaction on the page; that is acceptable (the user has interacted with an app they are logged into).

### 5.8 Settings page

`/settings/notifications`, for owner and staff, in the existing settings navigation:
- **This device:** Push on/off (asks the browser for permission on first enable; shows "blocked in browser settings" when denied; "not supported" / iPhone hint when relevant) + "Send test".
- **Email:** on/off, showing the address it goes to.
- **Outside working hours:** Silent (default) / Normal with two vibrations, with a one-line note on the platform limits (§5.4).
- **Sound in the app:** on/off (this browser).

### 5.9 Scale rules (owner requirement)

1. **Cost follows events, not workspaces.** Nothing loops over all workspaces; work happens only when a customer message arrives in one workspace.
2. **Tenant isolation.** New tables are tenant tables through `scopedDb` with `workspaceId` + composite FKs; recipients are read inside the workspace scope.
3. **Atomic dedupe** (§5.2) — correct with many servers and concurrent messages.
4. **One entry point.** Callers use `considerAlert` only; channels are adapters (`push`, `email`) behind `notify()`. Moving to an outbox + worker (approach B) changes the inside of `notify()` only.
5. **Bounded tables.** 10 devices per member, dead subscriptions deleted on 404/410, cascade on member removal.
6. The watch mark (§5.1.1) lives in Redis with a TTL: no database writes from polling, nothing to clean up.
7. Sends to the recipients of one alert run in parallel, bounded (e.g. `Promise.allSettled`), so one slow push service does not block the others.

Honest limit: this is comfortable for hundreds of active workspaces. At thousands with heavy traffic, approach B (retries, spreading load) is needed; rule 4 keeps that a local change.

### 5.10 Security, privacy, logs

- Subscription `endpoint`/`p256dh`/`auth` are secrets: never logged, never returned to other members, never in audit.
- Logs: workspaceId, conversationId, memberId, channel, outcome (`sent` / `failed:<status>` / `removed`), counts. No names, emails, text.
- Subscribe/unsubscribe/settings change: server actions through `requireWorkspaceContext`; a member manages only their own subscriptions and settings.
- PDPL: push payloads go encrypted through browser push services (Google/Apple/Mozilla/Microsoft) — they cannot read them; the email provider sees the contact's display name. Add to the pre-launch PDPL review.
- Known false-alarm source: the free test model mislabels answered questions as "needs you" (5a test notes). With 4b each mislabel becomes a Push. The paid-model (Haiku) test is still pending before any real business; if it also mislabels, a code-level outcome sanity check is considered then.

### 5.11 Testing

- Inject a `PushSender` (like `ModelClient`): tests use a fake that records calls and can answer 201 / 410 / 500. Tests never reach a real push service.
- Email via the existing memory transport (`getMemoryOutbox`).
- `after()` via the existing queue helper (`flushAfter`).
- Cover: each trigger case (handoff, agent off, paused, failed, answered → none), latest-message rule, already-read rule, watch mark (set only by an attended pane's poll, expires, Redis down → alert), outside working hours per member setting (silent default / two vibrations; time-zone aware, no hours = open), email defaults by role, dedupe under concurrency, clearing on read/reply/resume, recipients (removed member, other workspace), preferences, 404/410 removal, 10-device limit, SSRF guard, no PII in logs, link switches workspace.
- Manual: real Push on desktop Chrome (localhost) and, before launch, on Android and an installed iPhone over HTTPS.

## 6. Acceptance checks

1. Agent hands off → every member with Push gets one notification within seconds; email arrives in Mailpit; clicking opens that conversation.
2. Agent off → customer sends 5 messages → one notification, one email per member.
3. Someone opens the conversation → the next customer message alerts again.
4. Agent answers successfully → no notification, no email.
5. Live chat: a staff member has the conversation open and replies (agent paused) → the customer's next replies do not alert anyone. She closes it → the next customer message alerts.
6. Email turned off for one member → they get Push only; others unchanged.
7. A removed member gets nothing; their subscriptions are gone.
8. A user in two workspaces clicks an alert from the non-active one → lands in the right conversation.
9. Inbox open in a tab → sound plays when an alert is sent; no sound for a message the agent answers.
10. No message text in notifications, emails, or logs.
11. Sign out on a device → no more Push there, from any workspace; other devices unaffected.
12. Outside working hours → with the default setting the notification arrives without sound/vibration; a member who chose "normal with two vibrations" gets a normal alert that vibrates twice on Android.
13. A conversation left open on an idle computer (no input for 2+ minutes) → new customer messages still alert.
14. New member defaults: owner gets email, staff do not.

Known limits (not failures): desktop Push needs the browser running; nobody is reminded about a conversation that was opened but not answered (reminder needs the 3b worker; the inbox keeps it pinned/"لم يُرد").

## 7. Left to the builder

Column/table names, the exact push-service host allowlist (from current docs), TTL value, icon artwork (simple, from the visual direction), sound file (short, small, licence-free or generated), alert wording per reason (Arabic and English), email template layout, how the `w` parameter switches workspace, where the service worker is registered, file split inside `src/modules/notifications`.

## 8. Later

Reminder email after N minutes (needs the 3b worker) · move sending to outbox + worker · quiet hours and per-event preferences · out-of-hours behaviour · assignment ("alert only the assignee") · WhatsApp alerts to the owner · daily summary.
