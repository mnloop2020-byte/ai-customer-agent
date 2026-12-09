# Part 3d — WhatsApp images & voice for staff + voice-to-text — Design

> **Date:** 2026-12-09
> **Status:** Approved by the owner (2026-12-09) · Implemented on `feat/media`; real-number acceptance passed with the owner (2026-12-10)
> **Depends on:** [Product decisions](2026-11-20-product-decisions-design.md) §6 item 1 (voice notes), [WhatsApp (text)](2026-12-06-whatsapp-design.md) §5.4 (non-text), §5.6 (outbox + sweep), [Agent + catalog](2026-11-30-agent-catalog-design.md), [Inbox](2026-11-30-inbox-design.md). Parts 1–5a and 3b are merged into `main` (`764b4c7`).
> **Branch:** `feat/media` from `main` (`764b4c7`)
> **Next step after approval:** implementation plan, then step-by-step execution with the owner.

---

## 1. Intent

نسبة كبيرة من عملاء الخليج يرسلون **رسائل صوتية** وصوراً بدل الكتابة. اليوم (Part 3b) يرى الموظف فقط "🎤 رسالة صوتية" أو "📷 صورة" بدون المحتوى، والـ Agent يطلب من العميل أن يكتب، ثم يحوّل المحادثة للفريق إذا تكررت.

هذا الجزء يجعل:
1. **الموظف يرى الصورة ويسمع الصوت** داخل المحادثة (الـ Inbox وصفحة العميل).
2. **الصوت يتحول إلى نص تلقائياً**، يظهر للموظف تحت مشغّل الصوت بعلامة "نص تلقائي".
3. **الـ Agent يرد على النص المحوَّل** كأن العميل كتبه (قرار المنتج §6 بند 1).

**النجاح:** المالك يرسل رسالة صوتية من جواله إلى الرقم التجريبي → خلال ثوانٍ يرد الـ Agent على مضمونها، وفي الـ Inbox يرى مشغّل الصوت والنص. ويرسل صورة → تظهر مصغّرة، وتكبر عند الضغط.

**مبدأ التكلفة (owner, 2026-12-09):** كل اختيار يُقيَّم بتكلفته اليوم (ميزانية ≈ 0) وتكلفته مع مشتركين كثر، بلا ارتباط بمزوّد واحد. لذلك: **مزوّد تحويل الصوت ومكان التخزين يُختاران من `.env`**، ويتغيران بدون تعديل الكود.

## 2. Goals / Non-goals / Anti-goals

### Goals
- **Store** every inbound WhatsApp **IMAGE** and **AUDIO** (voice note or audio file) in our own media store, because Meta's download URL expires after 5 minutes and the media id after 7 days.
- **Show** them to staff: image thumbnail → full size on click; audio player; both only to signed-in members of the workspace.
- **Transcribe** every stored AUDIO with a speech-to-text (STT) provider configured in `.env`; show the transcript under the player, labelled as automatic.
- **Agent:** a voice note with a transcript is answered through the normal model path (catalog, guard, handoff unchanged). The prompt is told the text is an automatic transcript that may contain errors.
- **Never lose a message:** if download or transcription fails, the conversation behaves exactly as in 3b (please-write / handoff), and the sweep retries the download for staff later.
- **Record usage:** transcribed audio seconds per message, so cost per workspace can be summed later (no limits now).

### Non-goals (later)
- **The agent reading images** (owner decision 2026-12-09: deferred; revisit after the paid-model (Haiku) test and with real examples of what customers send). Images keep 3b's behaviour for the agent: caption answered, "please write" / handoff when wordless.
- VIDEO, DOCUMENT, STICKER storage — they keep the 3b placeholder (my call: the owner asked for images and voice; the store is built so adding them later is a parser + UI change).
- The S3-compatible storage driver (built when hosting is chosen; see §4.1). Hosting choice itself is a separate decision before launch.
- Staff sending images/voice; Web Chat uploads.
- Vocabulary hints for the STT model (tried in the spike: mixed results, §3.3).
- Retention policy / automatic deletion of old media; plan limits / billing on audio minutes.

