# Home page — what is waiting, what the assistant did (small change)

**Date:** 2026-12-14 · next step of the platform redesign (after the appointments page, ec4dc58) · first piece of Part 7 "Dashboard"

## Why
Today the app opens straight into the inbox, so an owner never sees the value of the assistant: how many customers
it answered, how many at night. Opening the app should answer two questions, in this order:
1. **What is waiting for me right now?** (action)
2. **What did the assistant do for me?** (value: this is what keeps a small business subscribed)

## Goals
- One glance: the open work, each item one click from the filtered list it counts.
- Show the assistant's work over the last 7 days, including what it did while the business was closed.
- The owner sees the money (deals); staff do not.

## Non-goals (this step)
- Charts and trends (too little data yet), hot/warm/cold customers (5b), usage and cost (later in Part 7).
- Help recording won deals (agent suggestion, reminder of stale handed-off leads): **postponed by the owner** (2026-12-14).
- Morning summary message (later; this page is its on-screen twin).

## Anti-goals
- A number on the card that differs from what the user sees after clicking it.
- Deal values reaching a staff member's browser in any form (not only hidden by CSS).

## Approaches (owner approved A)
- **A — one module function, server-rendered page (chosen).** `getHomeSummary(headers)` in `src/modules/home/summary.ts`
  runs every count in parallel and returns one object; the page renders it and refreshes every 30 s like the
  customers list. Keeps routes thin, is testable with integration tests, and skips the deal queries for staff.
- B — client page polling a new API route every 15 s: more code, duplicates the app-wide attention poll; not worth it
  for a summary page.
- C — page calls the existing module functions directly: some load whole lists only to count them (`listContacts`),
  and the aggregation would live in the route, against the project structure.

## Design
**Landing.** `/` renders Home (no redirect to `/inbox`); "الرئيسية" is the first item of the top bar and the phone
bottom bar; the PWA `start_url` becomes `/`.

**Sections, top to bottom (Arabic first, RTL):**
1. **Greeting** — "صباح الخير / مساء الخير، {first name}" by the workspace's local time, and one line:
   "{n} أشياء تنتظرك" or "لا شيء ينتظرك".
2. **ينتظرك الآن** — cards with a count and a link; a card with 0 is not shown; all 0 → one calm "all clear" line.
   - needs you (contacts whose conversation needs a person) → `/customers?needs=1`
   - waiting for a reply → `/customers?awaiting=1`
   - follow-ups due today or overdue → `/customers?due=today`
   - appointment requests waiting (clinics only) → `/appointments`
   - unanswered questions → `/knowledge/unanswered`
   Counts reuse the **same where-clauses** as the customers filters and appointments page (export them from
   `crm/contacts.ts` / `crm/appointments.ts`), so the card always equals the list it opens.
3. **مواعيد اليوم** (clinics only) — confirmed appointments whose time falls on today in the workspace time zone,
   time + customer + service, max 6, "عرض الكل" → `/appointments`. Hidden when there are none.
4. **ماذا فعل المساعد (آخر 7 أيام)** — from `agent_run` (`createdAt` ≥ now − 7 days):
   - answered = outcome `ANSWERED`
   - handed to the team = `HANDOFF` + `UNKNOWN` (it told the customer the team will follow up)
   - of the answered, while the business was closed = runs whose `createdAt` is outside opening hours by the
     workspace schedule (computed in code with the existing hours functions; `agent_run` has no such column)
   Hidden for a workspace with no runs yet; replaced by a short line pointing to the assistant settings.
5. **الصفقات** (owner only) — closed this month (`CONVERTED`, `closedAt` in the current month in the workspace
   time zone): count + sum of `valueAmount`; expected = open leads (`NEW`/`QUALIFIED`) with a value: sum. Sums are
   grouped by currency. No profit (product decision).

**Owner-only rule.** `getHomeSummary` returns `deals: null` unless `ctx.role === "owner"`, and does not run the
deal queries otherwise. Tested.

**Look.** The existing redesign language: white cards `rounded-2xl border-black/7`, night/dawn accents, counts in
`tabular-nums`, `max-w-6xl` container, logical classes only, all strings in `ar.json`/`en.json`.

## Testing
- Integration (`tests/integration/home-summary.test.ts`, real Postgres): each count matches its list filter;
  zeros; a second workspace's data never counted; staff get `deals: null`; "today" and "this month" follow the
  workspace time zone at the day/month edge; the 7-day window edge; a night run counts as after-hours, a day run
  does not; non-clinic workspaces get no appointment data.
- Unit: the greeting chooses morning/evening by workspace time.
- Typecheck, lint, all unit tests; the owner reviews the page in the browser.

## Left to the builder
Card order and icons, exact Arabic copy (simple, no English words), where the shared 30-s refresher lives (move
`ListRefresher` to `src/shared/ui` if reused), whether "after hours" uses `isClosedForCustomer` or the plain
opening hours (pick the plain hours: the 30-minute early close is a customer-facing rule, not a statistic).
