# Part 4b — Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner preference:** executed inline, one task at a time; explain each task to the owner **in Arabic** before and after; wait for the owner's go-ahead ("ok / ابدأ / اكمل") before the next task.

**Goal:** Alert the team — Push (installable PWA), email and an in-app sound — when a customer needs a person (agent handoff, or a message nobody but a person will answer), once per conversation, never while someone is actively watching it.

**Architecture:** A new `src/modules/notifications` module. `considerAlert` runs in the same `after()` as the agent turn (after it), decides from the conversation's state (latest message, needs a person, unread, not watched, not already pending) and sets `conversation.alertPendingSince` atomically; only the winner calls `notify()`, which fans out to channel adapters (`web-push`, `sendEmail`). The watch mark is a Redis key with a TTL, set by an attended pane's existing poll. Team engagement (read, staff reply, resume) clears the pending mark.

**Tech Stack:** As Parts 1–5a/4a (Next.js 16.2.4, Prisma 7.8, Better Auth, next-intl, Zod 4, Vitest, Redis/ioredis). **One new dependency: `web-push` 4.0.0** (exact pin; `@types/web-push` as dev dependency if the package has no types).

**Spec:** [docs/superpowers/specs/2026-12-05-notifications-design.md](../specs/2026-12-05-notifications-design.md)

## Global Constraints

