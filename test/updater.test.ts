// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmod, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { selfUpdate, type UpdateDeps, updateReport } from "../src/cli/self-update.js";

const trusted = generateKeyPairSync("ed25519");
const untrusted = generateKeyPairSync("ed25519");
const publicKey = trusted.publicKey.export({ format: "pem", type: "spki" }).toString();
const asset = "tradingagents";
const url = "https://example.test/release";
const original = "installed executable";
const legacy = ".tradingagents.partial";

type Failure =
  | "missing trust root"
  | "missing signature"
  | "untrusted signature"
  | "different signed version"
  | "altered manifest"
  | "download failure"
  | "checksum mismatch"
  | "startup failure";

function options(execPath: string, executable: string, failure?: Failure) {
  const requests: string[] = [];
  const digest = createHash("sha256")
    .update(failure === "checksum mismatch" ? "different executable" : executable)
    .digest("hex");
  const manifest = `${digest}  ${asset}\n`;
  const signedVersion = failure === "different signed version" ? "1.9.0" : "2.0.0";
  const signature = sign(
    null,
    Buffer.from(`TradingAgents self-update v${signedVersion}\n${manifest}`),
    failure === "untrusted signature" ? untrusted.privateKey : trusted.privateKey,
  );
  const fetch = Object.assign(
    async (input: Parameters<typeof globalThis.fetch>[0]) => {
      requests.push(String(input));
      switch (input) {
        case url:
          return Response.json({
            tag_name: "v2.0.0",
            assets: [
              { name: asset, browser_download_url: `${url}/binary` },
              { name: "SHA256SUMS", browser_download_url: `${url}/sums` },
              ...(failure === "missing signature"
                ? []
                : [{ name: "SHA256SUMS.sig", browser_download_url: `${url}/sig` }]),
            ],
          });
        case `${url}/sig`:
          return new Response(new Uint8Array(signature));
        case `${url}/sums`:
          return new Response(failure === "altered manifest" ? `${manifest}\n` : manifest);
        case `${url}/binary`:
          return failure === "download failure"
            ? new Response(null, { status: 503 })
            : new Response(executable);
        default:
          throw new Error(`Unexpected update request: ${input}`);
      }
    },
    { preconnect() {} },
  );
  const deps: UpdateDeps = {
    execPath,
    current: "1.0.0",
    lookup: { url, asset },
    trustedKey: failure === "missing trust root" ? "" : publicKey,
    fetch,
  };
  return { deps, requests };
}

const expected: Record<Failure, string> = {
  "missing trust root": "no trusted release signing key",
  "missing signature": "signature is missing or invalid",
  "untrusted signature": "signature is missing or invalid",
  "different signed version": "signature is missing or invalid",
  "altered manifest": "signature is missing or invalid",
  "download failure": "503",
  "checksum mismatch": "does not match its checksum",
  "startup failure": "did not start",
};

test.each(Object.entries(expected) as [Failure, string][])(
  "self-update preserves the installed executable after %s",
  async (failure, reason) => {
    const dir = await mkdtemp(join(tmpdir(), "ta-update-"));
    const execPath = join(dir, asset);
    const executable = "replacement executable";
    const probes: string[] = [];
    try {
      await writeFile(execPath, original, { mode: 0o700 });
      const { deps, requests } = options(execPath, executable, failure);
      const result = await updateReport(() =>
        selfUpdate({
          ...deps,
          run: async (file) => {
            probes.push(await readFile(file, "utf8"));
            throw new Error("could not start replacement");
          },
        }),
      );
      expect(result).toMatchObject({ failed: true, updated: false });
      expect(result.text).toContain(reason);
      expect(await readFile(execPath, "utf8")).toBe(original);
      expect(await readdir(dir)).toEqual([asset]);
      expect(probes).toEqual(failure === "startup failure" ? [executable] : []);
      if (failure === "missing trust root") expect(requests).toEqual([]);
      if (
        ["missing signature", "untrusted signature", "different signed version", "altered manifest"].includes(
          failure,
        )
      ) {
        expect(requests).not.toContain(`${url}/binary`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("a validated download uses private staging and leaves the old staging name alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-update-"));
  const execPath = join(dir, asset);
  try {
    await writeFile(execPath, original, { mode: 0o700 });
    await writeFile(join(dir, legacy), "preexisting file");
    const { deps } = options(execPath, "signed replacement");
    let stage: string | undefined;
    let mode: number | undefined;
    let installedDuringProbe: string | undefined;
    const result = await selfUpdate({
      ...deps,
      run: async (file) => {
        stage = dirname(file);
        mode = (await stat(stage)).mode & 0o777;
        installedDuringProbe = await readFile(execPath, "utf8");
        return "2.0.0";
      },
    });
    expect(stage).toStartWith(join(await realpath(dir), ".tradingagents.update-"));
    expect(mode).toBe(0o700);
    expect(installedDuringProbe).toBe(original);
    expect(result).toEqual({ kind: "updated", from: "1.0.0", to: "2.0.0" });
    expect(await readFile(execPath, "utf8")).toBe("signed replacement");
    expect(await readFile(join(dir, legacy), "utf8")).toBe("preexisting file");
    expect((await readdir(dir)).sort()).toEqual([legacy, asset]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the real version probe has a private working directory and no inherited credential", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-update-"));
  const execPath = join(dir, asset);
  const executable = [
    "#!/bin/sh",
    '[ "$1" = --version ] || exit 1',
    '[ -z "$TA_TEST_PROVIDER_KEY" ] || exit 2',
    '[ "$HOME" = "$PWD" ] && [ "$TMPDIR" = "$PWD" ] && [ "$TRADINGAGENTS_HOME" = "$PWD" ] || exit 3',
    'printf "%s\\n" 2.0.0',
    "",
  ].join("\n");
  const old = process.env.TA_TEST_PROVIDER_KEY;
  process.env.TA_TEST_PROVIDER_KEY = "fake-test-credential";
  try {
    await writeFile(execPath, original, { mode: 0o700 });
    const { deps } = options(execPath, executable);
    expect(await selfUpdate(deps)).toEqual({ kind: "updated", from: "1.0.0", to: "2.0.0" });
    expect(await readFile(execPath, "utf8")).toBe(executable);
  } finally {
    if (old === undefined) delete process.env.TA_TEST_PROVIDER_KEY;
    else process.env.TA_TEST_PROVIDER_KEY = old;
    await rm(dir, { recursive: true, force: true });
  }
});

test("self-update refuses a group-writable install directory before fetching", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-update-"));
  const execPath = join(dir, asset);
  try {
    await writeFile(execPath, original, { mode: 0o700 });
    await chmod(dir, 0o770);
    const { deps, requests } = options(execPath, "signed replacement");
    expect(await selfUpdate(deps)).toEqual({
      kind: "refused",
      reason: expect.stringContaining("writable only by you"),
    });
    expect(requests).toEqual([]);
    expect(await readFile(execPath, "utf8")).toBe(original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
