# Part 3d — WhatsApp images & voice + voice-to-text Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner preference:** executed inline, one task at a time; explain each task to the owner **in Arabic** before and after; wait for the owner's go-ahead ("ok / ابدأ / اكمل") before the next task. Start in a fresh session.

**Goal:** Staff see WhatsApp images and hear voice notes in the conversation; voice notes are transcribed and the agent answers the transcript.

**Architecture:** A new `src/modules/media` module: a storage interface (driver chosen by `.env`, `local` now), an OpenAI-compatible STT client, and `prepareConversationMedia`, which downloads (via a Meta media downloader in `whatsapp/media.ts`), stores and transcribes every pending item of a conversation before the agent turn runs. A new tenant table `message_media` holds one row per IMAGE/AUDIO message. The sweep retries what failed, for staff only. Staff fetch files through an authenticated route.

**Tech Stack:** As Parts 1–5a/3b (Next.js 16.2.4, Prisma 7.8, Better Auth, next-intl, Zod 4, Vitest). **No new dependency** (`fetch`, `FormData`, `node:fs/promises`, `node:crypto`).

**Spec:** [docs/superpowers/specs/2026-12-09-media-voice-design.md](../specs/2026-12-09-media-voice-design.md)

## Global Constraints

- Everything in `CLAUDE.md` and earlier plans: branch `feat/media`, commit attribution line, **no push without the owner (repo public)**, i18n `ar`/`en` same keys, logical classes only, thin routes/components, TDD, `prisma migrate dev` only then `npx prisma generate` + `npm run db:test:prepare`, **owner restarts `npm run dev` after `prisma generate`**. Read `node_modules/next/dist/docs/` for route handlers streaming a body before Task 6.
- Commit only when `npx vitest run` exits 0 (full suite ~5 min → run in background); `npm run typecheck` and `npm run lint` before Task 7.
- Env (all optional): `STORAGE_DRIVER` (`local` only for now; default `local`), `STORAGE_LOCAL_DIR` (default `./storage`, git-ignored), `STT_BASE_URL`, `STT_API_KEY`, `STT_MODEL` (all three or none; none → transcription OFF). Dev values: `STT_BASE_URL=https://api.groq.com/openai/v1`, `STT_MODEL=whisper-large-v3-turbo`, key = the owner's new Groq key (move it from `GROQ_API_KEY`).
- Kinds stored: IMAGE and AUDIO only. Size limits: AUDIO **16 MB**, IMAGE **5 MB** (bigger → `TOO_LARGE`, never downloaded past the limit).
- MIME allow-list (stored and served; anything else → `FAILED` code `bad_mime`): `image/jpeg`, `image/png`, `image/webp`, `audio/ogg`, `audio/mpeg`, `audio/mp4`, `audio/aac`, `audio/amr`. Compare on the part before `;` (Meta sends `audio/ogg; codecs=opus`).
- STT request: multipart `POST {STT_BASE_URL}/audio/transcriptions` with `file`, `model`, `response_format=verbose_json`; **no `language`**. `audioSeconds` = `duration` ?? `usage.seconds` ?? null. Transcript trimmed, max **4000** chars.
- Timeouts: Meta lookup + download **15 s**; STT **20 s**. Claim a media row for **60 s**. A turn waits for a row claimed by someone else at most **15 s** (poll every 500 ms). Prepare scope: customer messages after the latest AI/USER message, at most the last **5**.
- Retry (download or STT, one counter): backoff after attempt n = `[1, 5, 15, 60, 240]` minutes; **5** attempts then `FAILED`; never after the message is **7 days** old (media id expired).
- Logs: ids, codes, counts only. Never transcript, caption, media id, Meta URL, STT key, file bytes, file path.

## Review Focus

