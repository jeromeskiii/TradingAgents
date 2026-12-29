// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { reportParts } from "../src/cli/report/layout.js";
import { reportPdf } from "../src/cli/report/pdf.js";

test("exported report preserves headings, tables, code and citations as readable text", async () => {
  const parts = reportParts(
    [
      "## Findings",
      "",
      "A filing supports this conclusion [1].",
      "",
      "| Period | Revenue |",
      "| --- | ---: |",
      "| Q1 2026 | 123.45 |",
      "",
      "> Check the next filing.",
      "",
      "```text",
      "margin = profit / revenue",
      "```",
    ].join("\n"),
  );
  const pdf = await reportPdf({
    title: "Quarterly review",
    question: "What changed this quarter?",
    added: [],
    at: "2026-01-01T00:00:00Z",
    model: "test-model",
    version: "1.0.0",
    parts,
    sources: ["[1] Annual filing"],
  });
  const output = spawnSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
  if (output.error) throw new Error("Install Poppler (pdftotext) to run PDF tests", { cause: output.error });
  if (output.status !== 0) throw new Error(output.stderr);
  const text = output.stdout.replace(/\s+/g, " ");
  expect(text).toMatch(
    /Quarterly review.*What changed this quarter\?.*Findings.*A filing supports this conclusion \[1\].*Period Revenue.*Q1 2026 123\.45.*Check the next filing\..*margin = profit \/ revenue.*\[1\] Annual filing/,
  );
});