### Anti-goals (failure even if it "works")
- A customer message lost, or left with no reply and no alert, because media download or STT failed.
- Any file readable without a signed-in member of **that** workspace, or one workspace reading another's file.
- Serving a stored file in a way the browser could run as a page (HTML/SVG/script).
- Transcripts, captions, media ids, download URLs or keys in logs.
- The agent confidently answering a mis-heard word (e.g. a wrong neighbourhood) as if it were certain.
- Real customers' voices sent to a provider that keeps or trains on them (see §7, launch condition).

## 3. Facts this design rests on (verified 2026-12-09)

### 3.1 Meta media (Cloud API reference: Media)
- Inbound IMAGE/AUDIO webhooks carry `id` (media id), `mime_type`, `sha256` (and sometimes `url`).
- Download: `GET /{graph-version}/{media-id}` (Bearer token) → `{ url, mime_type, sha256, file_size }`; then `GET url` with the same Bearer header → bytes. On 404 re-query the media id for a fresh URL.
- URL valid 5 minutes; webhook media id valid **7 days**.
- Limits: audio 16 MB (AAC, AMR, MP3, M4A, OGG/Opus mono); image 5 MB (JPEG, PNG, static WebP).

### 3.2 STT providers
- **OpenRouter** `/api/v1/audio/transcriptions` (JSON base64 or OpenAI-compatible multipart) — **refuses audio while the account balance is under $0.50, even for `:free` models** (tested: HTTP 402). Usable once the owner adds credit.
- **Groq** `/openai/v1/audio/transcriptions` (OpenAI-compatible multipart) — free tier without a card (reported ~2,000 requests/day, ~8 h audio/day; unofficial sources); paid `whisper-large-v3-turbo` reported ≈ $0.04 per audio hour.
- Both accept the same multipart request (`file`, `model`, optional `language`, `response_format`) and return `{ text }`; `verbose_json` adds `duration` and `language` (verified on Groq). OpenRouter adds `usage.seconds` and `usage.cost`.

### 3.3 Spike (owner's own two voice notes, real WhatsApp OGG/Opus, 11 s and ~10 s)
- Groq accepted OGG/Opus **directly** — no conversion, no ffmpeg on the server.
- `whisper-large-v3-turbo`: 0.3 s, kept the Gulf dialect ("أبي", "عصر"); `whisper-large-v3` rewrote into MSA ("اريد ان"). **Chosen for dev: turbo.**
- Phone number and common words exact; a neighbourhood name ("الملقا" → "أبجلر") and "فلل" → "فرل" wrong. A vocabulary hint fixed one word and broke others → not built.

## 4. Approaches

### 4.1 Where files live (owner chose C, 2026-12-09)
| | Approach | Trade-off |
|---|---|---|
| A | Server disk only | Simplest; dies on serverless hosts (ephemeral disk) and does not scale past one server. |
| B | PostgreSQL `bytea` | Any host, backed up with the DB; the database grows fast and gets slow/expensive with many subscribers. |
| **C (chosen)** | **A small storage interface with drivers chosen by `.env`**: `local` (a git-ignored folder) now; an S3-compatible driver (Cloudflare R2, any VPS object store, MinIO, AWS) when hosting is chosen | No lock-in, the code never changes between dev and production; the S3 driver is a later, small task. |

### 4.2 STT provider
One **OpenAI-compatible transcription client** configured by `STT_BASE_URL`, `STT_API_KEY`, `STT_MODEL` (all optional; missing → transcription off, voice notes behave as in 3b). Dev: Groq + `whisper-large-v3-turbo`. Switching to OpenRouter or another provider = changing the three values. Rejected: a provider-specific SDK (lock-in, new dependency); local Whisper on our server (free per minute, but heavy CPU and a big server cost at scale — revisit only if volume makes per-minute pricing expensive).

### 4.3 Where the work runs
No new worker: download → store → transcribe runs in the same `after()` that runs the agent turn, **before** the turn; the existing every-minute sweep retries what failed (§5.5). Matches 3b's approach 1.

## 5. Design

### 5.1 Data
New table `message_media` (one row per IMAGE/AUDIO message; my call: a separate table keeps `message` lean and leaves room for more types):

