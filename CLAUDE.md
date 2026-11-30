# AI Customer Agent — working notes

Multi-tenant SaaS for small businesses (first market: Saudi Arabia): an AI agent that answers customers on WhatsApp from the business's own information, a CRM, and human takeover. Arabic and English, RTL and LTR.

**Read before changing anything:** `AGENTS.md` (Next.js 16 differs from what you know — read `node_modules/next/dist/docs/` first).

## Where the decisions are
- Product decisions: `docs/superpowers/specs/2026-11-20-product-decisions-design.md`
- Part designs: `docs/superpowers/specs/*-design.md` · plans: `docs/superpowers/plans/`
- Visual direction: `docs/superpowers/specs/assets/2026-11-20-inbox-visual-direction.html`
- `legacy/` is the old prototype, kept for reference only (excluded from build/lint/tsc). Do not import from it.

## Rules
- Git only from this folder. Never run git in, or push from, the parent folder `D:/AI agent for customer` (it has its own repo pointing to the same remote). Never commit to `main` directly; never push unless the owner asks.
- Structure: `src/app` = routes only (thin). Business logic in `src/modules/*`; shared infrastructure in `src/shared/*`. Routes, server actions and components call module functions — no business logic or tenant-table Prisma queries in them.
- Tenancy: workspace context comes only from the server session (`requireWorkspaceContext`). Tenant tables are queried through `scopedDb(ctx)`; add every new tenant table to `TENANT_MODELS` (and its back-relation on Organization/other non-tenant models to `TENANT_RELATIONS`) and give it `workspaceId` + composite FKs. Write `workspaceId`, never the `workspace` relation. Cross-workspace access returns NOT_FOUND. A guard test fails on raw `prisma.<tenantModel>` usage.
- Identity is Better Auth (organization = Workspace; roles `owner` / `member`=staff). Change auth state through Better Auth APIs, not direct Prisma writes (it caches sessions/users in Redis).
- i18n: every UI string in `src/shared/i18n/messages/{ar,en}.json` (same keys — tested). Layout uses logical classes only (`ms-/pe-/start-/text-start/border-s`); a test rejects `ml-/pr-/left-/text-right` etc. Isolate mixed-direction values with `<bdi>` or U+2068/U+2069.
- Logs: use `logger`; never log passwords, tokens, emails, phones or message bodies, and never log whole user/request objects (redaction covers 2 levels deep).
- Redirects from user input go through `safeNextPath`. `redirect()` must be outside try/catch.
- CRM (`src/modules/crm`): business types live in `templates.ts` (fields + capabilities; a new sector = a new entry, never new tables; no medical fields). Phones/emails go through `normalize.ts` (E.164 / lowercase) and are unique per workspace in `contact_identity`. One open lead per contact is enforced by a partial unique index; uniqueness is judged by the database (catch P2002 → CONFLICT), not by a read-then-write check. Lead facts store provenance (`STAFF`/`AGENT`); the agent never overwrites a staff fact. Every change writes `recordActivity` in the same transaction; activity `data` carries ids/statuses/keys only, never names, phones, emails or free text (`expectNoPii` in tests). Screens never let the client choose AGENT/WhatsApp sources (fixed in `crm/actions.ts`).
- Messaging (`src/modules/messaging`): one channel-agnostic store (`conversation` + `message`). Every insert goes through `appendMessageInTx`, which locks the conversation row (`SELECT … FOR UPDATE`) and takes `lastSeq + 1`, so `seq` is gap-free and commit-ordered; readers poll with "seq > last seen" and only polls move that cursor. `clientMessageId` makes retries idempotent (same sender only, else CONFLICT). Bodies are cleaned by `body.ts` (control and bidi-override characters removed) and stored as typed; render them as text inside `<bdi>`, never as HTML. Message bodies, visitor names and tokens never go into logs, activity or audit (activity: `CONVERSATION_STARTED` with ids/channel only; no entry per message).
- Public Web Chat is the one exception to "workspace from session": `PublicChatScope` comes from the slug via `resolvePublicChat` (unknown slug and disabled chat both → the same 404) and is accepted only by `messaging/visitor.ts`; it has no userId/role, so it cannot reach staff functions. The visitor cookie holds a random token; the database keeps only its SHA-256 as a `WEB_VISITOR` identity (90 days idle → rejected). The visitor never receives conversation/contact/workspace ids, and sees the workspace name, never staff names. Public POSTs need a same-origin `Origin`; responses are `private, no-store`; bodies over 16 KB → 413; rate limits live in `visitor.ts`.
- Schema changes only via `prisma migrate dev` (never `db push`). Pin exact dependency versions.
- PostgreSQL 15+ is required: composite FKs to `member`/`lead` were hand-edited in `prisma/migrations/20261120172800_crm_core` to `ON DELETE SET NULL ("<column>")`, so deleting a member or lead clears only that column, never `workspaceId`. Prisma's `onDelete: SetNull` cannot express this; a new composite SetNull FK needs the same hand edit, and a generated migration must not recreate these FKs (tests: `crm-schema.test.ts`).
- TDD: write the failing test, watch it fail, then implement. Integration tests hit real Postgres/Redis (`.env.test`, Redis DB 1).

## Commands
`npm run dev` · `npm test` · `npm run typecheck` · `npm run lint` · `npm run db:migrate` · `npm run db:test:prepare` · `npm run db:seed` (demo accounts, password `dev-password-123`) · `npm run mail` (Mailpit → http://localhost:8025)

## Owner's machine
Hardware virtualization is off, so Docker does not run there: PostgreSQL 18 (native, port 5432, DBs `ai_agent_dev` / `ai_agent_test`), Memurai (Redis 7.2-compatible, 6379), Mailpit binary. `docker-compose.yml` (Postgres on 5433) is for CI and other machines. pgvector is not installed locally yet (needed in Part 5).

## Open before launch
Google OAuth credentials · production email provider and hosting (EU region, PDPL review) · `TRUST_PROXY=true` behind the real proxy · PostgreSQL RLS · Meta Tech Provider verification + commercial registration.