1. **Voice note, then "؟" two seconds later** → the voice note is transcribed before the "؟" turn builds its history; one reply, about the voice note. Test in Task 4.
2. **STT provider down or rate-limited** → the turn still runs (please-write path), nothing throws; the sweep retries the transcript later and never sends a late agent reply. Tests in Tasks 4 and 5.
3. **Meta URL expired between lookup and download (404)** → look up the media id once more, then download. Test in Task 3.
4. **Someone outside the workspace opens `/api/media/<messageId>`** (other workspace, signed out, guessed id) → 404, same body. Test in Task 6.
5. **Two turns prepare the same voice note at once** → one download, one STT call. Test in Task 4.

---

### Task 0: Ledger

Create `.superpowers/sdd/2026-12-09-media-voice/progress.md` (first line `# SDD ledger — plan: docs/superpowers/plans/2026-12-09-media-voice.md`), note the owner preference and a pre-flight scan of the Interfaces blocks below.

---

### Task 1: Schema, env, storage driver

**Files:** Modify `prisma/schema.prisma`, `src/shared/db/scoped.ts`, `src/shared/config/env.ts`, `.env.example`, `.gitignore` (`/storage`), `tests/unit/env.test.ts`. Create `src/modules/media/storage.ts`, `src/modules/media/types.ts`, `tests/helpers/media.ts`, `tests/unit/media-storage.test.ts`. Migration `prisma migrate dev --name message_media`.

**Interfaces:**
- Produces (schema): `enum MediaStatus { PENDING STORED FAILED TOO_LARGE }`, `enum TranscriptStatus { NONE PENDING DONE FAILED OFF }`. Model `MessageMedia` (`message_media`): `id`, `workspaceId`, `messageId @unique`, `kind MessageContentType` (IMAGE|AUDIO), `providerMediaId String`, `mimeType String?`, `sizeBytes Int?`, `sha256 String?`, `status MediaStatus @default(PENDING)`, `attempts Int @default(0)`, `nextAttemptAt DateTime?`, `claimedUntil DateTime?`, `failureCode String?`, `storageKey String?`, `transcriptStatus TranscriptStatus @default(NONE)`, `transcript String?`, `transcriptModel String?`, `audioSeconds Float?`, `createdAt`, `updatedAt @updatedAt`. `@@unique([workspaceId, id])`; composite FK `(workspaceId, messageId)` → `message(workspaceId, id)` `onDelete: Cascade`; `@@index([status, nextAttemptAt])` and `@@index([transcriptStatus, nextAttemptAt])` (global, sweep). Back-relation `media MessageMedia?` on `Message`. `messageMedia` in `TENANT_MODELS`; Organization back-relation in `TENANT_RELATIONS`. Read the generated SQL: `crm_core` SetNull FKs unchanged.
- Produces in `types.ts`: `MEDIA_MIME_ALLOW: ReadonlySet<string>`, `baseMime(mime: string): string`, `MEDIA_MAX_BYTES: { IMAGE: 5_242_880; AUDIO: 16_777_216 }`, `TRANSCRIPT_MAX = 4000`.
- Produces in `storage.ts`:
  - `type MediaStorage = { put(key: string, bytes: Buffer): Promise<void>; get(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null>; delete(key: string): Promise<void> }`
  - `mediaKey(workspaceId: string, messageId: string): string` → `${workspaceId}/${messageId}`; throws on any id not matching `/^[a-zA-Z0-9_-]+$/`.
  - `localDiskStorage(rootDir: string): MediaStorage` — resolves `join(root, key)` and refuses any path outside `root`; `put` writes to a temp name then renames.
  - `defaultStorage(): MediaStorage` (from env).
- Produces (env): the variables in Global Constraints; `sttConfigured(): boolean`.
- Produces in `tests/helpers/media.ts`: `tempStorage(): Promise<{ storage: MediaStorage; dir: string; cleanup(): Promise<void> }>` (later tasks add fakes here).