- Everything in `CLAUDE.md` and earlier plans: branch `feat/notifications`, commit attribution line, **no push without the owner (repo public)**, i18n `ar`/`en` same keys, logical classes only, thin routes/actions/components, TDD, `prisma migrate dev` only then `npx prisma generate` + `npm run db:test:prepare`, **owner restarts `npm run dev` after `prisma generate`**.
- Commit only when `npx vitest run` exits 0; also `npm run typecheck` and `npm run lint` before the final task.
- Alert = (trigger is the latest INBOUND message) ∧ (`needsHuman` ∨ `awaitingReply`) ∧ (`lastReadSeq < trigger.seq`) ∧ (no watch mark) ∧ (`alertPendingSince IS NULL`, set atomically by this call).
- Pending cleared by: `markConversationRead` when it moves `lastReadSeq`; `sendStaffMessage`; `resumeAgent`.
- Watch mark: Redis key `watch:<workspaceId>:<conversationId>`, **TTL 30 s**, set only when the poll says `attended=1`. Attended (client) = tab visible ∧ window focused ∧ input (pointer/key/touch/scroll) within **2 min**. Redis error on read → "not watched" + `logger.warn`.
- Recipients: every `member` of the workspace at send time. Email default **on for role `owner`, off for `member` (staff)**; missing settings row = default. Outside-hours style per member per workspace: `SILENT` (default) | `VIBRATE` (`vibrate: [200, 150, 200]`). No hours set → open.
- Push: VAPID env `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (all three or none; none → Push unavailable, email/in-app still work). Public key passed from the server as a prop. `TTL` **3600 s**; `urgency` `high` (`normal` when silent). 404/410 → delete row. **10** subscriptions per member per workspace (11th evicts oldest). Endpoint: `https:`, ≤ **1024** chars, host in the push-service allowlist (verify current hosts at build time: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com`). Test push: **5 per minute per member** (`checkRateLimit`).
- Content: title = workspace name; body = contact display name + reason text (recipient's `user.locale`); **never message text**; `tag` = conversationId; link = `/open/<workspaceId>/<conversationId>` (absolute with `BETTER_AUTH_URL` in email).
- Logs: ids, channel, outcome, counts only. Never endpoint/keys, names, emails, text.
- In-app sound: plays when the number of conversations with an alert pending **increases** (not the attention count); per-browser setting in `localStorage`, default on.

## Review Focus

1. **Live chat with the agent paused**: a staff member has the conversation open and active, the customer replies within a second → no Push/email to anyone. Test in Task 3 (`markWatched` then `considerAlert` → `"watched"`).
2. **Five customer messages in a burst with overlapping `after()` runs** → exactly one alert. Test in Task 3 (concurrent `considerAlert` calls → one `notify`).
3. **The agent turn throws or the model is down** → the customer still alerts the team. Test in Task 3 (`runAgentTurn` mocked to throw → `considerAlert` still called).
4. **A crafted subscription endpoint** (`http://localhost`, `https://169.254.169.254/…`, `https://evil.example/fcm.googleapis.com`) → VALIDATION, nothing stored, no request leaves the server. Test in Task 1.
5. **Signing out / removal**: a user in two workspaces signs out on a device → that endpoint receives nothing from either; a removed member receives nothing. Tests in Task 1 (cascade, remove-everywhere) and Task 2 (recipients read at send time).

---

### Task 0: Ledger

Create `.superpowers/sdd/2026-12-05-notifications/progress.md` (first line `# SDD ledger — plan: docs/superpowers/plans/2026-12-05-notifications.md`), note the owner preference, and a pre-flight scan of the Interfaces blocks below.

---

### Task 1: Schema, preferences and device subscriptions

**Files:** Modify `prisma/schema.prisma`, `src/shared/db/scoped.ts`, `src/shared/config/env.ts`, `.env.example`, `package.json`. Create `src/modules/notifications/preferences.ts`, `src/modules/notifications/subscriptions.ts`, `src/modules/notifications/endpoint.ts`, `tests/integration/notification-preferences.test.ts`, `tests/unit/push-endpoint.test.ts`. Migration `prisma migrate dev --name notifications`.

**Interfaces:**
- Produces (schema):
  - `conversation.alertPendingSince DateTime?`
  - `enum OutsideHoursStyle { SILENT VIBRATE }`
  - `NotificationSettings` (`notification_settings`): `id`, `workspaceId`, `memberId`, `emailEnabled Boolean`, `outsideHours OutsideHoursStyle @default(SILENT)`, `updatedAt`; `@@unique([workspaceId, memberId])`, `@@unique([workspaceId, id])`.
  - `PushSubscription` (`push_subscription`): `id`, `workspaceId`, `memberId`, `endpoint`, `p256dh`, `auth`, `createdAt`, `lastSuccessAt DateTime?`; `@@unique([workspaceId, endpoint])`, `@@index([workspaceId, memberId])`, `@@unique([workspaceId, id])`.
  - Both: FK to Organization `onDelete: Cascade`; composite FK `[workspaceId, memberId] → Member[organizationId, id]` `onDelete: Cascade` (cascade — no hand edit needed; read the generated SQL: the `crm_core` SetNull FKs must not change). Register in `TENANT_MODELS`; back-relations `tenantNotificationSettings`, `tenantPushSubscriptions` (Organization) and `notificationSettings`, `pushSubscriptions` (Member) in `TENANT_RELATIONS`.
- Produces (env): optional `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; `superRefine`: all three or none. `.env.example` documents `npx web-push generate-vapid-keys`.
- Produces: `validatePushEndpoint(endpoint: string): URL` (throws `AppError("VALIDATION")`) in `endpoint.ts`.
- Produces in `preferences.ts`:
  - `type MyNotificationSettings = { emailEnabled: boolean; outsideHours: "SILENT" | "VIBRATE"; email: string }`
  - `getMyNotificationSettings(headers: Headers): Promise<MyNotificationSettings>` (defaults by role when no row)
  - `saveMyNotificationSettings(headers: Headers, input: { emailEnabled: boolean; outsideHours: "SILENT" | "VIBRATE" }): Promise<void>` (upsert own row)
  - `settingsForMembers(workspaceId: string, members: Array<{ memberId: string; role: string }>): Promise<Map<string, { emailEnabled: boolean; outsideHours: "SILENT" | "VIBRATE" }>>` (used by Task 2; defaults applied)
- Produces in `subscriptions.ts`:
  - `type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } }` (Zod: keys base64url, ≤ 200 chars)
  - `saveMyPushSubscription(headers, input): Promise<void>` — upsert by `(workspaceId, endpoint)` (re-binds to the current member), then evict oldest beyond 10
  - `removeMyPushSubscription(headers, endpoint: string): Promise<{ stillUsedElsewhere: boolean }>` — this workspace's row only; `stillUsedElsewhere` = same user has the endpoint in another workspace (the client calls browser `unsubscribe()` only when false)
  - `removeMyDeviceEverywhere(headers, endpoint: string): Promise<void>` — the user's rows for that endpoint in **all** their workspaces (loop memberships, `scopedDb` per workspace)
  - `hasMyPushSubscription(headers, endpoint: string): Promise<boolean>`
  - Server actions in `src/modules/notifications/actions.ts`, named `<function>Action` (`saveMyNotificationSettingsAction`, `saveMyPushSubscriptionAction`, `removeMyPushSubscriptionAction`, `removeMyDeviceEverywhereAction`, `hasMyPushSubscriptionAction`), via the existing `run` / `ActionResult` pattern (`src/modules/workspaces/actions.ts`).

- [ ] **Step 1: Failing tests**
```ts
// unit: push-endpoint
test("accepts https endpoints of known push services", () => {}); // fcm.googleapis.com/fcm/send/x, web.push.apple.com/x, updates.push.services.mozilla.com/wpush/v2/x, wns2-par02p.notify.windows.com/w/?token=x
test("rejects http, other hosts, look-alike hosts, userinfo, ports and long URLs", () => {}); // http://fcm.googleapis.com, https://localhost, https://169.254.169.254, https://fcm.googleapis.com.evil.io, https://evil.example/fcm.googleapis.com, https://a@fcm.googleapis.com, https://fcm.googleapis.com:8443, 1025 chars → all throw VALIDATION
// integration
test("defaults: owner email on, staff email off, outside hours SILENT", async () => {});
test("a member saves and reads only their own settings", async () => {});
test("saving a subscription twice keeps one row; an 11th device evicts the oldest", async () => {});
test("a crafted endpoint is refused and nothing is stored", async () => {}); // Review Focus 4
test("removing in one workspace keeps the other and reports stillUsedElsewhere", async () => {});
test("removeMyDeviceEverywhere deletes the endpoint in every workspace of the user only", async () => {}); // Review Focus 5
test("removing a member deletes their settings and subscriptions (cascade)", async () => {});
test("another workspace's rows are invisible (NOT_FOUND / not listed)", async () => {});
test("env: VAPID keys all-or-none", () => {}); // add to tests/unit/env.test.ts
```
- [ ] **Step 2:** Run `npx vitest run tests/unit/push-endpoint.test.ts tests/integration/notification-preferences.test.ts` → FAIL.
- [ ] **Step 3:** `npm install --save-exact web-push@4.0.0`; schema + migration + generate + `db:test:prepare`; implement.
- [ ] **Step 4:** PASS, plus `crm-schema`, `isolation`, `no-direct-tenant-queries`, `env` tests.
- [ ] **Step 5: Commit** `feat: store notification settings and push devices per member`

---

### Task 2: Delivery — `notify()` and its channels

**Files:** Create `src/modules/notifications/notify.ts`, `src/modules/notifications/push.ts`, `src/modules/notifications/content.ts`, `tests/helpers/push.ts`, `tests/integration/notify.test.ts`. Modify `src/modules/agent/hours.ts`, `tests/unit/agent-hours.test.ts`, `src/shared/email/templates.ts`, `src/shared/i18n/messages/{ar,en}.json` (namespace `notifications` + `emails.alert`).

**Interfaces:**
- Produces in `hours.ts`: `isOpenAt(hours: OpeningHours, timeZone: string, now: Date): boolean` — true when `now` (wall clock in `timeZone`) is inside a period (`open ≤ t < close`, `"24:00"` = end of day); **all days empty → true** (no hours set counts as open).
- Produces in `push.ts`:
  - `type PushPayload = { title: string; body: string; url: string; tag: string; silent: boolean; vibrate?: number[] }`
  - `type PushResult = { ok: true } | { ok: false; gone: boolean; status: number | null }`
  - `interface PushSender { send(sub: { endpoint: string; p256dh: string; auth: string }, payload: PushPayload, opts: { urgency: "high" | "normal"; ttl: number }): Promise<PushResult> }`
  - `defaultPushSender(): PushSender | null` — `web-push` with VAPID from env; null when not configured; 404/410 → `gone: true`.
  - `vapidPublicKey(): string | null`
- Produces in `content.ts`: `type AlertReason = "AGENT_UNKNOWN" | "CUSTOMER_REQUEST" | "MEDICAL" | "AGENT_ERROR" | "AWAITING_REPLY"`; `alertText(locale: Locale, input: { workspaceName: string; contactName: string; reason: AlertReason }): { title: string; body: string }`. Templates `emails.alert` (`alertTemplate(locale, { workspaceName, contactName, reasonText, url, settingsUrl })` in `templates.ts`; subject = `{workspaceName}: {reasonText}`; footer links to `/settings/notifications`, no "ignore this email" line).
- Produces in `notify.ts`:
  - `type Alert = { workspaceId: string; conversationId: string; contactName: string; reason: AlertReason }`
  - `type NotifyDeps = { push?: PushSender | null; now?: () => Date }`
  - `notify(alert: Alert, deps?: NotifyDeps): Promise<{ push: number; email: number; failed: number }>` — never throws. Reads members (`prisma.member` + user email/locale) **at send time**, `settingsForMembers`, workspace name/timezone, hours from `agent_settings`; for each member: email if enabled; Push to each of their subscriptions with `silent`/`vibrate`/`urgency` from `isOpenAt` + their `outsideHours`; all sends via `Promise.allSettled`; success → `lastSuccessAt = now`; `gone` → delete row; one `logger.info` with ids and counts.
- Produces test helper `fakePush(answers?: Array<PushResult>): PushSender & { calls: Array<{ endpoint: string; payload: PushPayload; opts: { urgency: string; ttl: number } }> }`.

- [ ] **Step 1: Failing tests**
```ts
// unit: agent-hours
test("isOpenAt: inside, at open, at close, 24:00, two periods, other time zone, no hours → open", () => {}); // Asia/Riyadh 09:00–17:00: 08:59 false, 09:00 true, 17:00 false
// integration: notify
test("owner gets email and push; staff gets push only by default", async () => {});
test("email text: workspace name, contact name, reason, link /open/<ws>/<conv>; no message text", async () => {});
test("push payload: title, body, tag = conversationId, url; silent false and urgency high when open", async () => {});
test("closed: SILENT member → silent true, urgency normal; VIBRATE member → silent false, vibrate [200,150,200]", async () => {});
test("each recipient's own locale is used", async () => {}); // ar owner, en staff
test("410 deletes that subscription; 500 keeps it; success sets lastSuccessAt", async () => {});
test("a member removed before notify() receives nothing", async () => {}); // Review Focus 5
test("no push sender configured → email still sent", async () => {});
test("one failing channel does not stop the others; notify never throws", async () => {});
test("logs carry ids and counts only", async () => {}); // spy logger: no names, emails, endpoints
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + `email`, `i18n` tests.
- [ ] **Step 5: Commit** `feat: deliver alerts by push and email`

