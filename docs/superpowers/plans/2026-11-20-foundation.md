# Part 1 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Owner preference:** executed inline, one task at a time, explaining each task to the owner (Arabic, English technical terms) before and after. Do not start the next task until the owner says so.

**Goal:** A business owner can sign up, verify their email, create a workspace, invite a staff member, and use an empty bilingual (ar/en, RTL/LTR) dashboard shell, with tested tenant isolation.

**Architecture:** Clean modular structure (`src/modules`, `src/shared`) inside the existing Next.js 16 app; old code parked in `legacy/` and excluded from build. Better Auth (+ `organization` plugin) owns identity, sessions, workspaces, members and invitations; our modules wrap it behind small typed functions that take explicit `Headers` so they are testable. Integration tests run against real PostgreSQL and Redis from Docker Compose.

**Tech Stack:** Node 22, Next.js 16.2.4, React 19.2, TypeScript 5.9, Prisma 7.8 (`prisma-client` generator + `@prisma/adapter-pg`), Better Auth 1.7.26, next-intl 4.15.3, Tailwind 4 + shadcn/ui (CLI 4.x), pino 10.4.0, ioredis 6.0.0, nodemailer 8, Zod 4, Vitest 5.1.1 (+ vite-tsconfig-paths 6.1.1), Docker Compose (pgvector/pgvector:pg17, redis:7, axllent/mailpit).

**Spec:** [docs/superpowers/specs/2026-11-20-foundation-design.md](../specs/2026-11-20-foundation-design.md) (product context: [product decisions](../specs/2026-11-20-product-decisions-design.md))

## Global Constraints

