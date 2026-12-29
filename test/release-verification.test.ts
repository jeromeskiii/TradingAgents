// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyRelease } from "../scripts/verify-release.js";

test("release gate accepts only a signed version and matching platform binaries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-release-"));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pin = publicKey.export({ type: "spki", format: "pem" }).toString();
  const names = [
    "tradingagents-linux-x64",
    "tradingagents-linux-arm64",
    "tradingagents-darwin-x64",
    "tradingagents-darwin-arm64",
  ];
  try {
    for (const name of names) await writeFile(join(dir, name), name);
    const manifest = `${names.map((name) => `${createHash("sha256").update(name).digest("hex")}  ${name}`).join("\n")}\n`;
    await writeFile(join(dir, "SHA256SUMS"), manifest);
    await writeFile(
      join(dir, "SHA256SUMS.sig"),
      sign(null, Buffer.from(`TradingAgents self-update v1.2.3\n${manifest}`), privateKey),
    );
    await expect(verifyRelease(dir, "v1.2.3", pin)).resolves.toBeUndefined();
    await expect(verifyRelease(dir, "v1.2.4", pin)).rejects.toThrow("signature");
    await writeFile(join(dir, names[0] as string), "tampered");
    await expect(verifyRelease(dir, "v1.2.3", pin)).rejects.toThrow("Checksum mismatch");
    await writeFile(join(dir, "SHA256SUMS.sig"), Buffer.alloc(64));
    await expect(verifyRelease(dir, "v1.2.3", pin)).rejects.toThrow("signature");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
