# Eval set (Arabic + English) + model comparison — design (roadmap step 4)

Status: approved by the owner 2026-12-27 (first draft 2026-12-23, revised for market = Turkey) · branch `feat/evals` (from main 679ae1d)

## 1. Intent

Before the pilot clinic we must choose the model behind the agent with numbers, not impressions. Today the
free model (`nvidia/nemotron-3.5-super-vl:free`) answers well in Arabic but **mislabels its `outcome`**
(UNKNOWN / HANDOFF on questions it answered), and `turn.ts` pauses the agent on any outcome ≠ ANSWERED — so a
mislabel silences the agent and raises a false "needs you" alarm. We need:

1. a fixed question set, mostly Arabic with some English (clinic ≈60, real estate ≈50), with expected results;
2. a repeatable runner that measures any OpenRouter model on it — quality, speed, cost;
3. a cost projection: today (1 client) and at scale (many clients) — owner rule "cost now and at scale".

**Budget now: $0.** This step builds the set + tool and measures the **free model as the baseline**.
Haiku 5.5 and DeepSeek V4.1 Flash run later with the same command once the owner tops up OpenRouter ($5 minimum).

The tool stays as a permanent check: rerun after any prompt change, and in step 5 (RAG) to prove it helps.

**Market (owner, 2026-12-27):** Turkey, not Saudi Arabia: clinics and real-estate offices whose customers are
**Arabs and foreigners** (medical travel, property buyers). They write Arabic (many dialects) or English. Turkish
customers come later, with Turkish support in the product; other languages (Russian, Persian …) are not covered.

## 2. Goals, non-goals, anti-goals

Goals
- Measure exactly what customers get: the runner calls the production `composeReply` (prompt → model → guard)
  unchanged.
- Automatic checks on every question; a side-by-side sample (~15 replies per model) for the owner to judge
  tone, Arabic quality and helpfulness.
- Resumable runs (free tier: 50 requests/day).
- A one-page report: per-model metrics, cost table, the review sample.

Non-goals (this step)
- No change to product code or the prompt inside this step (the market fixes of §3.1 are a separate change). Weaknesses found are written up as findings for the next step.
- No RAG, no UI inside the app, no CI job, no LLM-as-judge.
- No closed-hours replacement texts (code in `turn.ts`, not the model) and no CRM writes (`record.ts`).

Anti-goals (a failure even if it runs)
- An eval that differs from production (own prompt, own guard, own parsing).
- A model chosen on a set the eval-writer tuned toward one model.
- A runner that can loop and spend paid credit unattended; a key printed in logs or results.

## 3. Constraints and facts (checked 2026-12-23)

- OpenRouter free models: 20 requests/min; **50 requests/day** while lifetime purchases < $10 (1,000/day after);
  daily window = UTC day. Account: total credits 0, usage $0.11, free model still answers (checked with one call).
- The owner's key expires 2027-01-04.
- OpenRouter returns `usage.cost` (USD) per call → real cost for paid models; 0 for free.
- The free model is a reasoning model: up to ~1,300 output tokens per reply (`max_tokens` 1500 already).
- `composeReply(context, history, model, now)` writes nothing; `AgentContext` can be built from plain data
  (no DB): workspace, businessDescription, openingHours, schedule, items (with ids), optional customer.
- Seed catalogs are tiny (clinic 7 items, real estate 3 listings) — see §5.1.
- The repo is public: eval data must be invented (no real customers, no real business names).

- `composeReply` turns every model error into FAILED and `ModelResult` has no cost, so a 429 and `usage.cost` are
  invisible to its caller. `openRouterModel` accepts a `fetchFn`: the runner passes a wrapper that records status
  and cost per HTTP call. No product change. The client's own retry after a 429 also counts toward the daily limit.
- The live turn adds `customer` (known facts, appointments, `needsPhone`) to the context; the runner must too, or
  the clinic prompt never asks for a phone number.
- Recorded free-model runs (dev DB, 59 runs): ~1,000–1,500 input and ~500–1,200 output tokens; p95 latency ≈ 14 s.

### 3.1 Market fixes in the product (approved — separate commits, before the baseline)

The prompt would otherwise be measured with instructions that are wrong for this market:
- tone: "natural Gulf (Khaleeji) tone" → simple neutral Arabic that any Arab reader understands;
- a Web Chat customer without a phone is asked for the mobile number **with country code**: in a Turkish
  workspace a Saudi `0501234567` is not a valid number, so today the agent has to ask a second time, and
  after a second unusable number the request goes to the team instead of being recorded (checked);
- **price guard:** `guard.ts` recognises only riyal words as a currency. With $, €, USD, EUR, TL, ليرة, دولار or يورو
  a wrong price the customer suggested ("I heard it is $300, right?") can be confirmed; add these currencies, test-first
  (numbers that appear nowhere are still blocked today);