- [ ] **Step 1: Failing tests**
```ts
// unit: env
test("STT vars: all three or none; STORAGE_DRIVER only 'local'", () => {});
// unit: media-storage
test("put then get returns the same bytes and size; get of a missing key → null", async () => {});
test("delete removes the file; deleting a missing key does not throw", async () => {});
test("mediaKey rejects '../x', 'a/b', '' ", () => {});
test("a key that resolves outside the root is refused by put/get", async () => {});
test("baseMime('audio/ogg; codecs=opus') === 'audio/ogg' and it is allowed; 'image/svg+xml' is not", () => {});
// integration (existing tenancy-guard / crm-schema suites must still pass)
```
- [ ] **Step 2:** FAIL. **Step 3:** migrate + implement. **Step 4:** PASS (incl. `tenancy-guard`, `crm-schema`).
- [ ] **Step 5: Commit** `feat: add message media table and local file storage`

---

### Task 2: Receive media ids from the webhook

**Files:** Modify `src/modules/whatsapp/payload.ts`, `src/modules/whatsapp/inbound.ts`, `tests/helpers/whatsapp.ts` (`image(id, caption?)`, `audio(id)` content builders), `tests/unit/whatsapp-payload.test.ts`, `tests/integration/whatsapp-inbound.test.ts`.

**Interfaces:**
- Produces: `InboundEvent.media: { kind: "IMAGE" | "AUDIO"; id: string; mimeType: string | null; sha256: string | null } | null` (set for `image` and `audio` items with an `id`; null otherwise, including VIDEO/DOCUMENT/STICKER).
- `receiveMessage` creates `message_media` (`status PENDING`, `transcriptStatus` = `PENDING` for AUDIO, `NONE` for IMAGE) in the same transaction as the message. Duplicate wamid → no second row.

- [ ] **Step 1: Failing tests**
```ts
test("image with id + mime + caption → media {kind:'IMAGE', id, mimeType}; text = caption", () => {});
test("audio with id → media {kind:'AUDIO'}; audio without id → media null, still a message (no 500)", () => {});
test("video/document → media null (3b placeholder unchanged)", () => {});
test("receive image → one message_media row PENDING, transcriptStatus NONE; audio → transcriptStatus PENDING", async () => {});
test("same wamid twice → one message, one media row", async () => {});
test("logs of a media webhook contain no media id or caption", async () => {}); // expectNoPii-style check on logger mock
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat: keep WhatsApp media ids on inbound images and voice notes`

---

### Task 3: Meta downloader and STT client

**Files:** Create `src/modules/whatsapp/media.ts`, `src/modules/media/stt.ts`, `tests/unit/whatsapp-media.test.ts`, `tests/unit/media-stt.test.ts`. Modify `tests/helpers/media.ts`.

**Interfaces:**
- `type DownloadResult = { ok: true; bytes: Buffer; mimeType: string; sizeBytes: number } | { ok: false; retryable: boolean; code: string }`
- `type MediaDownloader = { download(mediaId: string, maxBytes: number): Promise<DownloadResult> }`
- `metaMediaDownloader(opts: { accessToken: string; graphVersion: string; fetchFn?: typeof fetch; timeoutMs?: number }): MediaDownloader`; `defaultMediaDownloader(): MediaDownloader | null` (null when WhatsApp not configured). Flow: `GET /{v}/{mediaId}` → `{url, mime_type, file_size}`; `file_size > maxBytes` → `{ok:false, retryable:false, code:"too_large"}`; `GET url` with Bearer; 404 → one fresh lookup + retry; stream-read and abort past `maxBytes` (`too_large`); non-allow-listed mime → `bad_mime` (permanent). Codes like `whatsapp/client.ts`: Meta code, `http_<status>`, `timeout`, `network`, `invalid_response`; 5xx/429/timeout/network retryable; 190/401/403 permanent.
- `type SttResult = { ok: true; text: string; seconds: number | null; model: string } | { ok: false; retryable: boolean; code: string }`
- `type SttClient = { transcribe(audio: Buffer, mimeType: string): Promise<SttResult> }`
- `openAiCompatibleStt(opts: { baseUrl: string; apiKey: string; model: string; fetchFn?: typeof fetch; timeoutMs?: number }): SttClient`; `defaultSttClient(): SttClient | null`. File name sent: `voice.<ext>` from the base mime (`ogg`, `mp3`, `m4a`, `aac`, `amr`). Errors never carry the key or the response body.
- `tests/helpers/media.ts` adds `fakeDownloader(results?: Record<string, DownloadResult>)` and `fakeStt(result?: SttResult | ((n: number) => SttResult))`, both counting calls (`.calls`).

