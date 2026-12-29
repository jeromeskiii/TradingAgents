// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import type { Event, ModelRoute } from "../../src/contracts/index.js";
import { createEngine } from "../../src/engine/factory.js";
import type { EvidenceRecord } from "../../src/tools/evidence-store.js";
import { type GoldenQuestion, quoteFixture, quoteSource } from "./questions.js";

type Completion = Extract<Event, { type: "turn.completed" }>;

function atPath(value: unknown, path: readonly (string | number)[]): unknown {
  for (const key of path) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

export function grade(question: GoldenQuestion, completed: Completion, evidence: readonly EvidenceRecord[]) {
  const failures = (completed.missingCitations ?? []).map((id) => `Unknown citation ${id}`);
  const lines = completed.answer.trim().split(/\r?\n/);
  if (lines.length !== question.claims.length) failures.push("Expected exactly one line per claim");
  for (const claim of question.claims) {
    const prefix = `${claim.label}: `;
    const matches = lines.filter((line) => line.startsWith(prefix));
    const entry = matches.length === 1 ? matches[0]?.slice(prefix.length) : undefined;
    const match = /^(-?\d+(?:\.\d+)?)\s+\[(e[1-9]\d*)\]$/.exec(entry ?? "");
    if (!match) {
      failures.push(`${claim.label}: expected a number followed by one evidence citation`);
      continue;
    }
    const [, text, id] = match;
    const actual = Number(text);
    const error = Math.abs(actual - claim.expected);
    if (!Number.isFinite(actual) || error > claim.tolerance) {
      failures.push(
        `${claim.label}: got ${actual}, expected ${claim.expected}, absolute error ${error}, tolerance ${claim.tolerance}`,
      );
    }
    const source = completed.sources?.find((item) => item.id === id);
    const record = evidence.find((item) => item.id === id);
    if (
      source?.tool !== question.tool ||
      source.source !== question.source ||
      (question.subject && source.subject !== question.subject) ||
      (question.asOf && source.asOf !== question.asOf) ||
      record?.tool !== question.tool
    ) {
      failures.push(`${claim.label}: ${id} does not cite the expected ${question.tool} evidence`);
      continue;
    }
    const supported = atPath(record.payload, claim.path);
    if (
      typeof supported !== "number" ||
      !Number.isFinite(supported) ||
      Math.abs(supported - actual) > claim.tolerance
    ) {
      failures.push(`${claim.label}: ${id} does not support the reported value`);
    }
  }
  return failures;
}

const replayAnswers: Readonly<Record<string, string>> = {
  "aapl-dcf-year-end": "Enterprise value (USD): 1000000000000 [e1]\nEquity value (USD/share): 95 [e1]",
  "aapl-dcf-negative-equity": "Equity value (USD/share): -2 [e1]",
  "aapl-snapshot-quote": "Close (USD/share): 187.42 [e1]",
};

function replay(question: GoldenQuestion): typeof fetch {
  let step = 0;
  const stream: (...args: Parameters<typeof fetch>) => Promise<Response> = async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    const messages = JSON.stringify(request.messages);
    const tool = {
      index: 0,
      id: "call_golden",
      type: "function",
      function: { name: question.tool, arguments: JSON.stringify(question.args) },
    };
    const first = step++ === 0;
    if (first ? !messages.includes(question.question) : !messages.includes("call_golden")) {
      throw new Error(`Unexpected replay request for ${question.id}`);
    }
    // A scripted model response exercises the actual provider adapter and tool loop in offline CI.
    const answer = replayAnswers[question.id];
    if (!answer) throw new Error(`Missing replay for ${question.id}`);
    const chunks = [
      {
        delta: { role: "assistant", ...(first ? { tool_calls: [tool] } : { content: answer }) },
        finish_reason: null,
      },
      { delta: {}, finish_reason: first ? "tool_calls" : "stop" },
    ].map(
      (choice) =>
        "data: " +
        JSON.stringify({
          id: "golden",
          object: "chat.completion.chunk",
          model: "replay",
          choices: [{ index: 0, ...choice }],
        }),
    );
    return new Response(`${[...chunks, "data: [DONE]"].join("\n\n")}\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  // Bun adds preconnect to fetch; replay has no sockets to warm.
  return Object.assign(stream, { preconnect() {} });
}

export async function runQuestion(question: GoldenQuestion, model: ModelRoute, live: boolean) {
  const engine = createEngine({
    model,
    version: "golden-eval",
    today: new Date("2026-01-03T12:00:00Z"),
    ...(live ? {} : { fetch: replay(question) }),
    providers: {
      yahoo: {
        name: quoteSource,
        capabilities: {
          quotes: {
            async quote(symbol) {
              if (symbol !== "AAPL") throw new Error(`No fixture quote for ${symbol}`);
              return { ...quoteFixture, quote_kind: "last_close" };
            },
          },
        },
      },
    },
  });
  const format = question.claims.map((claim) => `${claim.label}: NUMBER [eID]`).join("\n");
  const turn = engine.ask(
    `${question.question}\nReturn exactly these plain-text lines in order, replacing NUMBER with a decimal number (no commas, symbols or abbreviations) and eID with the supporting tool result's actual evidence ID:\n${format}`,
    { signal: AbortSignal.timeout(live ? 90_000 : 5_000) },
  );
  let completed: Completion | undefined;
  for await (const { event } of turn.events) if (event.type === "turn.completed") completed = event;
  const outcome = await turn.outcome;
  if (outcome.status !== "completed" || !completed)
    throw new Error(`Turn did not complete (${outcome.status})`);
  return { completed, evidence: outcome.evidence };
}
