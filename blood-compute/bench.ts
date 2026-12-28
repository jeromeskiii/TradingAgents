// Benchmark & end-to-end flag verification: TypeScript vs Blood (--serve worker & one-shot).
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  closeBloodWorker,
  correlate,
  evaluate,
  indicatorsOf,
  optimizeOf,
  portfolioRiskOf,
  riskOf,
} from "../src/compute/backend.ts";
import { callBlood } from "./bridge.ts";

// Deterministic synthetic market data: 500 sessions x 20 holdings
const SESSIONS = 500;
const HOLDINGS = 20;

const dates: string[] = [];
const start = Date.UTC(2023, 0, 2);
for (let i = 0; dates.length < SESSIONS; i++) {
  const d = new Date(start + i * 86_400_000);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) continue;
  dates.push(d.toISOString().slice(0, 10));
}

function makeSeries(idx: number) {
  const drift = 0.0002 + (idx % 7) * 0.00018;
  const amp = 0.008 + (idx % 5) * 0.003;
  const phase = idx * 0.7;
  const closes: number[] = [50 + idx * 10];
  for (let i = 1; i < SESSIONS; i++) {
    const r =
      drift +
      amp * Math.sin(i * (0.21 + idx * 0.03) + phase) +
      0.004 * Math.cos(i * (0.83 + idx * 0.07) - phase);
    const prev = closes[i - 1] ?? 50;
    closes.push(Number((prev * (1 + r)).toFixed(4)));
  }
  return { label: `H${idx + 1}`, dates, values: closes, perYear: 252 };
}

const allSeries = Array.from({ length: HOLDINGS }, (_, i) => makeSeries(i));
const firstSeries = allSeries[0] as (typeof allSeries)[number];
const bars = {
  dates,
  highs: firstSeries.values.map((c) => Number((c * 1.012).toFixed(4))),
  lows: firstSeries.values.map((c) => Number((c * 0.988).toFixed(4))),
  closes: firstSeries.values,
};
const indicatorReqs = [
  { name: "sma" as const, periods: [50, 200] },
  { name: "ema" as const, periods: [12, 26] },
  { name: "rsi" as const, periods: [14] },
  { name: "macd" as const, periods: [12, 26, 9] },
  { name: "bollinger" as const, periods: [20] },
  { name: "atr" as const, periods: [14] },
  { name: "adx" as const, periods: [14] },
  { name: "stochastic" as const, periods: [14, 3] },
  { name: "roc" as const, periods: [20] },
];

async function measure(iters: number, fn: () => Promise<unknown>): Promise<number> {
  // warmup
  await fn();
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) await fn();
  return (performance.now() - t0) / iters;
}

type BenchRow = {
  name: string;
  iters: number;
  tsMs: number;
  bloodServeMs: number;
  bloodOneshotMs: number;
};

const rows: BenchRow[] = [];

async function bench(
  name: string,
  iters: number,
  runBackend: () => Promise<unknown>,
  runOneshot: () => unknown,
) {
  process.env.TA_COMPUTE = "ts";
  const tsVal = await runBackend();
  const tsMs = await measure(iters, runBackend);

  process.env.TA_COMPUTE = "blood";
  const blVal = await runBackend();
  const bloodServeMs = await measure(iters, runBackend);

  // Sanity check both backends returned valid non-error objects
  assert.ok(tsVal && typeof tsVal === "object" && !("error" in tsVal), `${name}: TS errored`);
  assert.ok(blVal && typeof blVal === "object" && !("error" in blVal), `${name}: Blood errored`);

  const oneshotIters = Math.min(iters, 10);
  const bloodOneshotMs = await measure(oneshotIters, async () => runOneshot());

  rows.push({ name, iters, tsMs, bloodServeMs, bloodOneshotMs });
}

await bench(
  "evaluate (expr over 500 closes)",
  100,
  () =>
    evaluate("pct_change(closes[0], closes[-1]) + stdev(closes[-60:]) * 10", { closes: firstSeries.values }),
  () =>
    callBlood("evaluate", {
      expression: "pct_change(closes[0], closes[-1]) + stdev(closes[-60:]) * 10",
      scalars: {},
      series: { closes: firstSeries.values },
    }),
);

await bench(
  "risk (500 sessions)",
  50,
  () => riskOf(firstSeries, 4.5),
  () => callBlood("risk", { series: [firstSeries], risk_free_annual_pct: 4.5 }),
);

await bench(
  "indicators (9 indicators x 500 bars)",
  30,
  () => indicatorsOf(bars, indicatorReqs, 200),
  () => callBlood("indicators", { bars, requests: indicatorReqs, from: 200 }),
);

await bench(
  "correlate (10 series x 500 sessions)",
  30,
  () => correlate(allSeries.slice(0, 10), "returns"),
  () => callBlood("correlate", { series: allSeries.slice(0, 10), of_returns: true }),
);

await bench(
  "portfolio (20 holdings x 500 sessions)",
  20,
  () =>
    portfolioRiskOf(
      allSeries.map((series) => ({ series, weight: 1 / HOLDINGS })),
      { benchmark: firstSeries, riskFreePct: 4.5 },
    ),
  () =>
    callBlood("portfolio", {
      holdings: allSeries.map((series) => ({ series, weight: 1 / HOLDINGS })),
      benchmark: firstSeries,
      risk_free_pct: 4.5,
    }),
);

await bench(
  "optimize max_sharpe + 10-pt frontier (20x500)",
  10,
  () =>
    optimizeOf(allSeries, {
      method: "max_sharpe",
      maxWeight: 0.25,
      riskFreePct: 2.0,
      frontierPoints: 10,
    }),
  () =>
    callBlood("optimize", {
      series: allSeries,
      method: "max_sharpe",
      maxWeight: 0.25,
      riskFreePct: 2.0,
      frontierPoints: 10,
    }),
);

await bench(
  "optimize risk_parity (20x500)",
  10,
  () => optimizeOf(allSeries, { method: "risk_parity" }),
  () => callBlood("optimize", { series: allSeries, method: "risk_parity" }),
);

closeBloodWorker();

console.log("\nBenchmark (avg ms/call — lower is better):");
console.log(
  "Workload".padEnd(48) +
    "TS (Bun)".padStart(12) +
    "Blood --serve".padStart(16) +
    "Blood 1-shot".padStart(15) +
    "Serve vs TS".padStart(14),
);
console.log("-".repeat(105));
for (const r of rows) {
  const ratio = r.tsMs / r.bloodServeMs;
  const tag = ratio >= 1 ? `${ratio.toFixed(2)}x faster` : `${(1 / ratio).toFixed(2)}x slower`;
  console.log(
    r.name.padEnd(48) +
      `${r.tsMs.toFixed(2)}ms`.padStart(12) +
      `${r.bloodServeMs.toFixed(2)}ms`.padStart(16) +
      `${r.bloodOneshotMs.toFixed(2)}ms`.padStart(15) +
      tag.padStart(14),
  );
}
