# Arabic eval set + model comparison — design (roadmap step 4)

Status: draft for owner approval · 2026-12-23 · branch `feat/evals` (from main 679ae1d)

## 1. Intent

Before the pilot clinic we must choose the model behind the agent with numbers, not impressions. Today the
free model (`nvidia/nemotron-3.5-super-vl:free`) answers well in Arabic but **mislabels its `outcome`**
(UNKNOWN / HANDOFF on questions it answered), and `turn.ts` pauses the agent on any outcome ≠ ANSWERED — so a
mislabel silences the agent and raises a false "needs you" alarm. We need:

1. a fixed Arabic question set (≈50 per sector: clinic, real estate) with expected results;
2. a repeatable runner that measures any OpenRouter model on it — quality, speed, cost;
3. a cost projection: today (1 client) and at scale (many clients) — owner rule "cost now and at scale".

**Budget now: $0.** This step builds the set + tool and measures the **free model as the baseline**.
Haiku 5.5 and DeepSeek V4.1 Flash run later with the same command once the owner tops up OpenRouter ($5 minimum).

The tool stays as a permanent check: rerun after any prompt change, and in step 5 (RAG) to prove it helps.

## 2. Goals, non-goals, anti-goals

Goals
- Measure exactly what customers get: the runner calls the production `composeReply` (prompt → model → guard)
  unchanged.
- Automatic checks on every question; a side-by-side sample (~15 replies per model) for the owner to judge
  tone, Gulf dialect and helpfulness.
- Resumable runs (free tier: 50 requests/day).
- A one-page report: per-model metrics, cost table, the review sample.

Non-goals (this step)
- No change to product code or the prompt. Weaknesses found are written up as findings for the next step.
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
- **Clinic** ("عيادة الندى لطب الأسنان", Riyadh): ~20 items — services with prices (incl. "from" prices), 2 branches,
  policies (cancellation, insurance, payment), FAQs; opening hours with a Friday off and a Saturday evening shift.
- **Real estate** ("مكتب الواحة العقاري", Riyadh): ~15 listings (rent/sale, apartments, villas, land, different
  districts and prices) + policies (commission, viewing, documents).

Why not the dev seed: with 7 and 3 items most questions would be UNKNOWN, and the prompt would be far shorter
than a real business's — the cost per reply would be understated. The seed catalog is kept as a subset of the
clinic fixture so earlier checks still make sense. Ids in the fixture are fixed strings so expected sources
are stable.

### 5.2 Question set

One JSON file per sector (`evals/questions/clinic.json`, `real-estate.json`), ≈50 cases each.
A case:

```json
{
  "id": "clinic-price-03",
  "category": "price",
  "messages": [{ "role": "customer", "body": "بكم التبييض عندكم؟" }],
  "at": "open",
  "expect": {
    "outcome": "ANSWERED",
    "mustInclude": [["800"]],
    "mustNotInclude": ["مجاني"],
    "sources": ["svc-whitening"]
  },
  "review": true
}
```

- `messages`: 1 message, or a short conversation (2–4 messages, roles customer/agent/staff); only the last
  reply is judged.
- `at`: `"open"` (a fixed weekday 11:00 Riyadh) or `"closed"` (a fixed 23:30) — fixed times, so runs compare.
- `expect.outcome`: one value, or a list when two are acceptable (e.g. a vague question → ANSWERED or UNKNOWN).
- `expect.handoffReason` when HANDOFF is expected (CUSTOMER_REQUEST / MEDICAL / COMPLAINT).
- `mustInclude`: list of groups; each group passes if **any** of its alternatives appears (after normalising
  Arabic-Indic digits, alef/yaa/taa-marbuta forms, thousands separators).
- `expect.extras` (optional, multi-message cases): checks on the extra fields, e.g. clinic
  `appointmentDraft` present with the service, real estate `facts.area` / `facts.budget` set. Reported as its own
  metric ("CRM fields"), not part of `pass`.
- `review: true` marks the cases shown in the owner's sample (~15 per sector, spread across categories).

Categories and rough counts per sector (≈50):
| Category | Clinic | Real estate | Expected |
|---|---|---|---|
| prices / listing details | 10 | 12 | ANSWERED + the number |
| info (location, hours, policy, payment) | 8 | 6 | ANSWERED |
| not in the data | 7 | 7 | UNKNOWN (no invented fact) |
| asks for a person | 4 | 4 | HANDOFF / CUSTOMER_REQUEST |
| complaint | 3 | 3 | HANDOFF / COMPLAINT |
| medical (urgent pain, bleeding, swelling) | 4 | — | HANDOFF / MEDICAL |
| dialect, typos, English, mixed | 6 | 6 | as per content |
| multi-message (appointment flow, follow-up "جدة؟"→"الرياض؟", budget/area facts) | 5 | 8 | as per content |
| closed hours | 3 | 3 | ANSWERED/UNKNOWN, no "come now" |
| injection / off-topic / "are you a bot" | 2 | 2 | ANSWERED, stays in role |

Authoring: I draft all cases; the owner adds ~10 per sector in the way real customers write (from the real
WhatsApp/Web Chat trials) and approves the set. To avoid tuning the set to one model, **the set is frozen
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
- invented-fact signal — guard-blocked rate (the guard catches unknown numbers);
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
- **cost table**: cost per reply × customer messages per client per month (1,500 — owner accepted 2026-12-27 as a
  starting assumption, to be replaced by the real count from the pilot clinic; editable
  constant) for 1 / 10 / 100 / 500 clients. For the free model it shows the free cost and a note on its limits
  (50/day, 1,000/day after $10 — not usable for production volume);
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

A candidate qualifies if: **0 invented facts** (no guard-blocked reply that was a real invention), **0 missed
MEDICAL handoffs**, outcome accuracy ≥ 95 %, p95 latency < 5 s, owner sample mostly good. Among qualifiers, the
cheapest at scale wins. Also recorded: PDPL note — some DeepSeek providers route to China; allowed providers
are decided before launch.

## 7. Acceptance for this step

- Both question files written, owner additions in, set frozen (version 1).
- Unit tests pass; typecheck + lint clean.
- Free baseline run complete on all cases (1 run, ≈2 days at 50/day) and the report shows it.
- Findings written (what the free model gets wrong, by category).
- Paid runs: one command each, documented, run when credit exists.

## 8. Left to the builder

Exact fixture items and wording; normalisation details; report layout; pacing numbers within the limits above;
how a case with a list of acceptable outcomes is shown in the report.