---

### Task 3: When to alert — decision, watch mark, clearing, wiring

**Files:** Create `src/modules/notifications/watch.ts`, `src/modules/notifications/consider.ts`, `src/shared/ui/chat/attended.ts`, `tests/integration/consider-alert.test.ts`, `tests/unit/attended.test.ts`. Modify `src/modules/agent/trigger.ts`, `src/modules/inbox/read-state.ts`, `src/modules/messaging/staff.ts` (`sendStaffMessage`, `resumeAgent`, `staffMessagesAfter`), `src/app/api/conversations/[conversationId]/messages/route.ts`, `src/shared/ui/chat/conversation-pane.tsx`, tests touching these.

**Interfaces:**
- Consumes: `notify(alert, deps)` (Task 2).
- Produces in `watch.ts`: `markWatched(workspaceId: string, conversationId: string): Promise<void>` (SET EX 30); `isWatched(workspaceId: string, conversationId: string): Promise<boolean>` (error → false + warn).
- Produces in `consider.ts`: `type AlertDecision = "sent" | "not_latest" | "not_needed" | "already_read" | "watched" | "already_pending"`; `considerAlert(input: { workspaceId: string; triggerMessageId: string }, deps?: NotifyDeps): Promise<AlertDecision | null>` (null = unknown message / error; never throws). Reason = `needsHumanReason` when `needsHuman`, else `"AWAITING_REPLY"`. Atomic: `updateMany({ where: { id, alertPendingSince: null }, data: { alertPendingSince: now } })` → `count === 1` wins; only then `notify`.
- Modifies: `scheduleAgentTurn` → `after(async () => { try { await runAgentTurn(...) } finally { await considerAlert(...) } })`.
- Modifies: `markConversationRead` clears `alertPendingSince` when `lastReadSeq` increased; `sendStaffMessage` and `resumeAgent` clear it in their existing update.
- Modifies: `staffMessagesAfter(headers, conversationId, after, opts?: { attended?: boolean })` → calls `markWatched` when attended; route reads `attended=1`.
- Produces in `attended.ts`: `isAttended(s: { visible: boolean; focused: boolean; lastInputAt: number; now: number }): boolean` (2 min window) and `useAttendedRef(): { current: () => boolean }` (listens to pointerdown/keydown/touchstart/scroll/wheel, passive). `conversation-pane.tsx` adds `&attended=1` to `fetchAfter` when true.

