// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RELEASE_SIGNING_KEY } from "../src/config/release.js";

const files = [
  "tradingagents-linux-x64",
  "tradingagents-linux-arm64",
  "tradingagents-darwin-x64",
  "tradingagents-darwin-arm64",
];

export async function verifyRelease(
  dir: string,
  tag: string,
  trustedKey = RELEASE_SIGNING_KEY,
): Promise<void> {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag)) throw new Error("Invalid release tag");
  if (!trustedKey) throw new Error("Release signing key is not pinned");
  const key = createPublicKey(trustedKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Release signing key must be Ed25519");
  const manifest = await readFile(join(dir, "SHA256SUMS"));
  const signature = await readFile(join(dir, "SHA256SUMS.sig"));
  if (
    signature.length !== 64 ||
    !verify(
      null,
      Buffer.concat([Buffer.from(`TradingAgents self-update ${tag}\n`), manifest]),
      key,
      signature,
    )
  ) {
    throw new Error("Invalid release manifest signature");
  }
  const entries = manifest.toString("utf8").trimEnd().split("\n");
  if (entries.length !== files.length) throw new Error("Unexpected checksum manifest");
  for (const name of files) {
    const lines = entries.filter((line) => line.endsWith(`  ${name}`));
    if (lines.length !== 1 || !/^[0-9a-f]{64} {2}[a-z0-9-]+$/.test(lines[0] ?? "")) {
      throw new Error(`Missing or duplicate checksum for ${name}`);
    }
    const actual = createHash("sha256")
      .update(await readFile(join(dir, name)))
      .digest("hex");
    if (actual !== lines[0]?.slice(0, 64)) throw new Error(`Checksum mismatch for ${name}`);
  }
}

if (import.meta.main) {
  const [dir, tag] = process.argv.slice(2);
  if (!dir || !tag) throw new Error("Usage: bun scripts/verify-release.ts <directory> <tag>");
  await verifyRelease(dir, tag);
  console.log(`Verified signed release ${tag}`);
}