- Run every git command from `D:/AI agent for customer/ai-customer-agent`. Never run git in, or push from, `D:/AI agent for customer`.
- Work on branch `feat/foundation`; never commit to `main` directly; never push without the owner asking. Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Next.js 16 differs from training data: before using a Next API (proxy, layouts, server actions, `cookies()`/`headers()`), read the matching guide in `node_modules/next/dist/docs/`. `middleware` is now `proxy` (`src/proxy.ts`).
- Pin exact versions when installing (`npm i -E`). Install only packages this plan names.
- No UI string inside a component: every user-visible string comes from `src/shared/i18n/messages/{ar,en}.json`.
- Layout uses logical properties only (`ms-/me-/ps-/pe-/start-/end-/text-start/text-end`, `border-s/border-e`). No `ml-/mr-/pl-/pr-/left-/right-/text-left/text-right`.
- Route handlers, server actions and components contain no business logic and no direct Prisma queries on tenant tables; they call `src/modules/*`.
- Tenant context comes only from the verified server session, never from a client-sent id.
- Cross-workspace access returns `NOT_FOUND` (HTTP 404), not 403.
- Never log passwords, tokens, cookies, authorization headers, emails, phone numbers or message bodies.
- Defaults: locale `ar`, timezone `Asia/Riyadh`, country `SA`. Password minimum length: 10. Email verification required before sign-in (Google sign-in counts as verified).
- Docker Postgres on host port **5433** (the owner's native PostgreSQL 18 stays on 5432 untouched). Redis 6379. Mailpit SMTP 1025, UI 8025.
- Roles: Better Auth `owner` → app role `owner`; Better Auth `member` → app role `staff`. Never assign Better Auth `admin`.
- Keep Better Auth's default table/model names (`user`, `session`, `account`, `verification`, `organization`, `member`, `invitation`); in our own code and UI the concept is called **Workspace**, and our columns are named `workspaceId`.

## Review Focus

1. **Email letter case/whitespace** (`Sara@Clinic.com ` vs `sara@clinic.com`): one account, invitations match regardless of case. Test in Task 9.
2. **Accepting an invitation while signed in as a different email**: rejected, membership not created. Test in Task 9.
3. **Reused or expired verification/reset links**: second use fails, password unchanged. Test in Task 7.
4. **Signed-in user with no workspace, or removed from their active workspace**: no access to app routes; redirected to create-workspace / gets `NOT_FOUND`. Test in Task 8.
5. **Arabic-only workspace names** (e.g. "عيادة النخبة"): a non-empty, unique, URL-safe slug is generated. Test in Task 8.

---

### Task 0: Branch and preserve current work

**Files:** none created.

- [ ] **Step 1: Verify location and state**

Run: `git rev-parse --show-toplevel && git status --short --branch`
Expected: `.../ai-customer-agent`, `## main...origin/main`, 14 modified files (comment headers) + untracked `docs/superpowers/`.

- [ ] **Step 2: Stop the old dev server** if it is running (it will break once files move). Ask the owner before killing any process.

- [ ] **Step 3: Ask the owner** whether to keep the 14 comment-header changes. Default if they agree: keep them (they move to `legacy/` in Task 1).

- [ ] **Step 4: Create branch and commit the specs**

```bash
git switch -c feat/foundation
git add docs/superpowers .gitignore eslint.config.mjs next.config.ts src/domain
git commit -m "docs: add product and foundation specs; keep explanatory header comments"
```

---

### Task 1: Park legacy code; clean scaffold builds

**Files:**
- Move: `src/app`, `src/components`, `src/domain`, `src/lib`, `src/proxy.ts`, `tests/`, `docs/architecture.md`, `docs/automation.md`, `docs/product-requirements.md`, `docs/roadmap.md` → `legacy/` (same relative paths, e.g. `legacy/src/app`, `legacy/docs/...`)
- Delete: `dev-server.log`, `dev-server.err.log`, `.next-dev.out.log` if present (untracked/ignored logs)
- Create: `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css` (Tailwind import only)
- Modify: `tsconfig.json` (`exclude` add `legacy`), `eslint.config.mjs` (`globalIgnores` add `legacy/**`), `package.json` (`test` script placeholder `vitest run`; remove old `db:push` script)

**Interfaces:** Produces an app that builds with no business code.

- [ ] **Step 1:** `git mv` each path listed above into `legacy/`.
- [ ] **Step 2:** Create minimal `layout.tsx` (`<html lang="ar" dir="rtl">`) and `page.tsx` rendering nothing but a placeholder `<main />` (strings come later in Task 12).
- [ ] **Step 3:** Exclude `legacy` in tsconfig and ESLint.
- [ ] **Step 4: Verify**

Run: `npx tsc --noEmit --incremental false && npx eslint . && npx next build`
Expected: all succeed; no file under `legacy/` reported.

- [ ] **Step 5: Commit** — `git commit -m "chore: park legacy code and start clean scaffold"`

---

### Task 2: Local services and validated environment

**Files:**
- Modify: `docker-compose.yml` (replace), `.gitignore` (add `!.env.example`), `.env.example` (replace)
- Create: `src/shared/config/env.ts`, `tests/unit/env.test.ts`, `vitest.config.ts`, `tests/setup/global.ts`

**Interfaces:**
- Produces: `parseEnv(source: Record<string, string | undefined>): Env` and `env: Env` from `@/shared/config/env`.
  `Env = { NODE_ENV: "development"|"test"|"production"; DATABASE_URL: string; REDIS_URL: string; BETTER_AUTH_SECRET: string (min 32); BETTER_AUTH_URL: string (url); GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; EMAIL_TRANSPORT: "smtp"|"memory"; SMTP_HOST: string; SMTP_PORT: number; EMAIL_FROM: string; TRUST_PROXY: boolean (default false); LOG_LEVEL: string (default "info") }`

- [ ] **Step 1: Write `docker-compose.yml`** with services `db` (`pgvector/pgvector:pg17`, port `5433:5432`, db `ai_agent_dev`, healthcheck), `redis` (`redis:7-alpine`, `6379:6379`), `mailpit` (`axllent/mailpit`, `1025:1025`, `8025:8025`), named volume for db. Add `docker/init-test-db.sql` creating database `ai_agent_test`, mounted into `/docker-entrypoint-initdb.d/`.
- [ ] **Step 2: Write `.env.example`** with every `Env` key and safe dev values (`postgresql://postgres:postgres@localhost:5433/ai_agent_dev`, `redis://localhost:6379`, `EMAIL_TRANSPORT=smtp`, `SMTP_HOST=localhost`, `SMTP_PORT=1025`, placeholder secret text). Add `!.env.example` to `.gitignore` after the `.env*` line.
- [ ] **Step 3: Install test tooling** — `npm i -D -E vitest@5.1.1 vite-tsconfig-paths@6.1.1`. `vitest.config.ts`: tsconfig paths plugin, `environment: "node"`, `setupFiles: ["tests/setup/global.ts"]`, `fileParallelism: false` (shared DB). `global.ts` loads `.env.test` (create `.env.test` from example with `DATABASE_URL` → `ai_agent_test`, `EMAIL_TRANSPORT=memory`; `.env.test` stays git-ignored).
- [ ] **Step 4: Write failing test** `tests/unit/env.test.ts`:

```ts
test("rejects a short auth secret", () => {
  expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(/BETTER_AUTH_SECRET/);
});
test("applies defaults", () => {
  const e = parseEnv(valid);
  expect(e.TRUST_PROXY).toBe(false);
  expect(e.LOG_LEVEL).toBe("info");
  expect(e.SMTP_PORT).toBe(1025);
});
test("rejects unknown email transport", () => {
  expect(() => parseEnv({ ...valid, EMAIL_TRANSPORT: "carrier-pigeon" })).toThrow();
});
```

- [ ] **Step 5:** Run `npx vitest run tests/unit/env.test.ts` → FAIL (module missing).
- [ ] **Step 6:** Implement `parseEnv` with a Zod schema (coerce `SMTP_PORT` to number, `TRUST_PROXY` from `"true"/"false"`); error message names the failing keys. `env = parseEnv(process.env)`.
- [ ] **Step 7:** Run the test → PASS. Run `docker compose up -d` → all three services healthy; open `http://localhost:8025` → Mailpit UI loads.
- [ ] **Step 8: Commit** — `feat: add docker services and validated environment`

---

### Task 3: Structured logging with redaction

**Files:** Create `src/shared/logging/logger.ts`, `tests/unit/logger.test.ts`. Install `pino@10.4.0` (dev: `pino-pretty@13.2.0`).

**Interfaces:** Produces `createLogger(destination?: pino.DestinationStream): pino.Logger` and `logger` (default instance) from `@/shared/logging/logger`. `REDACT_PATHS: string[]` exported.

- [ ] **Step 1: Failing test** — log through `createLogger(stream)` into an in-memory stream and assert the JSON output:

```ts
test("redacts secrets and personal data at any depth", () => {
  log.info({ password: "p", token: "t", user: { email: "a@b.com", phone: "+9665" },
             headers: { authorization: "Bearer x", cookie: "c" }, message: { body: "hi" } }, "evt");
  const out = lines()[0];
  for (const v of ["p\"", "\"t\"", "a@b.com", "+9665", "Bearer x", "\"c\"", "\"hi\""]) expect(out).not.toContain(v);
  expect(out).toContain("[REDACTED]");
});
test("keeps non-sensitive fields", () => { log.info({ workspaceId: "w1" }, "x"); expect(lines()[0]).toContain("w1"); });
```

- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with pino `redact: { paths: REDACT_PATHS, censor: "[REDACTED]" }`, covering `password`, `token`, `*.token`, `email`, `*.email`, `phone`, `*.phone`, `headers.authorization`, `headers.cookie`, `*.body`, `body`, `cookie`, and nested `*.*.email`/`*.*.phone`. Level from `env.LOG_LEVEL`; pretty transport only when `NODE_ENV=development`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add structured logger with redaction`

---

### Task 4: Database schema and clean migration

**Files:**
- Modify: `prisma/schema.prisma` (replace), `prisma.config.ts` (keep; confirm it reads `DATABASE_URL`)
- Delete: `prisma/migrations/20260501120000_init/`
- Create: `prisma/migrations/<timestamp>_foundation/` (generated), `src/shared/db/client.ts`, `tests/setup/db.ts`, `tests/integration/schema.test.ts`

**Interfaces:**
- Produces: `prisma` (PrismaClient) from `@/shared/db/client`; `resetDatabase(): Promise<void>` from `tests/setup/db.ts` (truncates all tables, used in `beforeEach` of integration tests).
- Prisma models: Better Auth core `User` (+ `locale String @default("ar")`), `Session` (+ `activeOrganizationId String?`), `Account`, `Verification`; organization plugin `Organization` (+ `country String @default("SA")`, `timezone String @default("Asia/Riyadh")`, `defaultLocale String @default("ar")`), `Member`, `Invitation`; ours: `AuditLog { id, workspaceId (FK → Organization.id, onDelete Cascade), actorType ActorType, actorId String?, action String, entityType String, entityId String?, metadata Json?, createdAt }` with `@@index([workspaceId, createdAt])`; `enum ActorType { USER AI SYSTEM }`.

- [ ] **Step 1:** Read the Better Auth 1.7 docs for the core schema and the organization plugin schema (field names, types, uniques). `@better-auth/cli` is deprecated — write the models by hand to match the docs exactly, using `@@map` to Better Auth's table names if the docs use lowercase names.
- [ ] **Step 2:** Replace `schema.prisma` (keep the existing `prisma-client` generator with output `../src/generated/prisma`). Delete the old migration folder.
- [ ] **Step 3: Failing test** `tests/integration/schema.test.ts`:

```ts
test("audit log requires an existing workspace", async () => {
  await expect(prisma.auditLog.create({ data: { workspaceId: "missing", actorType: "SYSTEM", action: "x", entityType: "y" } }))
    .rejects.toThrow();
});
test("deleting a workspace deletes its audit logs", async () => { /* create org + log, delete org, expect count 0 */ });
```

- [ ] **Step 4:** Run `npx prisma migrate dev --name foundation` against `ai_agent_dev`, then `DATABASE_URL=<test url> npx prisma migrate deploy`. Run the test → PASS.
- [ ] **Step 5:** Implement `client.ts` (adapter-pg, singleton in dev, URL from `env`). Re-run test → PASS.
- [ ] **Step 6: Commit** — `feat: add foundation schema and clean migration`

---

### Task 5: Email sending

**Files:** Create `src/shared/email/send.ts`, `src/shared/email/templates.ts`, `tests/unit/email.test.ts`.

**Interfaces:** Produces `sendEmail(msg: EmailMessage): Promise<void>`, `type EmailMessage = { to: string; subject: string; html: string; text: string }`, test helpers `getMemoryOutbox(): EmailMessage[]` and `clearMemoryOutbox(): void`; templates `verifyEmailTemplate(locale, url)`, `resetPasswordTemplate(locale, url)`, `invitationTemplate(locale, { workspaceName, inviterName, url })` each returning `{ subject, html, text }` with copy from the i18n messages (namespace `emails`).

- [ ] **Step 1: Failing test** — with `EMAIL_TRANSPORT=memory`, `sendEmail` stores the message; templates in `ar` and `en` include the url and differ by locale; html escapes `<script>` in `workspaceName`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (`smtp` → nodemailer to `SMTP_HOST:SMTP_PORT`, from `EMAIL_FROM`; `memory` → array). Add `emails` keys to `ar.json`/`en.json` (create the files here if Task 12 hasn't). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add email sending with memory transport for tests`

---

### Task 6: Redis client and rate limiter

**Files:** Create `src/shared/redis/client.ts`, `src/shared/security/rate-limit.ts`, `src/shared/security/client-ip.ts`, `tests/integration/rate-limit.test.ts`, `tests/unit/client-ip.test.ts`. Install `ioredis@6.0.0`.

**Interfaces:** Produces `redis` (ioredis instance); `checkRateLimit(key: string, opts: { limit: number; windowSec: number }): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number }>`; `getClientIp(headers: Headers): string`.

- [ ] **Step 1: Failing tests**

```ts
test("allows up to the limit then blocks", async () => {
  for (let i = 0; i < 3; i++) expect((await checkRateLimit("k", { limit: 3, windowSec: 60 })).allowed).toBe(true);
  const r = await checkRateLimit("k", { limit: 3, windowSec: 60 });
  expect(r.allowed).toBe(false); expect(r.retryAfterSec).toBeGreaterThan(0);
});
test("keys are independent", async () => { /* exhaust "a", "b" still allowed */ });
test("ignores x-forwarded-for unless TRUST_PROXY", () => {
  expect(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }))).toBe("unknown");
});
test("uses first forwarded hop when TRUST_PROXY", () => { /* "1.2.3.4, 10.0.0.1" → "1.2.3.4" */ });
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement fixed window with a single `MULTI` (`INCR` + `EXPIRE NX` + `TTL`); keys prefixed `rl:`; tests flush `rl:*` in `beforeEach`. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add redis rate limiter and trusted client ip`

---

### Task 7: Better Auth — email/password, verification, reset

**Files:**
- Create: `src/modules/identity/auth.ts`, `src/modules/identity/auth-client.ts`, `src/app/api/auth/[...all]/route.ts`, `tests/helpers/auth.ts`, `tests/integration/auth.test.ts`
- Install: `better-auth@1.7.26`

**Interfaces:**
- Produces: `auth` (server instance) from `@/modules/identity/auth`; `authClient` from `@/modules/identity/auth-client` (`createAuthClient` from `better-auth/react` with `organizationClient()`).
- Test helpers: `signUpVerified(email: string, password?: string, name?: string): Promise<{ userId: string; headers: Headers }>` (signs up, follows the verification link from the memory outbox, signs in, returns cookie headers); `lastEmailTo(email: string): EmailMessage`; `extractLink(msg: EmailMessage): string`.

- [ ] **Step 1:** Read Better Auth 1.7 docs: installation (Next.js), Prisma adapter, email & password, email verification, `secondaryStorage`, rate limit, `nextCookies`, organization plugin. Note the exact option names before writing code.
- [ ] **Step 2: Failing tests** `tests/integration/auth.test.ts`:

```ts
test("sign-up sends a verification email and blocks sign-in until verified", async () => {
  await auth.api.signUpEmail({ body: { email: "sara@clinic.com", password: "correct-horse-1", name: "Sara" } });
  expect(lastEmailTo("sara@clinic.com").subject).toBeTruthy();
  await expect(auth.api.signInEmail({ body: { email: "sara@clinic.com", password: "correct-horse-1" } })).rejects.toThrow();
});
test("verified user can sign in", async () => { const { headers } = await signUpVerified("a@x.com"); expect(headers.get("cookie")).toBeTruthy(); });
test("passwords shorter than 10 are rejected", async () => { /* "short1234" → rejects */ });
test("email is case- and space-insensitive", async () => {
  await signUpVerified("Sara@Clinic.com");
  await expect(auth.api.signUpEmail({ body: { email: " sara@clinic.com", password: "correct-horse-1", name: "x" } })).rejects.toThrow();
});
test("reset link works once", async () => {
  /* request reset → use link token to set new password → sign in with new password OK →
     reuse same token → rejects; password remains the new one */
});
test("verification link cannot be reused after success", async () => { /* second GET of link does not error-loop or create session for another user */ });
test("sign-in is rate limited", async () => { /* 6th wrong-password attempt within 60s → 429 */ });
```

- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement `auth.ts`: `prismaAdapter(prisma, { provider: "postgresql" })`; `emailAndPassword: { enabled, requireEmailVerification: true, minPasswordLength: 10, sendResetPassword → sendEmail(resetPasswordTemplate) }`; `emailVerification: { sendOnSignUp: true, autoSignInAfterVerification: true, sendVerificationEmail → sendEmail(verifyEmailTemplate) }`; `user.additionalFields.locale` (string, default `"ar"`); normalize email (trim + lowercase) before Better Auth sees it (hook or database hook, per docs); `secondaryStorage` backed by `redis`; `rateLimit: { enabled: true, storage: "secondary-storage", customRules: { "/sign-in/email": { window: 60, max: 5 }, "/sign-up/email": { window: 60, max: 5 }, "/request-password-reset": { window: 300, max: 3 } } }` (confirm endpoint paths in docs); client IP via `advanced.ipAddress` honouring `TRUST_PROXY`; plugins `organization(...)` (configured in Task 8) and `nextCookies()` last. Email locale = the user's `locale`. Route handler: `toNextJsHandler(auth)`.
- [ ] **Step 5:** Run → PASS. Manual: `npm run dev`, POST sign-up via curl, see the email in Mailpit (`http://localhost:8025`).
- [ ] **Step 6: Commit** — `feat: add better-auth with verified email/password and rate limits`

---

### Task 8: Workspaces and request context

**Files:**
- Modify: `src/modules/identity/auth.ts` (organization plugin options)
- Create: `src/shared/errors/app-error.ts`, `src/modules/workspaces/slug.ts`, `src/modules/workspaces/context.ts`, `src/modules/workspaces/create-workspace.ts`, `src/modules/audit/record.ts`, `tests/unit/slug.test.ts`, `tests/unit/app-error.test.ts`, `tests/integration/workspaces.test.ts`

**Interfaces:**
- `class AppError extends Error { code: "UNAUTHENTICATED" | "NOT_FOUND" | "FORBIDDEN" | "VALIDATION" | "RATE_LIMITED" | "CONFLICT" }`; `toHttpResponse(err: unknown): Response` (status 401/404/403/422/429/409; unknown → 500 with generic body, logs the error).
- `type AppRole = "owner" | "staff"`; `type WorkspaceContext = { userId: string; workspaceId: string; role: AppRole }`.
- `getWorkspaceContext(headers: Headers): Promise<WorkspaceContext | null>` — null when no session, no active workspace, or no current membership row.
- `requireWorkspaceContext(headers: Headers, opts?: { role?: "owner" }): Promise<WorkspaceContext>` — throws `UNAUTHENTICATED` (no session), `NOT_FOUND` (no workspace / not a member), `FORBIDDEN` (staff on owner-only).
- `slugifyWorkspaceName(name: string): string` and `createWorkspace(headers: Headers, input: { name: string; country?: string; timezone?: string; defaultLocale?: "ar" | "en" }): Promise<{ id: string; slug: string }>` — creator becomes owner and the new workspace becomes active.
- `recordAudit(entry: { workspaceId: string; actorType: "USER" | "AI" | "SYSTEM"; actorId?: string; action: string; entityType: string; entityId?: string; metadata?: Record<string, unknown> }): Promise<void>`.

- [ ] **Step 1: Failing tests**

```ts
// slug.test.ts
test("arabic-only names produce a non-empty url-safe slug", () => {
  const s = slugifyWorkspaceName("عيادة النخبة"); expect(s).toMatch(/^[a-z0-9-]{4,}$/);
});
test("latin names are readable", () => expect(slugifyWorkspaceName("Elite Dental!")).toMatch(/^elite-dental/));
// workspaces.test.ts
test("creator becomes owner and workspace is active", async () => { /* createWorkspace → getWorkspaceContext → role "owner" */ });
test("two workspaces with the same Arabic name get different slugs", async () => {});
test("defaults are SA / Asia/Riyadh / ar", async () => {});
test("signed-in user with no workspace has no context", async () => { expect(await getWorkspaceContext(headers)).toBeNull(); });
test("removed member loses access immediately", async () => {
  /* owner removes staff; staff's existing session → requireWorkspaceContext rejects NOT_FOUND */
});
test("workspace creation is audited", async () => { /* AuditLog action "workspace.created" exists */ });
```

- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Organization plugin: `creatorRole: "owner"`, `organization.additionalFields` (`country`, `timezone`, `defaultLocale`), `sendInvitationEmail` → `invitationTemplate` (Task 9 uses it), invitation expiry 7 days. Slug: transliteration is not required — use a slugified Latin part when present, else `ws`, plus a random 6-char base36 suffix; retry on unique conflict. Context: `auth.api.getSession({ headers })`, then read the member row for `(userId, activeOrganizationId)` every time (do not trust a cached role). Map Better Auth roles via one function `toAppRole(role: string): AppRole`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add workspaces, request context and audit logging`

---

### Task 9: Members and invitations

**Files:** Create `src/modules/workspaces/members.ts`, `tests/integration/members.test.ts`.

**Interfaces:** All take `headers: Headers` and use `requireWorkspaceContext` internally.
- `inviteMember(headers, input: { email: string }): Promise<{ invitationId: string }>` — owner only; role always staff (`member`); audited `member.invited`.
- `listMembers(headers): Promise<Array<{ memberId: string; userId: string; name: string; email: string; role: AppRole }>>` — owner and staff.
- `listInvitations(headers): Promise<Array<{ invitationId: string; email: string; status: string; expiresAt: Date }>>` — owner only.
- `cancelInvitation(headers, invitationId: string): Promise<void>` — owner only; audited.
- `removeMember(headers, memberId: string): Promise<void>` — owner only; cannot remove the last owner (`CONFLICT`); audited `member.removed`.
- `acceptInvitation(headers, invitationId: string): Promise<{ workspaceId: string }>` — sets the workspace active; audited `member.joined`.

- [ ] **Step 1: Failing tests**

```ts
test("owner invites, invitee accepts and becomes staff", async () => {});
test("invitation email is sent in the inviter workspace default locale", async () => {});
test("invite matches regardless of email case", async () => { /* invite "Ahmed@Clinic.com", user signs up as "ahmed@clinic.com" → accept OK */ });
test("accepting while signed in as a different email is rejected", async () => { /* no member row created */ });
test("staff cannot invite, list invitations, cancel or remove", async () => { /* each rejects FORBIDDEN */ });
test("owner cannot remove the last owner", async () => { /* CONFLICT */ });
test("expired invitation cannot be accepted", async () => { /* set expiresAt in past → rejects */ });
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement on top of `auth.api` organization endpoints (invite, accept, cancel, remove, list), normalizing email. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: add member invitations with owner/staff roles`

---

### Task 10: Tenant-scoped data access and isolation tests

**Files:** Create `src/shared/db/scoped.ts`, `tests/integration/isolation.test.ts`, `tests/unit/no-direct-tenant-queries.test.ts`.

**Interfaces:**
- `TENANT_MODELS = ["auditLog"] as const` (later parts append their models).
- `scopedDb(ctx: WorkspaceContext)` — a Prisma client extension: for models in `TENANT_MODELS`, reads/updates/deletes get `where.workspaceId = ctx.workspaceId` merged in; creates get `data.workspaceId = ctx.workspaceId` (an explicit different `workspaceId` throws); `findUnique` is rewritten to a scoped `findFirst`.
- `listAuditLog(headers, opts?: { take?: number }): Promise<AuditLogEntry[]>` in `src/modules/audit/list.ts` (owner only) — the first consumer of `scopedDb`.

- [ ] **Step 1: Failing tests** — two workspaces A and B, each with owner + staff + audit entries:

```ts
test("A cannot read B's audit log through scopedDb", async () => {});
test("findUnique on B's id from A returns null", async () => {});
test("update/delete of B's row from A affects 0 rows", async () => {});
test("create with an explicit foreign workspaceId throws", async () => {});
test("A's owner cannot list/cancel B's invitations or remove B's members (NOT_FOUND)", async () => {});
test("switching active workspace to one you are not a member of is rejected", async () => {});
// no-direct-tenant-queries.test.ts
test("no source file outside shared/db queries tenant models with the raw client", () => {
  /* scan src/ for `prisma.auditLog.` (and every TENANT_MODELS entry) outside src/shared/db and src/modules/audit/record.ts */
});
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: enforce tenant-scoped data access with isolation tests`

---

### Task 11: Security headers in proxy

**Files:** Create `src/proxy.ts`, `tests/unit/proxy.test.ts`.

**Interfaces:** `proxy(request: NextRequest): NextResponse` + `config.matcher` (exclude `_next/static`, `_next/image`, favicon, images). Behaviour: sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: DENY`; adds `Strict-Transport-Security: max-age=63072000; includeSubDomains` only when `NODE_ENV=production`. Redirects requests for app routes without a session cookie to `/sign-in` (cookie presence only; real checks happen server-side). Public paths: `/sign-in`, `/sign-up`, `/verify-email`, `/forgot-password`, `/reset-password`, `/invite/*`, `/api/auth/*`.

- [ ] **Step 1:** Read `node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md`. **Step 2:** Failing tests for headers, HSTS only in production, redirect for `/` without cookie, no redirect for public paths. **Step 3:** Implement (get Better Auth's session cookie name from its docs/helper, don't hard-code a guess). **Step 4:** PASS. **Step 5: Commit** — `feat: add proxy with security headers and auth redirect`

---

### Task 12: Internationalization and direction

**Files:**
- Create: `src/shared/i18n/config.ts`, `src/shared/i18n/request.ts`, `src/shared/i18n/messages/ar.json`, `src/shared/i18n/messages/en.json`, `src/modules/identity/set-locale.ts` (server action), `tests/unit/i18n.test.ts`, `tests/unit/no-physical-direction.test.ts`
- Modify: `next.config.ts` (wrap with `createNextIntlPlugin("./src/shared/i18n/request.ts")`), `src/app/layout.tsx`
- Install: `next-intl@4.15.3`

**Interfaces:**
- `SUPPORTED_LOCALES = ["ar", "en"] as const`; `type Locale`; `DEFAULT_LOCALE = "ar"`; `LOCALE_COOKIE = "locale"`.
- `resolveLocale(input: { userLocale?: string | null; cookieLocale?: string | null; acceptLanguage?: string | null }): Locale` — priority user → cookie → Accept-Language → default; unsupported values ignored.
- `directionOf(locale: Locale): "rtl" | "ltr"`.
- `setLocale(locale: Locale): Promise<void>` — validates, sets cookie, updates `user.locale` when signed in.

- [ ] **Step 1: Failing tests**

```ts
test("user preference wins over cookie and browser", () => expect(resolveLocale({ userLocale: "en", cookieLocale: "ar", acceptLanguage: "ar" })).toBe("en"));
test("unsupported values fall back", () => expect(resolveLocale({ userLocale: "tr", acceptLanguage: "fr-FR" })).toBe("ar"));
test("accept-language en-US maps to en", () => expect(resolveLocale({ acceptLanguage: "en-US,en;q=0.9" })).toBe("en"));
test("direction", () => { expect(directionOf("ar")).toBe("rtl"); expect(directionOf("en")).toBe("ltr"); });
test("ar and en message files have identical key sets", () => {});
test("no message value is empty", () => {});
// no-physical-direction.test.ts
test("src uses no physical direction classes", () => {
  /* scan src/**/*.tsx for \b(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r|rounded-l|rounded-r)-? classes → none */
});
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; `request.ts` reads session user locale (via `auth.api.getSession`), cookie and `Accept-Language`; layout sets `<html lang dir>` from the resolved locale and wraps children in `NextIntlClientProvider`. Read the next-intl "without i18n routing" guide first. **Step 4:** PASS; `npx next build` OK.
- [ ] **Step 5: Commit** — `feat: add bilingual i18n with automatic direction`

---

### Task 13: Visual foundation and app shell

**Files:**
- Create via CLI: `components.json`, `src/shared/ui/components/*` (button, input, label, card, dropdown-menu, avatar, separator, sonner/toast), `src/shared/ui/cn.ts`
- Create: `src/shared/ui/tokens.css`, `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx`, `src/shared/ui/shell/rail.tsx`, `src/shared/ui/shell/workspace-switcher.tsx`, `src/shared/ui/shell/language-switcher.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Tokens (CSS variables, light theme now, dark-ready names): `--ink #15181f`, `--ink-2 #3a3f4b`, `--muted #7b8190`, `--line rgba(20,24,31,.07)`, `--accent #2f62f0`, `--accent-soft #e3ebff`, `--agent #dbe6ff`, `--customer #f1f2f4`, `--summary #fdf3c7`, `--summary-line #f2e19a`, `--attention #c4521a`, `--attention-soft #fdeee4`, glass surface `rgba(255,255,255,.86)` + `backdrop-filter: blur(22px) saturate(1.4)`, radii 8/12/18px, font `IBM Plex Sans Arabic` (via `next/font/google`, weights 400/500/600/700). Values come from [the visual reference](../specs/assets/2026-11-20-inbox-visual-direction.html).
- `(app)/layout.tsx` calls `requireWorkspaceContext`; no session → `/sign-in`; no workspace → `/onboarding/workspace`.
- Rail items (icons + tooltips from messages): Inbox, Customers, Appointment requests, Knowledge, Performance, Settings. Items link to `/` for now except Settings → `/settings/members`. Workspace switcher renders only when the user has ≥ 2 memberships.

- [ ] **Step 1:** Read the shadcn docs for Tailwind 4 + Next.js, then `npx shadcn@4.23.0 init` and add the listed components into `src/shared/ui/components`. Replace any physical-direction classes the generated components contain with logical ones (Task 12's test must stay green).
- [ ] **Step 2:** Implement tokens, shell, empty dashboard (empty state message from i18n, not a fake chart).
- [ ] **Step 3: Verify** — `npx vitest run && npx eslint . && npx tsc --noEmit --incremental false && npx next build`; then run dev, sign in with a seeded user (Task 15) or a manually created one, screenshot `/` in `ar` and `en` with headless Chrome and compare with the reference: rail on the start side, mirrored correctly, glass surface, IBM Plex Sans Arabic.
- [ ] **Step 4: Commit** — `feat: add design tokens, shadcn components and app shell`

---

### Task 14: Auth and workspace screens

**Files:** Create pages under `src/app/(auth)/`: `sign-in/page.tsx`, `sign-up/page.tsx`, `verify-email/page.tsx` (check-your-inbox + resend), `forgot-password/page.tsx`, `reset-password/page.tsx`; `src/app/onboarding/workspace/page.tsx`; `src/app/invite/[invitationId]/page.tsx`; `src/app/(app)/settings/members/page.tsx`; small client form components next to each page. Add every string to both message files.

**Interfaces:** Pages call `authClient` (client) for sign-in/up/reset/Google, and server actions that wrap Task 8/9 module functions for workspace creation, inviting, cancelling, removing and accepting. Server actions catch `AppError` and return `{ ok: false, code }`; forms map `code` to a translated message.

- [ ] **Step 1:** Build sign-up → verify-email notice → (link) → onboarding/workspace form (name, country select default SA, timezone select default Asia/Riyadh, language) → `/`.
- [ ] **Step 2:** Build sign-in (errors: wrong credentials, unverified → offer resend, rate limited → wait message), forgot/reset password.
- [ ] **Step 3:** Build members page: owner sees members, pending invitations, invite form, cancel/remove; staff sees members read-only; staff opening it via URL gets the read-only view, never owner actions.
- [ ] **Step 4:** Build invite page: signed out → sign in/up then return; signed in with matching email → accept; different email → translated explanation + sign-out option.
- [ ] **Step 5: Verify manually with the owner** (Mailpit for emails), in both languages: full sign-up flow; wrong password ×6 → rate-limit message; reset password; invite staff in a second browser profile; staff cannot see owner actions; switch language on each screen. Screenshot each screen in ar and en.
- [ ] **Step 6:** `npx vitest run && npx eslint . && npx tsc --noEmit --incremental false && npx next build` → all pass.
- [ ] **Step 7: Commit** — `feat: add auth, onboarding, invitation and members screens`

---

### Task 15: Google sign-in and development seed

**Files:** Modify `src/modules/identity/auth.ts`, `src/app/(auth)/sign-in/page.tsx`, `src/app/(auth)/sign-up/page.tsx`. Create `prisma/seed.ts`, `tests/integration/seed.test.ts`. Modify `package.json` scripts.

**Interfaces:** `seedDevelopment(): Promise<void>` — idempotent; creates workspace "عيادة النخبة لطب الأسنان" (clinic, owner `owner.clinic@example.test`, staff `staff.clinic@example.test`) and "مكتب الرياض العقاري" (real estate, owner `owner.realestate@example.test`, staff `staff.realestate@example.test`), all verified, password `dev-password-123`. Refuses to run when `NODE_ENV=production`.

- [ ] **Step 1: Failing test** — running `seedDevelopment()` twice yields exactly 2 workspaces and 4 users; refuses in production.
- [ ] **Step 2:** Implement seed; scripts: `db:up` (`docker compose up -d`), `db:migrate` (`prisma migrate dev`), `db:seed`, `db:reset` (migrate reset + seed, dev only), `test` (`vitest run`), `typecheck`, `lint`. Run → PASS.
- [ ] **Step 3: Owner action (explain step by step):** create Google OAuth dev credentials (redirect URI `http://localhost:3000/api/auth/callback/google`), put them in `.env`. Then add `socialProviders.google` only when both env vars exist; show the Google button only when configured.
- [ ] **Step 4: Verify manually:** sign up with Google → lands on onboarding (no verification email needed).
- [ ] **Step 5: Commit** — `feat: add google sign-in and idempotent dev seed`

---

### Task 16: CI, documentation and acceptance

**Files:** Create `.github/workflows/ci.yml`, `CLAUDE.md`. Modify `README.md`.

- [ ] **Step 1: CI** — on push and pull_request: Node 22, `npm ci`, services `pgvector/pgvector:pg17` and `redis:7-alpine`, env from a CI-only `.env.test` written in the job (no secrets; memory email transport), `prisma migrate deploy`, then `lint`, `typecheck`, `test`, `next build`.
- [ ] **Step 2: `CLAUDE.md`** (short): what the project is; links to `docs/superpowers/specs/` and `plans/`; rules from Global Constraints (git location, i18n, logical direction, tenant scoping, no business logic in routes, Next 16 docs); commands; keep `AGENTS.md` untouched.
- [ ] **Step 3: `README.md`** — real stack (Next 16), setup steps (`cp .env.example .env`, `npm run db:up`, `db:migrate`, `db:seed`, `dev`), Mailpit URL, test commands.
- [ ] **Step 4: Acceptance run** — walk the spec's §6 criteria 1–10 one by one with the owner and record the result of each (command output or screenshot). Anything failing goes back to its task.
- [ ] **Step 5: Commit** — `chore: add CI and project docs`. Ask the owner whether to push the branch and open a PR.