- [ ] **Step 1: Failing tests**
```ts
test("download: lookup then GET url with Bearer → bytes + base mime", async () => {});
test("download: 404 on the url → one fresh lookup, second url succeeds", async () => {});
test("download: file_size over max → too_large without fetching the url; body over max while streaming → too_large", async () => {});
test("download: image/svg+xml → bad_mime, permanent", async () => {});
test("download: 500 → retryable; 190 → permanent; timeout → retryable 'timeout'", async () => {});
test("stt: sends multipart file/model/response_format=verbose_json and no language field", async () => {});
test("stt: verbose_json {text, duration} → {ok, text trimmed, seconds: duration}; usage.seconds used when no duration", async () => {});
test("stt: 429 and 5xx → retryable; 401 → permanent; error code never contains the key", async () => {});
test("stt: text over 4000 chars is cut to 4000", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat: add WhatsApp media downloader and speech-to-text client`

---

### Task 4: Prepare media before the agent turn; sweep retries

**Files:** Create `src/modules/media/prepare.ts`, `tests/integration/media-prepare.test.ts`. Modify `src/modules/agent/trigger.ts`, `src/modules/whatsapp/sweep.ts`, `tests/integration/sweep.test.ts`.

**Interfaces:**
- `type PrepareDeps = { downloader?: MediaDownloader | null; stt?: SttClient | null; storage?: MediaStorage; now?: () => Date; waitMs?: number }` (defaults from env; `waitMs` default 15 000).
- `prepareConversationMedia(workspaceId: string, conversationId: string, deps?: PrepareDeps): Promise<void>` — never throws. Finds media rows of customer messages after the latest AI/USER message (≤ 5 latest) that are PENDING or whose transcript is PENDING; for each: claim (`updateMany where id and (claimedUntil null or < now) and nextAttemptAt null-or-due → claimedUntil = now+60s, attempts+1`); claimed by another → wait (poll 500 ms) until it is no longer claimed or `waitMs` passes.
- `prepareOne(workspaceId: string, mediaId: string, deps): Promise<void>` — download (if not STORED) → `storage.put(mediaKey(...))` → STORED (`mimeType`, `sizeBytes`, `storageKey`); AUDIO: STT off → `transcriptStatus OFF`; ok → `DONE` + `transcript` + `transcriptModel` + `audioSeconds`; empty text → `DONE` with `""`. Retryable failure → `nextAttemptAt` by backoff, or `FAILED` after 5 attempts; permanent → `FAILED`/`TOO_LARGE` with `failureCode`. Clears `claimedUntil`.
- `retryDueMedia(deps: PrepareDeps, batch: number): Promise<number>` — global (ids only, like the sweep), rows due, attempts < 5, message < 7 days old; runs `prepareOne` scoped to each row's workspace. Never schedules an agent turn.
- `trigger.ts`: `after(async () => { try { await prepareConversationMedia(ws, conv); await runAgentTurn(...) } finally { considerAlert } })` — the conversation id comes from the message (one indexed read).
- `sweep.ts`: new step `media` → `retryDueMedia`; the lost-turn step calls `prepareConversationMedia` before `runAgentTurn`. `SweepResult` gains `media: number`.

