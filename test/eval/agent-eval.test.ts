// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import type { ModelRoute } from "../../src/contracts/index.js";
import { questions } from "./questions.js";
import { grade, runQuestion } from "./runner.js";

const live = process.env.TA_EVAL_LIVE === "1";
const model: ModelRoute = live
  ? {
      provider: "openai",
      model: process.env.TA_EVAL_MODEL ?? "gpt-4o-mini",
      apiKey: process.env.TA_EVAL_OPENAI_KEY ?? "",
    }
  : {
      provider: "openai-compatible",
      model: "replay",
      baseURL: "https://replay.invalid/v1",
      thinking: "none",
      sampling: { thinking: {}, plain: {} },
    };

if (model.provider === "openai" && !model.apiKey)
  throw new Error("TA_EVAL_OPENAI_KEY is required for live evaluation");

for (const question of questions) {
  test(
    `${live ? "live" : "replay"} agent eval: ${question.id}`,
    async () => {
      const { completed, evidence } = await runQuestion(question, model, live);
      expect(grade(question, completed, evidence)).toEqual([]);
    },
    live ? 100_000 : 10_000,
  );
}

if (!live) {
  test("grader rejects wrong numbers, missing citations, and misattributed evidence", async () => {
    const question = questions.find(({ id }) => id === "aapl-snapshot-quote");
    if (!question) throw new Error("Missing quote question");
    const { completed, evidence } = await runQuestion(question, model, false);
    const wrongNumber = completed.answer.replace("187.42", "187.52");
    expect(grade(question, { ...completed, answer: wrongNumber }, evidence)).toEqual([
      expect.stringContaining("absolute error"),
      expect.stringContaining("does not support"),
    ]);
    const inventedCitation = completed.answer.replace("[e1]", "[e99]");
    expect(grade(question, { ...completed, answer: inventedCitation }, evidence)).toEqual([
      expect.stringContaining("does not cite"),
    ]);
    expect(
      grade(question, { ...completed, answer: completed.answer.replace(" [e1]", "") }, evidence),
    ).toEqual([expect.stringContaining("expected a number followed by one evidence citation")]);
    const wrongSource = (completed.sources ?? []).map((source) => ({ ...source, subject: "MSFT" }));
    expect(grade(question, { ...completed, sources: wrongSource }, evidence)).toEqual([
      expect.stringContaining("does not cite"),
    ]);
  });
}
