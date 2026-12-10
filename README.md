# AI Customer Agent

A multi-tenant SaaS for small and medium businesses: an AI agent answers customers (WhatsApp first) using only the business's own information, with a CRM and a shared inbox where staff can take over. Arabic and English, right-to-left and left-to-right.

> **Status:** Part 1 (Foundation), Part 2 (CRM core), Part 3a (Messaging + Web Chat), Part 4a (Team inbox) and Part 5a (Agent + business catalog) — accounts, workspaces, staff invitations, tenant isolation, bilingual UI shell; customers, interests with template facts, appointment requests (clinics), team notes, marketing consent and the activity timeline; a public website chat page per workspace (`/chat/<slug>`, off by default, owner turns it on in Settings) whose visitors become customers, with staff replies from the customer page and an "awaiting reply" filter; a per-workspace business catalog (services with prices, branches, policies, FAQs, opening hours) and an AI agent (off by default, needs `OPENROUTER_API_KEY` + `OPENROUTER_MODEL`) that answers website chat from that catalog only, with a code guard against invented numbers, a "needs you" hand-over, an unanswered-questions list and a "Try the agent" playground. A WhatsApp-style team inbox (`/inbox`, where the app opens) lists every conversation newest first with "needs you" pinned, a team-wide unread count, a "not replied" mark, filters, search, saved replies (type `/`) and a live attention count in the rail and tab title. Inbox notifications (4b) alert the team by Push and email. WhatsApp (3b) connects a WhatsApp Business number through Meta's Cloud API: the same agent answers there, staff reply from the inbox within WhatsApp's 24-hour window, with delivery ticks, and a sweep every minute retries sends and recovers agent turns lost to a restart. Documents/RAG (5b) come next. The previous prototype lives in `legacy/` for reference only.

## Stack

Next.js 16 · React 19 · TypeScript 5.9 · PostgreSQL + Prisma 7 · Better Auth 1.7 (workspaces via the organization plugin) · Redis · next-intl · Tailwind CSS 4 + shadcn/ui · Zod · pino · Vitest.

## Getting started

Requirements: Node.js 22, PostgreSQL 16+ (15+ is a hard minimum: the CRM migration uses `ON DELETE SET NULL (column)`; pgvector for later parts), Redis 7+, and Mailpit to catch emails locally. With Docker, `npm run db:up` starts all three (PostgreSQL on port 5433).

```bash
npm install
cp .env.example .env          # adjust DATABASE_URL, generate BETTER_AUTH_SECRET
cp .env.example .env.test     # point DATABASE_URL to a separate test DB, EMAIL_TRANSPORT=memory, REDIS_URL=redis://localhost:6379/1
npm run db:migrate            # create the schema
npm run db:test:prepare       # migrate the test database
npm run db:seed               # demo workspaces (password: dev-password-123)
npm run dev                   # http://localhost:3000
```

Emails (verification, password reset, invitations) appear in Mailpit at http://localhost:8025 (`npm run mail` if it is not running).

Demo accounts after seeding: `owner.clinic@example.test`, `staff.clinic@example.test`, `owner.realestate@example.test`, `staff.realestate@example.test`. The clinic has website chat turned on with one visitor awaiting a reply; its public link is under Settings → Website chat.

## WhatsApp (local setup)

WhatsApp is off until all four `WHATSAPP_*` values are set. To try it with Meta's free test number (up to 5 allow-listed recipients):

1. **Meta app:** at developers.facebook.com create an app with the "Connect with customers through WhatsApp" use case. Under WhatsApp → API Setup you get a **test number**: note its *Phone number ID* and *WhatsApp Business Account ID*, and add your own phone as a recipient (Meta sends it a code).
2. **Token:** in Business Settings create a **System User**, assign it the app and the WhatsApp account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management` (the temporary token on API Setup expires within hours). Put it in `WHATSAPP_ACCESS_TOKEN`. `WHATSAPP_APP_SECRET` is under App settings → Basic; `WHATSAPP_VERIFY_TOKEN` is any long random string you choose; `WHATSAPP_GRAPH_VERSION` is the version in API Setup's sample request (e.g. `v26.0`). Restart `npm run dev` after editing `.env`.
3. **Public URL:** Meta must reach your machine over HTTPS: `cloudflared tunnel --url http://localhost:3000` prints a `https://….trycloudflare.com` address (it changes on every run).
4. **Webhook:** in WhatsApp → Configuration set the callback URL to `https://<tunnel>/api/whatsapp/webhook` and the verify token to `WHATSAPP_VERIFY_TOKEN`, then subscribe to the **messages** field.
5. **Link the number to a workspace:** `npm run whatsapp:link -- <workspace-slug> <phoneNumberId> <wabaId> "<display number>"` (one number per workspace; running it again replaces it).
6. **Sweep:** set `CRON_SECRET` (≥ 32 characters) and run `npm run sweep:loop` next to `npm run dev`; it calls `POST /api/internal/sweep` every minute (retries, lost agent turns). On hosting, call that route from the host's cron with `Authorization: Bearer <CRON_SECRET>`.

Then message the test number from your allow-listed phone: the customer appears in the inbox under a WhatsApp mark and the agent (if it is on) answers.

## WhatsApp images and voice notes

Staff see a customer's images and voice notes in the conversation; voice notes are turned into text and the agent answers them. Files are kept by `STORAGE_DRIVER` (today `local`: the git-ignored folder `STORAGE_LOCAL_DIR`, default `./storage`).

Voice-to-text is off until all three `STT_*` values are set (then voice notes are stored and played, and the agent asks the customer to write). Any OpenAI-compatible transcription endpoint works; for development, Groq is free without a card:

```
STT_BASE_URL="https://api.groq.com/openai/v1"
STT_API_KEY="<your Groq key>"
STT_MODEL="whisper-large-v3-turbo"
```

Switching provider later is a `.env` change only. Restart `npm run dev` after editing `.env`. Before real customers, use a provider whose terms say audio is not kept or used for training.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm test` | Unit + integration tests (real PostgreSQL and Redis from `.env.test`) |
| `npm run typecheck` / `npm run lint` | TypeScript / ESLint |
| `npm run build` | Production build |
| `npm run db:migrate` | Create/apply a migration (development) |
| `npm run db:deploy` | Apply migrations (production/CI) |
| `npm run db:seed` / `npm run db:reset` | Demo data / wipe and re-seed the development DB |
| `npm run db:studio` | Browse the database |
| `npm run whatsapp:link -- <slug> <phoneNumberId> <wabaId> "<display>"` | Link a WhatsApp number to a workspace |
| `npm run sweep:loop` | Call the every-minute sweep locally (needs `CRON_SECRET` and the dev server) |

## Project layout

```text
src/app        Routes only (pages, layouts, route handlers)
src/modules    Business modules: identity, workspaces, audit, dev
src/shared     Infrastructure: db (incl. tenant-scoped access), i18n, ui, security, logging, email, config, errors
prisma         Schema, migrations, seed
tests          unit/ and integration/
docs           Product decisions, part designs and plans (docs/superpowers)
legacy         The previous prototype (reference only, not built)
```

Working rules for contributors and AI assistants are in `CLAUDE.md`.

## License

Private project.