| Field | Notes |
|---|---|
| `workspaceId`, `messageId` (unique) | composite FK to message (cascade delete); a tenant table → `TENANT_MODELS` + `TENANT_RELATIONS` |
| `kind` | IMAGE / AUDIO |
| `providerMediaId` | Meta media id (never logged) |
| `mimeType`, `sizeBytes`, `sha256` | from the webhook / media lookup |
| `status` | PENDING → STORED, or FAILED (permanent / gave up), TOO_LARGE |
| `attempts`, `nextAttemptAt` | download retries with backoff |
| `storageKey` | `{workspaceId}/{messageId}` — built only from our ids, never from user input |
| `transcriptStatus` | NONE (image) / PENDING / DONE / FAILED / OFF (STT not configured) |
| `transcript` | text, ≤ 4000 chars; treated like message body (staff + agent only) |
| `transcriptModel`, `audioSeconds` | for cost per workspace |

`message.body` keeps the caption (or ""), as in 3b. The transcript is **not** copied into `body`.

### 5.2 Receive (webhook)
- `payload.ts` also reads `image.id`/`audio.id`, `mime_type`, `sha256`. An IMAGE/AUDIO item without a media id → stored as in 3b with no media row (never 500 for it).
- `receiveMessage` creates the `message_media` row (PENDING) in the same transaction as the message. Webhook speed and dedup unchanged.