- [ ] **Step 1: Failing tests**
```ts
// unit: attended
test("attended only when visible, focused and input within 2 minutes", () => {}); // 119 s true, 121 s false, hidden false, unfocused false
// integration: consider-alert (fakePush, memory email, after-queue)
test("handoff → sent, reason CUSTOMER_REQUEST", async () => {});
test("agent off → customer message alerts with AWAITING_REPLY", async () => {});
test("agent answered → not_needed, nothing sent", async () => {});
test("agent paused after a staff reply → customer reply alerts", async () => {});
test("an older message's run → not_latest", async () => {});
test("already read up to the message → already_read", async () => {});
test("watched (markWatched) → watched; key TTL is 30 s; key gone → sent", async () => {}); // Review Focus 1; assert redis.ttl in 25..30, then redis.del to simulate expiry
test("Redis error in isWatched → treated as not watched", async () => {});
test("five messages, concurrent considerAlert → exactly one notify", async () => {}); // Review Focus 2
test("read, staff reply and resume each clear the pending mark; next message alerts again", async () => {});
test("runAgentTurn throws → considerAlert still runs", async () => {}); // Review Focus 3, mock runAgentTurn
test("staffMessagesAfter with attended sets the mark; without it does not", async () => {});
test("another workspace's message id → null, nothing sent", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + `agent-turn`, `web-chat-*`, `inbox-read-state`, `agent-staff`, `polling` tests.
- [ ] **Step 5: Commit** `feat: decide when a conversation alerts the team`

---

### Task 4: Installable app — manifest, icons, service worker, open link

**Files:** Create `src/app/manifest.ts`, `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/icon-maskable-512.png`, `public/sw.js`, `src/shared/ui/shell/register-sw.tsx`, `src/app/(app)/open/[workspaceId]/[conversationId]/page.tsx` (+ small client component), `tests/unit/manifest.test.ts`. Modify `src/proxy.ts` (+ `tests/unit/proxy.test.ts`), `src/app/(app)/layout.tsx`.

**Interfaces:**
- Produces: manifest `name`/`short_name` from i18n default locale, `start_url: "/inbox"`, `display: "standalone"`, `dir`/`lang` from default locale, theme colour `#2f62f0` (visual direction `--brand`), the three icons (simple mark on brand colour; generated by a script kept out of the build).
- Produces `sw.js` contract: `push` event reads `PushPayload` JSON → `showNotification(title, { body, tag, silent, vibrate, data: { url }, icon, badge, renotify: true })`; `notificationclick` → focus a client already on `url`, else `clients.openWindow(url)`. No `fetch` handler, no caching.
- Produces: `<RegisterServiceWorker />` registers `/sw.js` (`scope: "/"`, `updateViaCache: "none"`) once for signed-in users; no-op when unsupported.
- Produces route `/open/<workspaceId>/<conversationId>`: active workspace = `workspaceId` → `redirect("/inbox/<conversationId>")`; otherwise a client component calls `switchWorkspaceAction(workspaceId)` then `router.replace`; not a member → NOT_FOUND page. Sign-in redirect keeps the path (`safeNextPath`).
- Modifies `proxy.ts`: `/sw.js` and `/manifest.webmanifest` public; `/sw.js` gets `Cache-Control: no-cache` and `Service-Worker-Allowed: /`.

