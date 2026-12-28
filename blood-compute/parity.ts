// Parity suite: runs all 10 compute operations through both TypeScript (`src/compute/*`)
// and the native Blood binary (`blood-compute/bin/ta-compute`) and asserts numeric/structural parity.
import assert from "node:assert/strict";
import { correlate } from "../src/compute/correlation.ts";
import { evaluate } from "../src/compute/expression.ts";
import { indicatorsOf } from "../src/compute/indicators.ts";
import { optimizeOf } from "../src/compute/optimize.ts";
import { portfolioRiskOf } from "../src/compute/portfolio.ts";
import { relativeOf, riskOf } from "../src/compute/risk.ts";
import { screenOf } from "../src/compute/screen.ts";
import { dcfOf, waccOf } from "../src/compute/valuation.ts";
import { callBlood } from "./bridge.ts";

function approxEqual(a: unknown, b: unknown, path = "$", tol = 1e-6): void {
  if (a === b) return;
  if (a === null || a === undefined || b === null || b === undefined) {
    assert.equal(a ?? null, b ?? null, `mismatch at ${path}: ts=${a} blood=${b}`);
    return;
  }
  if (typeof a === "number" && typeof b === "number") {
    const diff = Math.abs(a - b);
    const scale = Math.max(1, Math.abs(a), Math.abs(b));
    assert.ok(diff <= tol * scale, `number mismatch at ${path}: ts=${a} blood=${b} diff=${diff}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    assert.equal(a.length, b.length, `array length mismatch at ${path}: ts=${a.length} blood=${b.length}`);
    for (let i = 0; i < a.length; i++) approxEqual(a[i], b[i], `${path}[${i}]`, tol);
    return;
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as Record<string, unknown>).filter(
      (k) => (a as Record<string, unknown>)[k] !== undefined,
    );
    const kb = Object.keys(b as Record<string, unknown>).filter(
      (k) => (b as Record<string, unknown>)[k] !== undefined,
    );
    const keys = new Set([...ka, ...kb]);
    for (const k of keys) {
      approxEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, tol);
    }
    return;
  }
  assert.deepEqual(a, b, `mismatch at ${path}`);
}

// Generate 60 deterministic daily business dates + 3 synthetic price series
const dates: string[] = [];
const start = Date.UTC(2024, 0, 2);
for (let i = 0; dates.length < 120; i++) {
  const d = new Date(start + i * 86_400_000);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) continue;
  dates.push(d.toISOString().slice(0, 10));
}

function makePrices(base: number, drift: number, amp: number, phase: number): number[] {
  const out: number[] = [base];
  for (let i = 1; i < dates.length; i++) {
    const r = drift + amp * Math.sin(i * 0.45 + phase) + 0.004 * Math.cos(i * 1.1 - phase);
    const prev = out[i - 1] ?? base;
    out.push(Number((prev * (1 + r)).toFixed(4)));
  }
  return out;
}

const aCloses = makePrices(100, 0.0012, 0.015, 0.0);
const bCloses = makePrices(50, 0.0005, 0.011, 1.2);
const mCloses = makePrices(400, 0.0008, 0.009, 0.4);

const sA = { label: "AAA", dates, values: aCloses, perYear: 252 };
const sB = { label: "BBB", dates, values: bCloses, perYear: 252 };
const sM = { label: "SPY", dates, values: mCloses, perYear: 252 };

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => {
    passed++;
    console.log(`PASS  ${name}`);
  });
}

await check("1. risk", () => {
  const ts = [riskOf(sA, 4.5), riskOf(sB, 4.5)];
  const bl = callBlood("risk", { series: [sA, sB], risk_free_annual_pct: 4.5 });
  approxEqual(ts, bl, "risk", 1e-4);
});

await check("2. relative", () => {
  const ts = relativeOf(sA, sM, 4.5);
  const bl = callBlood("relative", { asset: sA, benchmark: sM, risk_free_annual_pct: 4.5 });
  approxEqual(ts, bl, "relative", 1e-4);
});

await check("3. correlate", () => {
  const ts = correlate(
    [
      { label: "AAA", dates, values: aCloses },
      { label: "BBB", dates, values: bCloses },
      { label: "SPY", dates, values: mCloses },
    ],
    "returns",
  );
  const bl = callBlood("correlate", {
    series: [
      { label: "AAA", dates, values: aCloses },
      { label: "BBB", dates, values: bCloses },
      { label: "SPY", dates, values: mCloses },
    ],
    of_returns: true,
  });
  approxEqual(ts, bl, "correlate", 1e-4);
  // A series that does not change has no correlation.
  const flatSeries = { label: "FLAT", dates, values: dates.map(() => 100) };
  const tsFlat = correlate(
    [
      { label: "AAA", dates, values: aCloses },
      { label: "FLAT", dates, values: flatSeries.values },
    ],
    "returns",
  );
  const blFlat = callBlood("correlate", {
    series: [
      { label: "AAA", dates, values: aCloses },
      { label: "FLAT", dates, values: flatSeries.values },
    ],
    of_returns: true,
  });
  approxEqual(tsFlat, blFlat, "correlate.flat", 1e-4);
});

await check("4. portfolio", () => {
  const ts = portfolioRiskOf(
    [
      { series: sA, weight: 0.6 },
      { series: sB, weight: 0.4 },
    ],
    { benchmark: sM, riskFreePct: 4.5 },
  );
  const bl = callBlood("portfolio", {
    holdings: [
      { series: sA, weight: 0.6 },
      { series: sB, weight: 0.4 },
    ],
    benchmark: sM,
    risk_free_pct: 4.5,
  });
  approxEqual(ts, bl, "portfolio", 1e-4);
});

await check("5. wacc", () => {
  const inp = {
    risk_free_pct: 4.25,
    beta: 1.2,
    equity_risk_premium_pct: 5.5,
    cost_of_debt_pct: 6.0,
    tax_rate_pct: 21.0,
    equity_value: 800,
    debt_value: 200,
  };
  approxEqual(waccOf(inp), callBlood("wacc", inp), "wacc", 1e-4);
});

await check("6. dcf", () => {
  const inp = {
    base: 100,
    stages: [
      { years: 3, growth_pct: 12 },
      { years: 2, growth_pct: 6 },
    ],
    terminal_growth_pct: 2.5,
    discount_pct: 9.0,
    net_debt: 150,
    shares: 50,
    market_cap: 2000,
    mid_year: true,
    grid: { discount_pcts: [8, 9, 10], growth_pcts: [2, 2.5, 3] },
  };
  approxEqual(dcfOf(inp), callBlood("dcf", inp), "dcf", 1e-4);
});

await check("7. screen", () => {
  const req = {
    current: [
      {
        ciks: ["0001"],
        name: "Alpha",
        symbols: ["ALP"],
        value: 500,
        unit: "USD",
        period_start: "2024-01-01",
        period_end: "2024-12-31",
      },
      {
        ciks: ["0002"],
        name: "Beta",
        symbols: ["BET"],
        value: 800,
        unit: "USD",
        period_start: "2024-01-01",
        period_end: "2024-12-31",
      },
    ],
    prior: [
      {
        ciks: ["0001"],
        name: "Alpha",
        symbols: ["ALP"],
        value: 400,
        unit: "USD",
        period_start: "2023-01-01",
        period_end: "2023-12-31",
      },
      {
        ciks: ["0002"],
        name: "Beta",
        symbols: ["BET"],
        value: 700,
        unit: "USD",
        period_start: "2023-01-01",
        period_end: "2023-12-31",
      },
    ],
    rankBy: "value" as const,
    order: "desc" as const,
    top: 10,
  };
  approxEqual(screenOf(req), callBlood("screen", req), "screen", 1e-4);
});

await check("8. indicators", () => {
  const bars = {
    dates,
    highs: aCloses.map((c) => Number((c * 1.015).toFixed(4))),
    lows: aCloses.map((c) => Number((c * 0.985).toFixed(4))),
    closes: aCloses,
  };
  const requests = [
    { name: "sma" as const, periods: [5, 20] },
    { name: "ema" as const, periods: [10] },
    { name: "rsi" as const, periods: [14] },
    { name: "macd" as const, periods: [12, 26, 9] },
    { name: "bollinger" as const, periods: [20] },
    { name: "atr" as const, periods: [14] },
    { name: "adx" as const, periods: [14] },
    { name: "stochastic" as const, periods: [14, 3] },
    { name: "roc" as const, periods: [10] },
  ];
  const ts = indicatorsOf(bars, requests, 30);
  const bl = callBlood("indicators", { bars, requests, from: 30 });
  approxEqual(ts, bl, "indicators", 1e-6);
});

await check("9. optimize (min_variance, max_sharpe, risk_parity)", async () => {
  for (const method of ["min_variance", "max_sharpe", "risk_parity"] as const) {
    const ts = await optimizeOf([sA, sB, sM], {
      method,
      maxWeight: 0.7,
      riskFreePct: 2.0,
      frontierPoints: 5,
    });
    const bl = callBlood("optimize", {
      series: [sA, sB, sM],
      method,
      maxWeight: 0.7,
      riskFreePct: 2.0,
      frontierPoints: 5,
    });
    approxEqual(ts, bl, `optimize.${method}`, 1e-5);
  }
  // Near-identical holdings: weights add up to 100% and stay within the cap.
  const nearA = aCloses.map((v, i) => Number((v * (1 + i * 1e-8)).toFixed(6)));
  const sN = { label: "AAA2", dates, values: nearA, perYear: 252 };
  const tsNear = await optimizeOf([sA, sN, sM], {
    method: "max_sharpe",
    maxWeight: 0.6,
    riskFreePct: 2.0,
    frontierPoints: 5,
  });
  const blNear = callBlood<typeof tsNear>("optimize", {
    series: [sA, sN, sM],
    method: "max_sharpe",
    maxWeight: 0.6,
    riskFreePct: 2.0,
    frontierPoints: 5,
  });
  approxEqual(tsNear, blNear, "optimize.near_identical", 1e-5);
  for (const r of [tsNear, blNear]) {
    if ("error" in r) throw new Error(`optimize failed: ${r.error}`);
    const total = r.portfolio.weights.reduce((sum, w) => sum + w.weight, 0);
    assert.ok(Math.abs(total - 1) < 1e-6, `weights sum to ${total}, not 1`);
    for (const w of r.portfolio.weights) {
      assert.ok(w.weight <= 0.6 + 1e-9, `${w.label} exceeds the cap: ${w.weight}`);
    }
  }
});

await check("10. evaluate", () => {
  const cases = [
    "a + b * 3 ^ 2",
    "pct_change(closes[0], closes[-1])",
    "mean(closes[-10:]) / stdev(closes[-10:])",
    "percentile(closes, 90) - median(closes)",
    "skew(closes) + kurt(closes)",
    "[round(ln(a), 4), round(log(1000), 2), round(exp(1), 4)]",
  ];
  for (const expression of cases) {
    const ts = evaluate(expression, { a: 10, b: 2, closes: aCloses });
    assert.ok("value" in ts, `TS failed on ${expression}`);
    const bl = callBlood<{ scalar?: number; series?: (number | null)[] }>("evaluate", {
      expression,
      scalars: { a: 10, b: 2 },
      series: { closes: aCloses },
    });
    const blVal = bl.scalar !== undefined ? bl.scalar : bl.series;
    approxEqual(ts.value, blVal, `evaluate(${expression})`, 1e-6);
  }
});

console.log(`\nAll ${passed}/10 compute parity suites passed.`);
