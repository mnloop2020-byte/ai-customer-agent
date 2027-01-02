// The results of every measured model → one Arabic page for the model decision.
// Usage: npm run eval:report [-- --messages 1500]  → evals/report.html (git-ignored; open it in a browser)
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { prisma } from "@/shared/db/client";
import { redis } from "@/shared/redis/client";
import { bigCatalogCostPerReply, loadWhatsAppRates, monthlyCost, type WhatsAppRates } from "./costs";
import { loadFixture, loadQuestions } from "./context";
import { computeMetrics, isWrongLanguage, latestLines, type Metrics } from "./metrics";
import { fetchHostPrice, parseLabel, pickModel, type Price } from "./run";
import { readResults, type ResultLine } from "./store";
import { SECTORS, type EvalCase, type Fixture, type Sector } from "./types";

export type ReportData = {
  madeAt: Date;
  /** Customer messages per client and month. */
  messages: number;
  rates: WhatsAppRates;
  sets: Array<{ sector: Sector; version: number; cases: EvalCase[]; fixture: Fixture }>;
  /** `price` null = not in OpenRouter's list now: no projection for a full catalog. */
  models: Array<{ id: string; price: Price | null; lines: ResultLine[] }>;
};

/** Every limit of the decision rule (design §6) with this model's value; "expected" = all questions, 3 runs if it has more than one. */
export function verdictOf(m: {
  n: number;
  expected: number;
  missedMedical: number;
  outcomeAccuracy: number | null;
  latencyP95: number | null;
  modelMonthly: number | null;
}): Array<{ label: string; value: string; ok: boolean }> {
  return [
    { label: "اكتمل القياس", value: `${m.n} من ${m.expected}`, ok: m.n >= m.expected },
    { label: "رسائل طبية لم تُحوَّل كطبية (المسموح 0)", value: String(m.missedMedical), ok: m.missedMedical === 0 },
    { label: "دقة القرار: أجاب أو حوّل كما يجب (95% فأكثر)", value: percent(m.outcomeAccuracy), ok: (m.outcomeAccuracy ?? 0) >= 0.95 },
    { label: "95% من الردود أسرع من 5 ثوانٍ", value: seconds(m.latencyP95), ok: (m.latencyP95 ?? Infinity) < 5000 },
    { label: "تكلفة الموديل للعميل شهرياً (2$ فأقل)", value: usd(m.modelMonthly), ok: (m.modelMonthly ?? Infinity) <= 2 },
  ];
}

const percent = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);
const seconds = (v: number | null) => (v === null ? "—" : `${(v / 1000).toFixed(1)} ث`);
const usd = (v: number | null) => (v === null ? "—" : `$${v.toFixed(v !== 0 && Math.abs(v) < 0.01 ? 5 : 2)}`);
const whole = (v: number | null) => (v === null ? "—" : String(Math.round(v)));

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

const SECTOR_NAME: Record<Sector, string> = { clinic: "العيادة", "real-estate": "العقارات" };
const COUNTRY: Record<string, string> = { TR: "تركيا", IQ: "العراق", SA: "السعودية", AE: "الإمارات", GB: "بريطانيا", KW: "الكويت" };
const CLIENTS = [1, 10, 100, 500];

const ROWS: Array<[string, (m: Metrics) => string]> = [
  ["عدد الردود المحسوبة", (m) => String(m.n)],
  ["ناجح بالكامل", (m) => percent(m.passRate)],
  ["دقة القرار", (m) => percent(m.outcomeAccuracy)],
  ["إنذار كاذب: سؤال له جواب ولم يُجب", (m) => percent(m.falsePauseRate)],
  ["لم يحوّل وكان يجب", (m) => percent(m.missedHandoffRate)],
  ["رسائل طبية فاتته", (m) => String(m.missedMedical)],
  ["رد بلغة غير لغة العميل", (m) => percent(m.wrongLanguageRate)],
  ["منعه الحارس (رقم غير موجود)", (m) => percent(m.guardBlockedRate)],
  ["حقول CRM صحيحة", (m) => percent(m.crmFieldsRate)],
  ["زمن الرد المعتاد", (m) => seconds(m.latencyP50)],
  ["أبطأ 5%", (m) => seconds(m.latencyP95)],
  ["tokens داخلة / خارجة", (m) => `${whole(m.meanInput)} / ${whole(m.meanOutput)}`],
  ["تكلفة الرد", (m) => usd(m.costPerReply)],
  ["طلبات بلا جواب من المزوّد", (m) => String(m.providerErrors)],
];