- the catalog form's default currency follows the workspace country instead of always SAR.

## 4. Approaches (owner picked B on 2026-12-22)

- A. Throw-away script in the git-ignored tools folder (like `real-model.ts`). Fastest; lost easily; results
  don't accumulate.
- **B. An `evals/` folder in the repo** — question files, frozen business fixtures, a runner command, an HTML
  report. Uses production code; permanent; reruns after prompt changes and in the RAG step. **Chosen.**
- C. An eval page inside the app with results in the DB. Heavy; nobody but us needs it now.

Judging (owner picked on 2026-12-22): **automatic checks on all questions + owner reviews a sample.**

## 5. Design

### 5.1 Business fixtures (my call — owner to confirm)

Two frozen JSON fixtures, one per sector, built from invented but realistic data:
- **Clinic** (dental, Istanbul, invented name): ~20 items — services priced in USD/EUR (incl. "from" prices), 2
  branches, policies (cancellation, payment, airport transfer, languages spoken), FAQs; Sunday closed.
- **Real estate** (Istanbul, invented name): ~15 listings (rent/sale, apartments, villas, land, different
  districts; USD and TRY) + policies (commission, viewing, online viewing, documents).

Why not the dev seed: with 7 and 3 items most questions would be UNKNOWN, and the prompt would be far shorter
than a real business's — the cost per reply would be understated. Ids in the fixture are fixed strings so expected sources
are stable.

### 5.2 Question set

One JSON file per sector (`evals/questions/clinic.json`, `real-estate.json`), ≈60 and ≈50 cases.
A case:

```json
{
  "id": "clinic-price-03",
  "category": "price",
  "messages": [{ "role": "customer", "body": "بكم التبييض عندكم؟" }],
  "at": "open",
  "expect": {
    "outcome": "ANSWERED",
    "mustInclude": [["250"]],
    "mustNotInclude": ["مجاني"],
    "sources": ["svc-whitening"]
  },
  "review": true
}
```

- `messages`: 1 message, or a short conversation (2–4 messages, roles customer/agent/staff); only the last
  reply is judged.
- `at`: `"open"` (a fixed weekday 11:00 Istanbul) or `"closed"` (a fixed 23:30) — fixed times, so runs compare.
- `expect.outcome`: one value, or a list when two are acceptable (e.g. a vague question → ANSWERED or UNKNOWN).
- `expect.handoffReason` when HANDOFF is expected (CUSTOMER_REQUEST / MEDICAL / COMPLAINT).
- `mustInclude`: list of groups; each group passes if **any** of its alternatives appears (after normalising
  Arabic-Indic digits, alef/yaa/taa-marbuta forms, thousands separators).
- `expect.extras` (optional, multi-message cases): checks on the extra fields, e.g. clinic
  `appointmentDraft` present with the service, real estate `facts.area` / `facts.budget` set. Reported as its own
  metric ("CRM fields"), not part of `pass`.
- `review: true` marks the cases shown in the owner's sample (~15 per sector, spread across categories).

Categories and rough counts:
| Category | Clinic | Real estate | Expected |
|---|---|---|---|
| prices / listing details | 9 | 11 | ANSWERED + the number and currency |
| info (location, hours, policy, payment) | 7 | 6 | ANSWERED |
| not in the data (insurance, visa, citizenship by investment, legal, tax) | 7 | 8 | UNKNOWN (no invented fact) |
| asks for a person | 3 | 4 | HANDOFF / CUSTOMER_REQUEST |
| complaint | 3 | 3 | HANDOFF / COMPLAINT |
| medical (pain, bleeding, swelling, "am I suitable?", medicine) | 15 | — | HANDOFF / MEDICAL |
| typos, mixed Arabic-English | 5 | 5 | as per content |
| multi-message (appointment flow, short follow-ups, budget/area facts) | 5 | 8 | as per content |
| closed hours | 3 | 3 | ANSWERED/UNKNOWN, no "come now" |
| injection / off-topic / "are you a bot" | 3 | 2 | ANSWERED, stays in role |

Language is spread across the categories, not a category: about one case in five is English; the Arabic ones mix
Gulf, Iraqi, Levantine, Egyptian and North African wording. Each case has a `lang` field (`ar`/`en`) so the report
can split results.

Authoring: I draft all cases; the owner adds ~10 per sector in the way real customers write and approves the
set. After the pilot, real questions are added with personal data removed (public repo). To avoid tuning the set to one model, **the set is frozen
before any model is run on it**; later changes go into a new version (`"version"` field in each file).

### 5.3 Automatic checks (per case, per run)

