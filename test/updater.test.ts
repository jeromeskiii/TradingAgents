// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selfUpdate, updateReport } from "../src/cli/self-update.js";

test.each(["download failure", "checksum mismatch", "startup failure"] as const)(
  "self-update preserves the installed executable after %s",
  async (failure) => {
    const dir = await mkdtemp(join(tmpdir(), "ta-update-"));
    const asset = "tradingagents";
    const execPath = join(dir, asset);
    const url = "https://example.test/release";
    const executable = "replacement executable";
    const sums = "https://example.test/sums";
    const digest = createHash("sha256")
      .update(failure === "checksum mismatch" ? "different executable" : executable)
      .digest("hex");
    const probes: { args: string[]; bytes: string }[] = [];
    try {
      await writeFile(execPath, "installed executable", { mode: 0o700 });
      const result = await updateReport(() =>
        selfUpdate({
          execPath,
          current: "1.0.0",
          lookup: { url, asset },
          fetch: async (input) => {
            switch (input) {
              case url:
                return Response.json({
                  tag_name: "v2.0.0",
                  assets: [
                    { name: asset, browser_download_url: `${url}/binary` },
                    { name: "SHA256SUMS", browser_download_url: sums },
                  ],
                });
              case sums:
                return new Response(`${digest}  ${asset}\n`);
              case `${url}/binary`:
                return failure === "download failure"
                  ? new Response(null, { status: 503 })
                  : new Response(executable);
              default:
                throw new Error(`Unexpected update request: ${input}`);
            }
          },
          run: async (file, args) => {
            probes.push({ args, bytes: await readFile(file, "utf8") });
            throw new Error("could not start replacement");
          },
        }),
      );
      expect(result).toMatchObject({ failed: true, updated: false });
      expect(await readFile(execPath, "utf8")).toBe("installed executable");
      expect(await readdir(dir)).toEqual([asset]);
      expect(probes).toEqual(
        failure === "startup failure" ? [{ args: ["--version"], bytes: executable }] : [],
      );
      expect(result.text).toContain(
        {
          "download failure": "503",
          "checksum mismatch": "does not match its checksum",
          "startup failure": "did not start",
        }[failure],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
