// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
/**
 * Feature-flagged compute dispatch: set `TA_COMPUTE=blood` to run all compute kernels through the
 * native Blood engine (`blood-compute/bin/ta-compute --serve`). Defaults to pure TypeScript.
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { correlate as tsCorrelate } from "./correlation.js";
import { evaluate as tsEvaluate, type Value } from "./expression.js";
import { type Bars, type Indicator, indicatorsOf as tsIndicatorsOf, type Values } from "./indicators.js";
import { type Optimization, optimizeOf as tsOptimizeOf } from "./optimize.js";
import { type PortfolioRisk, portfolioRiskOf as tsPortfolioRiskOf } from "./portfolio.js";
import {
  type PriceSeries,
  type Relative,
  type Risk,
  relativeOf as tsRelativeOf,
  riskOf as tsRiskOf,
} from "./risk.js";
import { type Screen, screenOf as tsScreenOf } from "./screen.js";
import type { Series } from "./series.js";
import { type Dcf, dcfOf as tsDcfOf, waccOf as tsWaccOf, type Wacc } from "./valuation.js";

type BloodCommand =
  | "risk"
  | "relative"
  | "correlate"
  | "portfolio"
  | "wacc"
  | "dcf"
  | "screen"
  | "indicators"
  | "optimize"
  | "evaluate";

type Reply<T> = { ok?: T; error?: string };

const DEFAULT_BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../../blood-compute/bin/ta-compute");

export function isBloodEnabled(): boolean {
  return process.env.TA_COMPUTE?.toLowerCase() === "blood";
}

function binaryPath(): string {
  return process.env.TA_COMPUTE_BIN || DEFAULT_BIN;
}

class BloodWorker {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly queue: { resolve: (line: string) => void; reject: (err: Error) => void }[] = [];
  private dead: Error | null = null;

  constructor(bin: string) {
    if (!existsSync(bin)) {
      throw new Error(
        `TA_COMPUTE=blood binary not found at ${bin} (run: cd blood-compute && blood build -o bin/ta-compute)`,
      );
    }
    this.child = spawn(bin, ["--serve"], { stdio: ["pipe", "pipe", "pipe"] });
    // Keep the event loop alive only while a request is in flight.
    this.setActive(false);

    const rl = createInterface({ input: this.child.stdout });
    rl.on("line", (line) => {
      const next = this.queue.shift();
      if (this.queue.length === 0) this.setActive(false);
      next?.resolve(line);
    });
    this.child.on("exit", (code, signal) => {
      const err = new Error(`blood-compute worker exited (code=${code}, signal=${signal})`);
      this.dead = err;
      while (this.queue.length) this.queue.shift()?.reject(err);
    });
    this.child.on("error", (err) => {
      this.dead = err;
      while (this.queue.length) this.queue.shift()?.reject(err);
    });
  }

  private setActive(active: boolean): void {
    if (active) {
      this.child.ref();
      (this.child.stdout as { ref?: () => void }).ref?.();
    } else {
      this.child.unref();
      for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) {
        (stream as { unref?: () => void }).unref?.();
      }
    }
  }

  request<T>(command: BloodCommand, payload: unknown): Promise<Reply<T>> {
    if (this.dead) return Promise.reject(this.dead);
    return new Promise((resolve, reject) => {
      this.queue.push({
        resolve: (line) => {
          try {
            resolve(JSON.parse(line) as Reply<T>);
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        },
        reject,
      });
      this.setActive(true);
      this.child.stdin.write(`${command}\t${JSON.stringify(payload)}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill();
  }
}

let worker: BloodWorker | null = null;

function getWorker(): BloodWorker {
  if (!worker) worker = new BloodWorker(binaryPath());
  return worker;
}

export function closeBloodWorker(): void {
  worker?.close();
  worker = null;
}

async function callBlood<T>(command: BloodCommand, payload: unknown): Promise<T | { error: string }> {
  const reply = await getWorker().request<T>(command, payload);
  if (reply.error !== undefined) return { error: reply.error };
  return reply.ok as T;
}

export async function riskOf(series: PriceSeries, riskFreeAnnualPct = 0): Promise<Risk | { error: string }> {
  if (!isBloodEnabled()) return tsRiskOf(series, riskFreeAnnualPct);
  const res = await callBlood<Risk[]>("risk", {
    series: [series],
    risk_free_annual_pct: riskFreeAnnualPct,
  });
  if ("error" in res) return res;
  return res[0] ?? { error: "empty risk reply" };
}

export async function relativeOf(
  asset: PriceSeries,
  benchmark: PriceSeries,
  riskFreeAnnualPct = 0,
): Promise<Relative | { error: string }> {
  if (!isBloodEnabled()) return tsRelativeOf(asset, benchmark, riskFreeAnnualPct);
  return callBlood<Relative>("relative", {
    asset,
    benchmark,
    risk_free_annual_pct: riskFreeAnnualPct,
  });
}

export async function correlate(
  series: readonly Series[],
  of: "returns" | "levels",
): Promise<ReturnType<typeof tsCorrelate>> {
  if (!isBloodEnabled()) return tsCorrelate(series, of);
  return callBlood<Exclude<ReturnType<typeof tsCorrelate>, { error: string }>>("correlate", {
    series,
    of_returns: of === "returns",
  });
}

export async function portfolioRiskOf(
  holdings: readonly { series: PriceSeries; weight: number }[],
  options: { benchmark?: PriceSeries; riskFreePct?: number } = {},
): Promise<PortfolioRisk | { error: string }> {
  if (!isBloodEnabled()) return tsPortfolioRiskOf(holdings, options);
  return callBlood<PortfolioRisk>("portfolio", {
    holdings,
    ...(options.benchmark ? { benchmark: options.benchmark } : {}),
    risk_free_pct: options.riskFreePct ?? 0,
  });
}

export async function waccOf(inputs: Parameters<typeof tsWaccOf>[0]): Promise<Wacc | { error: string }> {
  if (!isBloodEnabled()) return tsWaccOf(inputs);
  return callBlood<Wacc>("wacc", inputs);
}

export async function dcfOf(inputs: Parameters<typeof tsDcfOf>[0]): Promise<Dcf | { error: string }> {
  if (!isBloodEnabled()) return tsDcfOf(inputs);
  return callBlood<Dcf>("dcf", inputs);
}

export async function screenOf(inputs: Parameters<typeof tsScreenOf>[0]): Promise<Screen> {
  if (!isBloodEnabled()) return tsScreenOf(inputs);
  const res = await callBlood<Screen>("screen", inputs);
  if ("error" in res) throw new Error(res.error);
  return res;
}

export async function indicatorsOf(
  bars: Bars,
  requests: Parameters<typeof tsIndicatorsOf>[1],
  from: number,
): Promise<{ columns: Record<string, Values>; results: (Indicator | { label: string; error: string })[] }> {
  if (!isBloodEnabled()) return tsIndicatorsOf(bars, requests, from);
  const res = await callBlood<{
    columns: Record<string, Values>;
    results: (Indicator | { label: string; error: string })[];
  }>("indicators", { bars, requests, from });
  if ("error" in res) throw new Error(res.error);
  return res;
}

export async function optimizeOf(
  series: readonly PriceSeries[],
  options: Parameters<typeof tsOptimizeOf>[1],
): Promise<Optimization | { error: string }> {
  if (!isBloodEnabled()) return tsOptimizeOf(series, options);
  return callBlood<Optimization>("optimize", {
    series,
    method: options.method,
    ...(options.maxWeight === undefined ? {} : { maxWeight: options.maxWeight }),
    riskFreePct: options.riskFreePct ?? 0,
    frontierPoints: options.frontierPoints ?? 0,
  });
}

export async function evaluate(
  expression: string,
  values: Readonly<Record<string, Value>>,
): Promise<{ value: Value } | { error: string }> {
  if (!isBloodEnabled()) return tsEvaluate(expression, values);
  const scalars: Record<string, number> = {};
  const series: Record<string, readonly (number | null)[]> = {};
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === "number") scalars[k] = v;
    else series[k] = v;
  }
  const res = await callBlood<{ scalar?: number; series?: (number | null)[] }>("evaluate", {
    expression,
    scalars,
    series,
  });
  if ("error" in res) return res;
  return { value: res.scalar !== undefined ? res.scalar : (res.series ?? []) };
}