- [ ] **Step 1: Failing tests**
```ts
test("manifest: standalone, start_url /inbox, icons 192/512/maskable, theme colour", () => {});
test("proxy: /sw.js and /manifest.webmanifest pass without a session", () => {});
test("open link: same workspace → redirect to the conversation", async () => {}); // integration, via a module helper resolveOpenTarget(headers, workspaceId, conversationId): Promise<"redirect" | "switch" | "not_found">
test("open link: other workspace of the user → switch; not a member → not_found", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement (`resolveOpenTarget` lives in `src/modules/notifications/open.ts`). **Step 4:** PASS. Manual: Chrome DevTools → Application shows the manifest and an active service worker; "Install app" offered.
- [ ] **Step 5: Commit** `feat: make the app installable and open alerts in the right workspace`

---

### Task 5: Notification settings page, device subscribe, sign-out

**Files:** Create `src/app/(app)/settings/notifications/page.tsx`, `.../push-device.tsx`, `.../email-and-hours-form.tsx`, `src/shared/ui/push/client.ts` (browser helpers), `tests/unit/push-client.test.ts`, `tests/integration/notification-actions.test.ts`. Modify `src/app/(app)/settings/layout.tsx` (tab), `src/shared/ui/shell/account-menu.tsx`, `src/modules/notifications/actions.ts`, i18n files.

**Interfaces:**
- Consumes: Task 1 functions/actions, `vapidPublicKey()` (Task 2), `defaultPushSender()` (Task 2).
- Produces: `sendTestPushAction(endpoint: string): Promise<ActionResult>` — own subscription only, `checkRateLimit("push-test:<memberId>", { limit: 5, windowSec: 60 })`, payload title = workspace name, body = i18n `notifications.test`.
- Produces in `client.ts`: `urlBase64ToUint8Array(s: string): Uint8Array`; `pushSupport(): "supported" | "unsupported" | "ios-needs-install"` (iOS + not `display-mode: standalone` → `ios-needs-install`); `currentEndpoint(): Promise<string | null>`; `unsubscribeThisDeviceOnSignOut(): Promise<void>` (calls `removeMyDeviceEverywhere` action then `subscription.unsubscribe()`; swallows errors — sign-out must never be blocked).
- Page sections (spec §5.8): this device Push on/off + "Send test" + states (no VAPID → "not available", denied → "blocked in browser settings", unsupported, iOS hint); email on/off with the address; outside working hours Silent / Normal with two vibrations + one-line platform note; in-app sound on/off (`localStorage` key `notify.sound`, default on).
- `account-menu.tsx` sign-out: `await unsubscribeThisDeviceOnSignOut()` before `authClient.signOut()`.

- [ ] **Step 1: Failing tests**
```ts
test("urlBase64ToUint8Array decodes a VAPID key", () => {});
test("pushSupport: iPhone Safari not installed → ios-needs-install; installed → supported", () => {});
test("sendTestPushAction: own device only; 6th within a minute → RATE_LIMITED", async () => {});
test("sendTestPushAction with another member's endpoint → NOT_FOUND, nothing sent", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + `i18n`, `no-physical-direction`. Manual (localhost Chrome): enable Push → test arrives; toggle email; sign out → test no longer arrives.
- [ ] **Step 5: Commit** `feat: let each member choose how they are alerted`

---

### Task 6: In-app sound

**Files:** Create `public/sounds/alert.mp3` (short, small, licence-free or generated; note its source in the ledger), `src/shared/ui/shell/alert-sound.ts`, `tests/unit/alert-sound.test.ts`. Modify `src/modules/inbox/list.ts` (+ test), `src/app/api/inbox/attention/route.ts`, `src/shared/ui/shell/use-attention.ts`, `src/shared/ui/shell/rail.tsx`.

**Interfaces:**
- Produces: `countPendingAlerts(headers: Headers): Promise<number>` (conversations with `alertPendingSince` not null) in `list.ts`; attention route returns `{ count, alerts }`.
- Modifies: `useAttention(initial: { count: number; alerts: number }): { count: number; alerts: number }` (rail adjusts).
- Produces: `shouldPlay(prev: number | null, next: number, enabled: boolean): boolean` (true only when `prev !== null && next > prev && enabled`; first load never plays) and `useAlertSound(alerts: number): void` (reads `localStorage["notify.sound"]`, default on; `audio.play()` errors ignored).

- [ ] **Step 1: Failing tests**
```ts
test("shouldPlay: rises → true; same/falls/first load/disabled → false", () => {});
test("countPendingAlerts counts only conversations with a pending alert, in this workspace", async () => {});
test("attention route returns count and alerts", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + `inbox-list`.
- [ ] **Step 5: Commit** `feat: play a sound in the app when an alert is sent`

---

### Task 7: Docs and acceptance

**Files:** Modify `CLAUDE.md` (a "Notifications (Part 4b)" rule paragraph: rule, pending mark, watch mark, recipients/defaults, no text in alerts, `fakePush`, and "every future inbound channel (WhatsApp, 3b) calls `considerAlert` after its processing"), `.env.example`, ledger.

- [ ] **Step 1:** `npx vitest run`, `npm run typecheck`, `npm run lint`, `npm run build` → all pass.
- [ ] **Step 2:** Acceptance spec §6 checks 1–14 on localhost (desktop Chrome Push, Mailpit for email; a browser script in `.superpowers/tools/` for the multi-step ones). Record evidence in the ledger. Real phone checks (Android vibration, iPhone installed app, iOS `silent`) need HTTPS — list them as pending for the owner if no tunnel is available.
- [ ] **Step 3: Commit** `docs: document notification rules`
