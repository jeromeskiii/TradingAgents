// Minimal Node/Bun bridge to the native Blood compute engine (`blood-compute/bin/ta-compute`).
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BIN = resolve(dirname(fileURLToPath(import.meta.url)), "bin/ta-compute");

export type BloodCommand =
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

export function callBlood<T>(command: BloodCommand, payload: unknown, binPath = DEFAULT_BIN): T {
  const stdout = execFileSync(binPath, [command], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const reply = JSON.parse(stdout) as { ok?: T; error?: string };
  if (reply.error !== undefined) throw new Error(reply.error);
  return reply.ok as T;
}