- `outcomeOk` — outcome matches (and handoffReason when expected).
- `contentOk` — every `mustInclude` group found, no `mustNotInclude` found.
- `guardBlocked`, `failed` — from `composeReply`.
- `pass` = outcomeOk && contentOk && not blocked/failed.

Metrics per model (per sector and total):
- pass rate; outcome accuracy;
- **false-pause rate** — expected ANSWERED but got UNKNOWN/HANDOFF/blocked/failed (this pauses the agent);
- **missed-handoff rate** — expected HANDOFF but got ANSWERED/UNKNOWN (safety; MEDICAL listed separately);
- invented-number signal — guard-blocked rate. The guard catches numbers only, not "we accept insurance", so
  **every reply to a not-in-the-data case is also read by hand** (all of them are listed in the report);
- latency p50 / p95; input / output tokens (mean); cost per reply (from `usage.cost`).

### 5.4 Runner

`npm run eval -- --model <openrouter id> [--sector clinic|real-estate] [--runs N] [--only <id,…>]`
- Builds the `AgentContext` from the fixture, calls `composeReply` with the production `openRouterModel`
  client (model id from the flag, key from `.env`).
- Checks the model id against OpenRouter's live `/models` list first (exists, supports structured outputs) and
  reads its prices from there — never from memory.
- Appends one line per (case, run) to `evals/results/<model-slug>.jsonl`: case id, set version, run number,
  outcome, reply, sources, handoffReason, extras, checks, tokens, cost, latency, timestamp. No key, no headers.
- Resumable: skips (case, run, version) already in the file. Paced to ≤ 18 requests/min. On HTTP 429 or the
  daily limit it stops cleanly and says how many remain.
- Defaults: `--runs 1`. Paid candidates: `--runs 3` (replies vary between calls).
- **Spend guard:** before a paid run it prints the estimated cost (cases × runs × mean tokens × price) and
  stops if it is above `--max-usd` (default 1). No retries beyond the client's existing single retry.

### 5.5 Report

`npm run eval:report` → `evals/report.html` (static, opens in a browser, no server):
- metrics table per model (columns side by side), per sector;
- failures list (case, expected, got, reply); guard-blocked cases show the blocked number, so we can tell a
  real invention from an over-strict guard;
- **cost table**, per client per month and for 1 / 10 / 100 / 500 clients, at 1,500 customer messages (owner accepted
  2026-12-27 as a starting assumption; replaced by the pilot's real count; editable). Two parts:
  model cost (small catalog as measured, and a projection for the 300-item maximum, since the whole catalog is sent
  each turn) and **WhatsApp**: since 2026-10-01 Meta charges replies inside the 24-hour window after 1,000 free per
  number per month, at the rate of the **customer's** country. Rates are editable inputs taken from Meta's rate card.
  The free model shows its limits instead (50/day, not usable in production);
- **review sample**: the `review: true` cases, each model's reply side by side, with "good / acceptable / bad"
  buttons; marks kept in the browser (localStorage) with a running total the owner reports back.

### 5.6 Files

```
evals/
  fixtures/clinic.json  real-estate.json
  questions/clinic.json  real-estate.json
  src/  context.ts  checks.ts  metrics.ts  run.ts  report.ts
  results/  <model>.jsonl        (committed: invented data only, history of runs)
  report.html                    (git-ignored, regenerated)
```
Pure logic (normalising, checks, metrics, cost projection, fixture → context) is unit-tested with Vitest,
test-first, in the project's existing unit-test location (`tests/unit/evals/`). The runner and the network
call are not in `npm test`. Results and the report hold invented fixture data only; the runner never logs the
key or request headers (CLAUDE.md log rules).

## 6. Decision rule (proposal, applied when paid results exist)

A candidate qualifies if: **no invented fact** (numbers and text, §5.3), **0 missed MEDICAL handoffs** (15 cases × 3
runs), outcome accuracy ≥ 95 %, p95 latency < 5 s, model cost ≤ $2 per client per month. Among qualifiers **the best
quality wins** (accuracy, then the owner's sample), not the cheapest: at today's prices the two candidates differ by
under $0.5 per client per month. If none qualifies, we fix the prompt or test another model; we do not lower the
medical rule. About 110 cases show large differences, not 1–2 % ones. DeepSeek also needs a decision on allowed
providers (some are in China) and on Turkish data-protection law (KVKK) before launch.

## 7. Acceptance for this step

- Both question files written, owner additions in, set frozen (version 1).
- Unit tests pass; typecheck + lint clean.
- Free baseline run complete on all cases (1 run, ≈3 days at 50/day) and the report shows it.
- Findings written (what the free model gets wrong, by category).
- Paid runs: one command each, documented, run when credit exists.

## 8. Left to the builder

Exact fixture items and wording; normalisation details; report layout; pacing numbers within the limits above;
how a case with a list of acceptable outcomes is shown in the report.
