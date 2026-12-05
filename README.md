# AI Customer Agent

A multi-tenant SaaS for small and medium businesses: an AI agent answers customers (WhatsApp first) using only the business's own information, with a CRM and a shared inbox where staff can take over. Arabic and English, right-to-left and left-to-right.

> **Status:** Part 1 (Foundation), Part 2 (CRM core), Part 3a (Messaging + Web Chat), Part 4a (Team inbox) and Part 5a (Agent + business catalog) — accounts, workspaces, staff invitations, tenant isolation, bilingual UI shell; customers, interests with template facts, appointment requests (clinics), team notes, marketing consent and the activity timeline; a public website chat page per workspace (`/chat/<slug>`, off by default, owner turns it on in Settings) whose visitors become customers, with staff replies from the customer page and an "awaiting reply" filter; a per-workspace business catalog (services with prices, branches, policies, FAQs, opening hours) and an AI agent (off by default, needs `OPENROUTER_API_KEY` + `OPENROUTER_MODEL`) that answers website chat from that catalog only, with a code guard against invented numbers, a "needs you" hand-over, an unanswered-questions list and a "Try the agent" playground. A WhatsApp-style team inbox (`/inbox`, where the app opens) lists every conversation newest first with "needs you" pinned, a team-wide unread count, a "not replied" mark, filters, search, saved replies (type `/`) and a live attention count in the rail and tab title. WhatsApp (3b), documents/RAG (5b) and inbox notifications (4b) come next. The previous prototype lives in `legacy/` for reference only.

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