- [ ] **Step 1: Failing tests**
```ts
test("voice note: prepare stores the file and the transcript (DONE, seconds, model)", async () => {});
test("image: stored, transcriptStatus stays NONE", async () => {});
test("STT not configured → transcriptStatus OFF, file still stored", async () => {});
test("voice note then '؟': preparing the '؟' conversation transcribes the earlier voice note", async () => {});
test("two prepares at once on one voice note → downloader.calls === 1, stt.calls === 1", async () => {});
test("download retryable failure → attempts 1, nextAttemptAt = now + 1 min; 5th failure → FAILED", async () => {});
test("too_large → TOO_LARGE, no retry; bad_mime → FAILED 'bad_mime'", async () => {});
test("STT throws/returns retryable → prepare does not throw; transcript PENDING with nextAttemptAt", async () => {});
test("sweep retries due media and never creates an agent_run or an AI message", async () => {});
test("sweep skips media of messages older than 7 days", async () => {});
test("lost turn in the sweep prepares media before the turn", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS (whole sweep + trigger suites).
- [ ] **Step 5: Commit** `feat: download, store and transcribe media before the agent answers`

---

### Task 5: The agent answers voice notes

**Files:** Modify `src/modules/agent/turn.ts`, `src/modules/agent/prompt.ts`, `src/modules/agent/compose.ts`, `src/modules/agent/guard.ts`, `tests/unit/agent-guard.test.ts`, `tests/unit/agent-prompt.test.ts`, `tests/integration/agent-turn.test.ts`.

**Interfaces:**
- `PromptMessage` gains `transcript?: true` (the `body` is then the transcript). `recentHistory` reads `media { transcriptStatus, transcript }`: an AUDIO message with `DONE` and non-empty transcript → `{ role: "customer", body: transcript, transcript: true }` (no `attachment`); otherwise as today.
- Prompt: such a line renders `[voice note — automatic transcript, may contain errors] <text>`; when any history message has `transcript`, add the rules: "A voice-note transcript may mishear words. If a place, product or name in it does not match the catalog, ask the customer to confirm instead of guessing. When you repeat a number that you only heard in a voice note, ask it back as a question (e.g. 'رقمك 0501234567، صح؟')."
- `guard.ts`: `transcriptOnlyNumbers(transcriptTexts: string[], allowed: Set<string>): Set<string>` (numbers in transcripts not already in `allowed`). `checkReply` ctx gains optional `transcriptOnly?: Set<string>`: a reply number in `transcriptOnly` is allowed only if the reply contains `؟` or `?`; else `GUARD_BLOCKED` with that number.
- `compose.ts`: `customerTexts` = customer messages without `transcript`; `allowed = allowedNumbers(...) ∪ transcriptOnly`; passes `transcriptOnly` to `checkReply`. Playground unchanged (no transcripts).
- `turn.ts`: trigger select adds `media`; `isWordless` false when the trigger has a DONE non-empty transcript; `wordlessReply`'s "last message with words" also counts AUDIO with a DONE non-empty transcript. Unanswered question text = transcript when the body is empty.

- [ ] **Step 1: Failing tests**
```ts
test("prompt: transcribed voice note shows the transcript marker and the two rules; no rules without transcripts", () => {});
test("guard: number only in a transcript, reply with '؟' → ok; without '؟'/'?' → GUARD_BLOCKED", () => {});
test("guard: number also in the catalog or a typed message → ok without a question mark", () => {});
test("turn: voice note with transcript → model called, history body = transcript, ANSWERED reply stored", async () => {});
test("turn: voice note with FAILED/OFF transcript → askToWrite (no model call); a second one → NON_TEXT handoff", async () => {});
test("turn: transcribed voice note, then a wordless image → askToWrite (the voice note counted as words)", async () => {});
test("turn: UNKNOWN on a voice note → unanswered question text = transcript", async () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS (all agent suites, incl. playground).
- [ ] **Step 5: Commit** `feat: let the agent answer transcribed voice notes`

---

### Task 6: Serve files and show them to staff

**Files:** Create `src/modules/media/serve.ts`, `src/app/api/media/[messageId]/route.ts`, `tests/integration/media-serve.test.ts`. Modify `src/modules/messaging/conversations.ts` (`MessageView.media`), `src/modules/messaging/staff.ts` (poll `media` list), the client hook that merges `statuses` (same place), `src/shared/ui/chat/message-list.tsx`, `src/shared/i18n/messages/{ar,en}.json`, the message-list component test.

**Interfaces:**
- `type MediaView = { status: MediaStatus; transcriptStatus: TranscriptStatus; transcript: string | null; mimeType: string | null }`; `MessageView.media: MediaView | null` (Web Chat / staff / visitor views: null; the visitor view must never include it).
- `staffMessagesAfter` returns `media: Array<{ id: string; media: MediaView }>` for the latest 50 inbound messages that have media (like `statuses`); the client patches shown messages by id.
- `openMediaForStaff(headers: Headers, messageId: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number; contentType: string }>` — `requireWorkspaceContext` + `scopedDb`; not found / not STORED / mime not allow-listed / file missing → `AppError NOT_FOUND`.
- Route `GET /api/media/[messageId]`: 200 with headers `Content-Type`, `Content-Length`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Cache-Control: private, max-age=3600`, `Content-Security-Policy: default-src 'none'; sandbox`; NOT_FOUND / no session → 404 (same body).
- UI (spec §5.7): IMAGE STORED → `<img src="/api/media/{id}" loading="lazy" alt={t("contentType.IMAGE")}>` max 240 px, click opens full size in a new tab; AUDIO STORED → `<audio controls preload="none" src=…>` + transcript in `<bdi>` + label `media.autoTranscript` ("نص تلقائي" / "Automatic transcript"); transcript PENDING → `media.transcribing` ("جارٍ التحويل…" / "Transcribing…"); media PENDING → `media.downloading` ("جارٍ التحميل…" / "Loading…"); FAILED/TOO_LARGE → `media.failed` ("تعذّر تحميل الملف" / "Couldn't load the file"). The 3b label stays above. Conversation list unchanged.

- [ ] **Step 1: Failing tests**
```ts
test("member of the workspace → 200, bytes, allow-listed Content-Type and the security headers", async () => {});
test("member of another workspace / signed out / unknown id / PENDING media → 404, same body", async () => {});
test("poll returns media updates for shown inbound messages; transcript appears after prepare", async () => {});
test("visitor (public chat) views never carry media", async () => {});
test("message-list: image renders <img> with /api/media/<id>; audio renders <audio> + transcript + label", () => {});
test("message-list: PENDING / transcribing / failed states show their labels (ar and en)", () => {});
```
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS (incl. i18n-keys and logical-classes tests); browser check of the inbox in ar + en with a seeded image and voice note (`.superpowers/tools/whatsapp/phone.ts` style pretend message + fake files).
- [ ] **Step 5: Commit** `feat: show WhatsApp images and voice notes with transcripts to staff`

---

### Task 7: Docs and real-number acceptance

**Files:** Modify `CLAUDE.md` (Media rules paragraph: storage driver, key format, allow-list, prepare-before-turn, transcript-only numbers need a question mark, no PII in logs, future deletes must delete files), `README.md`/`.env.example` (STT + storage setup), spec status line.

- [ ] **Step 1:** `npm run typecheck`, `npm run lint`, full `npx vitest run` → all green.
- [ ] **Step 2: Real-number acceptance with the owner** (tunnel as in 3b; spec §6): voice note → reply about its content + player + transcript; image without caption → thumbnail + please-write; image with caption → answered; with STT env removed, two voice notes → handoff; a member of another workspace gets 404 on the file URL; logs show no transcript/media id. Record evidence in the ledger.
- [ ] **Step 3: Commit** `docs: document media storage and voice-to-text`