### 5.3 Prepare, then answer
`scheduleAgentTurn` becomes: `prepareMedia(messageId)` → `runAgentTurn` → `considerAlert`.
- `prepareMedia`: lookup URL → download (timeout, size check against the Meta limits and `file_size`) → mime allow-list → `storage.put` → STORED. For AUDIO: STT call (timeout ~20 s, **no `language` sent — the provider detects it**, so an English-speaking customer is not forced into Arabic; a fixed Arabic + English `prompt` hint is sent (owner-approved 2026-12-10 after acceptance: ~3 s Saudi-dialect notes came back as Latin gibberish; on the same files no hint 1/3 right, `language=ar` garbled, hint 3/3); 1 retry on 429/5xx) → DONE + transcript, or FAILED. Request `response_format=verbose_json`: `audioSeconds` = its `duration`, else OpenRouter's `usage.seconds`, else null (verified on Groq 2026-12-09: `verbose_json` returns `duration` and `language`; auto-detect kept the Gulf dialect).
- **Per conversation, not per message (builder check):** before a turn builds its history, it prepares every PENDING media item among the customer's messages since the last agent/staff reply (bounded, e.g. the last 5), not only the trigger's. A row is claimed with one conditional UPDATE (like the outbox claim), so two turns never download the same file twice; a turn that finds a row claimed by another waits for it up to a short limit (builder's numbers), then goes on without it. Reason: a customer who sends a voice note and then "؟" must get the voice note answered — the voice note's own turn is superseded by the newer message.
- A failure never throws out of `after()`; the agent turn always runs.
- **Wordless rule (changes 3b §5.4):** an AUDIO message whose transcript is DONE and non-empty counts as **having words**; otherwise wordless as before (please-write, then handoff). Images unchanged.
- **Agent prompt:** history shows a transcribed voice note as `[voice note — automatic transcript, may contain errors] <text>`; one prompt line: if a key word (place, product, name) in a transcript does not match the catalog, ask the customer to confirm instead of guessing. Unanswered-question records use the transcript as the question text.
- **Numbers heard in a voice note (owner decision 2026-12-09, option A + code check):** numbers in a transcript count as the customer's own words for the number guard (like captions), so the agent may repeat a spoken phone number or time. The prompt tells it to repeat such numbers **as a question** ("رقمك 0501234567، صح؟"). This is enforced in code, not left to the model: if the reply contains a number that is allowed **only** because it appears in a transcript (not in the catalog, hours, current time, a typed customer message or staff message), the reply must contain a question mark (`؟` or `?`); otherwise it is treated as `GUARD_BLOCKED` (fixed text, needs you, unanswered question). Rejected: option B (transcript numbers never allowed) — it would hand over most voice notes, since customers say times, budgets and phone numbers, and still would not prevent a misheard number from changing what the agent understood.
- Order guarantee: the turn for a newer message still supersedes older ones (unchanged); a slow download/STT only delays the reply by those seconds.

### 5.4 Serving files to staff
- `GET /api/media/{messageId}` (and `?download=1` not needed): signed-in member of the message's workspace only, via the existing session + `scopedDb`; otherwise **404** (no existence leak).
- Response: stored bytes, `Content-Type` from an **allow-list** (image/jpeg, image/png, image/webp, audio/ogg, audio/mpeg, audio/mp4, audio/aac, audio/amr), `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Cache-Control: private, max-age=…`, `Content-Security-Policy: default-src 'none'` (sandbox). Range requests: builder decides (needed only if the audio player cannot seek without them).

### 5.5 Sweep (new step)
Media rows PENDING (or STORED with transcript PENDING/FAILED-retryable), due, message younger than 7 days, attempts < limit → retry download/transcription. **No agent reply comes from this late path** — a late transcript only appears for staff (the agent already answered or handed off). Lost turns (3b sweep step 2) call `prepareMedia` before `runAgentTurn`.

### 5.6 Storage driver
`put(key, bytes, contentType)`, `get(key) → stream + size`, `delete(key)`. `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR` (default `./storage`, git-ignored); paths are joined from the key and checked to stay inside the folder. No contact/conversation/workspace delete exists in the app today; **any future delete must delete the files too** (PDPL erasure) — documented in the module.

### 5.7 UI (inbox thread + customer page, shared `message-list.tsx`)
```
صورة:                          صوت:
┌──────────────┐              ┌────────────────────────────────┐
│ [مصغّرة 240px] │              │ ▶ ━━━━━━○──────  0:14          │
│ caption…      │              │ «عندكم شقة ثلاث غرف بالملقا؟»  │
└──────────────┘              │  ✎ نص تلقائي                   │
                              └────────────────────────────────┘
```
- Image: `<img loading="lazy">` scaled by CSS (no thumbnail generation — my call; files ≤ 5 MB); click → full size (overlay or new tab: builder's choice).
- Audio: `<audio controls preload="none">` + transcript (`<bdi>`) + "نص تلقائي" label; while PENDING: "جارٍ التحويل…"; FAILED/OFF: the player only.
- PENDING download: the 3b label + "جارٍ التحميل…"; FAILED / TOO_LARGE: the 3b label + "تعذّر تحميل الملف".
- **Late updates reach an open pane** (builder check): the thread poll gains a list of recent inbound media updates (status / transcript), the same way it already carries outbound delivery `statuses`; the client patches the shown message. The conversation list keeps the 3b label ("🎤 رسالة صوتية") as its preview — no transcript in the list (my call: avoids changing `list.ts`/`merge.ts` ordering logic for little value).
- Arabic + English strings; RTL as the rest of the thread.

### 5.8 Config (`.env`, all optional)
`STORAGE_DRIVER` (default `local`), `STORAGE_LOCAL_DIR`, `STT_BASE_URL`, `STT_API_KEY`, `STT_MODEL`. Validated in `env.ts` (all three STT values together). The old `GROQ_*` values in `.env` are unused by the app.

## 6. Testing & acceptance
- Tests never call Meta or the STT provider: fake media client and fake STT client (like `fakeWhatsApp`), local storage in a temp folder.
- Cover: parse media ids; media row in the receive transaction; prepare success / 404-refetch / too large / bad mime / storage error / STT error / STT off; transcribed voice answered by the model with the transcript note; voice note then "؟" → the voice note is transcribed and answered once; a transcript-only number repeated with a question mark passes, without one → `GUARD_BLOCKED`; a number also in the catalog or a typed message passes without a question mark; failed transcript → please-write then handoff (3b rules intact); sweep retries download and never sends a late agent reply; file route: member OK, other workspace 404, signed-out 404, allow-listed content type and security headers; path traversal impossible; logs contain no PII (`expectNoPii`).
- **Real-number acceptance (owner):** voice note → reply about its content + player + transcript; image without caption → thumbnail + "please write"; image with caption → answered; second voice note when STT is turned off → handoff; a member of another workspace cannot open the file URL.

## 7. Launch conditions (not blockers for this part)
- **Privacy:** before the first real customer, the STT provider must be one whose terms say audio is not retained or used for training (check Groq's and OpenRouter's terms / ZDR option then). Dev tests use only the owner's own voice.
- S3-compatible driver + chosen hosting; confirm official STT prices; review PDPL data location for stored media.

## 8. Left to the builder
Exact migration and index for the sweep query, retry/backoff numbers, timeouts, the image full-size view, Range support, module layout (expected `src/modules/media/` for storage + STT + prepare), test file layout.
