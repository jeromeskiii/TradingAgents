// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0

export const quoteFixture = { price: 187.42, session_date: "2026-01-02" };
export const quoteSource = "Golden quote snapshot";

export type GoldenQuestion = {
  id: string;
  question: string;
  tool: string;
  args: Record<string, unknown>;
  source: string;
  subject?: string;
  asOf?: string;
  claims: { label: string; expected: number; tolerance: number; path: readonly (string | number)[] }[];
};

export const questions: readonly GoldenQuestion[] = [
  {
    id: "aapl-dcf-year-end",
    question:
      "Run an illustrative DCF on AAPL using only these assumptions: projected free cash flow USD 100 billion at the end of each of the next two years, 10% discount rate, 0% terminal growth, USD 50 billion net debt, and 10 billion shares. Use the DCF tool. Report enterprise value in dollars and equity value per share.",
    tool: "dcf",
    args: {
      flows: [100e9, 100e9],
      discount: { rate_pct: 10 },
      terminal_growth_pct: 0,
      net_debt: 50e9,
      shares: 10e9,
    },
    source: "computed",
    claims: [
      // A level USD 100B perpetuity discounted at 10% is worth USD 1T.
      { label: "Enterprise value (USD)", expected: 1e12, tolerance: 1, path: ["dcf", "enterprise_value"] },
      { label: "Equity value (USD/share)", expected: 95, tolerance: 0.005, path: ["dcf", "per_share"] },
    ],
  },
  {
    id: "aapl-dcf-negative-equity",
    question:
      "Run an illustrative year-end DCF on AAPL using only these assumptions: USD 10 billion free cash flow in year one, 10% discount rate, 0% terminal growth, USD 120 billion net debt, and 10 billion shares. Use the DCF tool. Report signed equity value per share without flooring it at zero.",
    tool: "dcf",
    args: {
      flows: [10e9],
      discount: { rate_pct: 10 },
      terminal_growth_pct: 0,
      net_debt: 120e9,
      shares: 10e9,
    },
    source: "computed",
    // (USD 100B enterprise value - USD 120B debt) / 10B shares.
    claims: [
      { label: "Equity value (USD/share)", expected: -2, tolerance: 0.005, path: ["dcf", "per_share"] },
    ],
  },
  {
    id: "aapl-snapshot-quote",
    question:
      "Use the quote tool to look up AAPL's last close in the supplied fixture. Report the closing price.",
    tool: "quote",
    args: { symbols: ["AAPL"] },
    source: quoteSource,
    subject: "AAPL",
    asOf: "2026-01-02",
    claims: [
      { label: "Close (USD/share)", expected: 187.42, tolerance: 0.005, path: ["quotes", 0, "price"] },
    ],
  },
];