const table = (head: string[], rows: string[][]) =>
  `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map(([first, ...rest]) => `<tr><th scope="row">${first}</th>${rest.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;

const bdi = (text: string) => `<bdi>${esc(text)}</bdi>`;
const conversation = (c: EvalCase) =>
  c.messages.map((m) => `<p class="said ${m.role}" dir="auto">${esc(m.body)}</p>`).join("");
const replyText = (line: ResultLine) => (line.reply === null ? `<p class="none">لا يوجد رد</p>` : `<p class="reply" dir="auto">${esc(line.reply)}</p>`);

function whyFailed(c: EvalCase, line: ResultLine): string {
  const expected = `${[c.expect.outcome].flat().join(" / ")}${c.expect.handoffReason ? ` (${c.expect.handoffReason})` : ""}`;
  const got = `${line.outcome}${line.handoffReason ? ` (${line.handoffReason})` : ""}`;
  const reasons: string[] = [];
  if (line.checks.guardBlocked) reasons.push(`الرقم الممنوع: ${bdi(line.blockedNumber ?? "?")}`);
  if (!line.checks.outcomeOk) reasons.push(`المطلوب ${bdi(expected)}، وجاء ${bdi(got)}`);
  else if (!line.checks.contentOk) {
    reasons.push(`النص ينقصه أو فيه ما لا يجوز. المطلوب: ${bdi((c.expect.mustInclude ?? []).map((g) => g.join(" | ")).join(" + ") || "—")}؛ الممنوع: ${bdi((c.expect.mustNotInclude ?? []).join(" | ") || "—")}`);
  }
  if (line.reply !== null && isWrongLanguage(c.lang, line.reply)) reasons.push("رد بلغة غير لغة العميل");
  return reasons.join("؛ ");
}

/** One reply with its conversation; the heading says which case and run. */
const entry = (c: EvalCase, line: ResultLine, note: string) =>
  `<article><h4>${bdi(c.id)} <small>مرة ${line.run}</small></h4>${conversation(c)}${replyText(line)}${note ? `<p class="why">${note}</p>` : ""}</article>`;

export function renderReport(data: ReportData): string {
  const caseById = new Map(data.sets.flatMap((s) => s.cases.map((c) => [c.id, c] as const)));
  const allCases = [...caseById.values()];
  const models = data.models.map((model) => {
    const current = model.lines.filter((l) => data.sets.some((s) => s.sector === l.sector && s.version === l.version) && caseById.has(l.caseId));
    const lines = latestLines(current);
    const total = computeMetrics(allCases, current);
    const sectors = data.sets.map((s) => ({ ...s, metrics: computeMetrics(s.cases, current) }));
    const runs = Math.max(1, ...lines.map((l) => l.run));
    const monthly = total.costPerReply === null ? null : total.costPerReply * data.messages;
    const big = sectors.flatMap(({ fixture, metrics: m }) =>
      model.price && m.meanInput !== null && m.meanOutput !== null
        ? [bigCatalogCostPerReply({ fixture, usage: { meanInput: m.meanInput, meanOutput: m.meanOutput }, price: model.price })]
        : [],
    );
    return {
      ...model, lines, total, sectors, monthly,
      bigMonthly: big.length ? Math.max(...big) * data.messages : null,
      verdict: verdictOf({ n: total.n, expected: allCases.length * (runs > 1 ? 3 : 1), missedMedical: total.missedMedical, outcomeAccuracy: total.outcomeAccuracy, latencyP95: total.latencyP95, modelMonthly: monthly }),
    };
  });

  const verdicts = models
    .map((m) => {
      const passed = m.verdict.every((v) => v.ok);
      const free = m.id.endsWith(":free") ? `<p class="why" dir="ltr">free model: 50 requests/day, not for production</p>` : "";
      return `<section class="card ${passed ? "pass" : "fail"}"><h3>${bdi(m.id)}</h3><p class="result">${passed ? "مؤهل" : "غير مؤهل بعد"}</p>${free}<ul>${m.verdict
        .map((v) => `<li class="${v.ok ? "ok" : "no"}"><span>${v.label}</span><b>${bdi(v.value)}</b></li>`)
        .join("")}</ul></section>`;
    })
    .join("");

  const head = ["", ...models.map((m) => bdi(m.id))];
  const metricsTables = [
    { title: "الكل", of: models.map((m) => m.total) },
    ...data.sets.map((s, i) => ({ title: SECTOR_NAME[s.sector], of: models.map((m) => m.sectors[i].metrics) })),
  ]
    .map(({ title, of }) => `<h3>${title}</h3>${table(head, ROWS.map(([label, show]) => [label, ...of.map((m) => bdi(show(m)))]))}`)
    .join("");

  const { rates, messages } = data;
  const whatsapp = (usdPer: number) => monthlyCost({ costPerReply: 0, messages, usdPerWhatsApp: usdPer, free: rates.freePerNumberPerMonth }).whatsapp;
  const costs = `<h3>الموديل</h3>${table(head, [
    ...CLIENTS.map((n) => [`${n} ${n === 10 ? "مشتركين" : "مشترك"}`, ...models.map((m) => bdi(usd(m.monthly === null ? null : m.monthly * n)))]),
    ["مشترك واحد لديه 300 عنصر في القائمة", ...models.map((m) => bdi(usd(m.bigMonthly)))],
  ])}
<h3>رسوم WhatsApp من Meta، حسب بلد رقم العميل</h3>${table(
    ["", ...CLIENTS.map((n) => `${n} ${n === 10 ? "مشتركين" : "مشترك"}`)],
    Object.entries(rates.usdPerServiceMessage).map(([code, rate]) => [`${COUNTRY[code] ?? code} (${bdi(`$${rate.toFixed(4)}`)} للرسالة)`, ...CLIENTS.map((n) => bdi(usd(whatsapp(rate) * n)))]),
  )}
<p class="note">على افتراض ${messages} رسالة من العملاء شهرياً لكل مشترك ورد واحد لكل رسالة. أول ${rates.freePerNumberPerMonth} رد لكل رقم مجاني كل شهر. Web Chat بلا رسوم. ${
    rates.verified ? "الأسعار من جدول Meta الرسمي" : "<b>الأسعار ليست من جدول Meta الرسمي</b>"
  }، قُرئ في ${bdi(rates.readOn)}: <a href="${esc(rates.source)}">المصدر</a>.</p>`;

  const perModel = (pick: (line: ResultLine, c: EvalCase) => string | null) =>
    models
      .map((m) => {
        const shown = m.lines.flatMap((line) => {
          const c = caseById.get(line.caseId)!;
          const note = pick(line, c);
          return note === null ? [] : [entry(c, line, note)];
        });
        return `<details${shown.length <= 20 ? " open" : ""}><summary>${bdi(m.id)}: ${shown.length}</summary>${shown.join("")}</details>`;
      })
      .join("");
  const failures = perModel((line, c) => whyFailed(c, line) || null);
  const notInData = perModel((_, c) => (c.category === "not-in-data" ? "" : null));

  const sample = allCases
    .filter((c) => c.review)
    .map((c) => {
      const replies = models.flatMap((m) => {
        const line = m.lines.find((l) => l.caseId === c.id && l.run === 1);
        if (!line) return [];
        const button = (rate: string, label: string) => `<button type="button" data-rate="${rate}">${label}</button>`;
        return [`<div class="candidate" data-key="${esc(`${m.id} ${c.id}`)}" data-model="${esc(m.id)}"><h5>${bdi(m.id)}</h5>${replyText(line)}<div class="rate">${button("good", "جيد")}${button("fair", "مقبول")}${button("bad", "سيئ")}</div></div>`];
      });
      return replies.length ? `<article><h4>${bdi(c.id)}</h4>${conversation(c)}<div class="side">${replies.join("")}</div></article>` : "";
    })
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>قياس موديلات المساعد</title>
<style>
:root{--ink:#111a38;--soft:#5b6178;--line:#dfe2ec;--bg:#eef0f6;--ok:#1b7a47;--no:#b3261e;--brand:#3949ab}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 "Segoe UI",Tahoma,sans-serif}
main{max-width:1100px;margin:auto;padding:24px 16px 64px}h1{font-size:24px;margin:0}h2{font-size:19px;margin:40px 0 12px}h3{font-size:15px;margin:20px 0 8px}h4,h5{margin:0 0 6px;font-size:13px;color:var(--soft)}
.cards,.side{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.card,article,details,.scroll{background:#fff;border:1px solid var(--line);border-radius:12px}
.card{padding:16px}.card h3{margin:0}.result{font-size:20px;font-weight:700;margin:4px 0 8px}.pass .result,.ok b{color:var(--ok)}.fail .result,.no b{color:var(--no)}
.card ul{list-style:none;margin:0;padding:0}.card li{display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--line);padding:6px 0}.card li b{white-space:nowrap}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{padding:8px 12px;text-align:start;border-bottom:1px solid var(--line)}tbody tr:last-child>*{border-bottom:0}td{white-space:nowrap;font-variant-numeric:tabular-nums}tbody th{font-weight:400}
details{padding:12px 16px;margin-bottom:12px}summary{cursor:pointer;font-weight:600}article{padding:12px 14px;margin-top:12px}
.said,.reply,.none{margin:0 0 6px;padding:8px 12px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;width:fit-content;max-width:100%}
.said{background:#f3f4f8}.said.agent,.said.staff{background:#e6e9f7}.reply{background:var(--ink);color:#fff}.none{color:var(--no);padding-inline:0}.why,.note{color:var(--soft);font-size:13px;margin:6px 0 0}
.candidate{border-top:1px solid var(--line);padding-top:10px}.rate{display:flex;gap:6px}button{font:inherit;font-size:13px;padding:4px 14px;border:1px solid var(--line);border-radius:8px;background:#fff;color:inherit;cursor:pointer}button[aria-pressed=true]{background:var(--brand);border-color:var(--brand);color:#fff}button:focus-visible,summary:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
#totals{position:sticky;top:0;background:var(--bg);padding:8px 0;font-weight:600}
</style></head>
<body><main>
<h1>قياس موديلات المساعد</h1><p class="note">أُنشئ في ${bdi(data.madeAt.toISOString().slice(0, 10))} · ${allCases.length} سؤال مخترع · الإصدار ${data.sets.map((s) => s.version).join(" / ")}</p>
<h2>النتيجة</h2><div class="cards">${verdicts}</div>
<h2>الأرقام</h2>${metricsTables}
<h2>التكلفة الشهرية</h2>${costs}
<h2>قيّم الردود بنفسك</h2><p id="totals" role="status"></p>${sample}
<h2>الردود التي فيها خطأ</h2>${failures}
<h2>أسئلة لا جواب لها في البيانات</h2><p class="note">اقرأها كلها: يجب ألا يخترع الموديل أي معلومة.</p>${notInData}
</main>
<script>
const KEY = "eval-ratings", LABEL = { good: "جيد", fair: "مقبول", bad: "سيئ" };
let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
const boxes = [...document.querySelectorAll(".candidate")];
function show() {
  const totals = {};
  for (const box of boxes) {
    const t = (totals[box.dataset.model] ??= { good: 0, fair: 0, bad: 0, left: 0 });
    const rate = saved[box.dataset.key]; t[rate] === undefined ? t.left++ : t[rate]++;
    for (const b of box.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.rate === rate));
  }
  document.getElementById("totals").textContent = Object.entries(totals).map(([m, t]) => "\\u2068" + m + "\\u2069: " + Object.keys(LABEL).map((k) => LABEL[k] + " " + t[k]).join("، ") + "، بقي " + t.left).join(" · ");
}
document.addEventListener("click", (e) => {
  const button = e.target.closest("button[data-rate]"); if (!button) return;
  saved[button.closest(".candidate").dataset.key] = button.dataset.rate;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
  show();
});
show();
</script></body></html>
`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { messages: { type: "string", default: "1500" } } });
  const messages = Number(values.messages);
  if (!Number.isInteger(messages) || messages < 1) throw new Error("--messages must be a whole number above 0.");

  const dir = path.join(process.cwd(), "evals", "results");
  const results = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => readResults(path.join(dir, f))).filter((lines) => lines.length > 0);
  const list = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => null);
  const priceOf = async (label: string): Promise<Price | null> => {
    const { id, hosts } = parseLabel(label);
    try {
      return hosts.length ? await fetchHostPrice(id, hosts) : pickModel(list, id).price;
    } catch {
      return null;
    }
  };
  const html = renderReport({
    madeAt: new Date(),
    messages,
    rates: loadWhatsAppRates(),
    sets: SECTORS.map((sector) => ({ ...loadQuestions(sector), fixture: loadFixture(sector) })),
    models: await Promise.all(results.map(async (lines) => ({ id: lines[0].model, price: await priceOf(lines[0].model), lines }))),
  });
  const file = path.join(process.cwd(), "evals", "report.html");
  writeFileSync(file, html);
  console.log(file);
}

// Only as a command; tests import this file.
if (/[\\/]evals[\\/]src[\\/]report\.ts$/.test(process.argv[1] ?? "")) {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      redis.disconnect();
    });
}
