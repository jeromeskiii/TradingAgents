// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
// Regression check under Node.js: with no other active handles, BloodWorker must stay ref'd while a
// request is in flight (no exit 13) and unref once idle so Node exits cleanly without closeBloodWorker().
import assert from "node:assert/strict";
import { evaluate, riskOf } from "../dist/compute/backend.js";

assert.equal(process.env.TA_COMPUTE?.toLowerCase(), "blood", "run with TA_COMPUTE=blood");

const dates = Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
const values = dates.map((_, i) => 100 + i * 0.5 + (i % 3));

const risk = await riskOf({ label: "NODE", dates, values, perYear: 252 }, 4);
assert.ok(!("error" in risk), `riskOf failed: ${JSON.stringify(risk)}`);
assert.equal(risk.label, "NODE");
assert.equal(typeof risk.volatility_pct, "number");

const expr = await evaluate("a + b * 2", { a: 2, b: 3 });
assert.deepEqual(expr, { value: 8 });

// Concurrent requests: worker must stay ref'd until the last queued reply arrives.
const both = await Promise.all([evaluate("a * 3", { a: 4 }), evaluate("a + 5", { a: 5 })]);
assert.deepEqual(both, [{ value: 12 }, { value: 10 }]);

console.log("node-smoke: ok");
