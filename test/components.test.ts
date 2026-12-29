import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldKey, fieldPaste, fieldShown, openField } from "../src/cli/form/field-state.js";
import { reportPdf } from "../src/cli/report/pdf.js";
import { checksumOf } from "../src/cli/self-update.js";
import { releaseAsset, releaseOf } from "../src/cli/updates.js";
import { readCredentials, writeCredentials } from "../src/config/credentials.js";

test("credentials preserve existing entries and reject malformed files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ta-credentials-"));
  try {
    const path = join(dir, "credentials.json");
    await writeCredentials(path, { model: "first-credential-value" });
    await writeCredentials(path, { modelEndpoint: "https://example.com" });
    const problems: string[] = [];
    expect(await readCredentials(path, problems)).toMatchObject({
      model: "first-credential-value",
      modelEndpoint: "https://example.com",
    });
    expect(problems).toEqual([]);
    expect((await stat(path)).mode & 0o077).toBe(0);
    await writeFile(path, "not json");
    await expect(writeCredentials(path, { model: "replacement-value" })).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe("not json");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("release metadata requires a matching executable and checksum file", () => {
  const asset = releaseAsset("linux", "x64");
  if (!asset) throw new Error("missing Linux x64 release asset");
  const release = {
    tag_name: "v1.2.3",
    assets: [
      { name: asset, browser_download_url: "https://example.com/app" },
      { name: "SHA256SUMS", browser_download_url: "https://example.com/sums" },
    ],
  };
  expect(releaseOf(release, asset)?.version).toBe("1.2.3");
  expect(releaseOf({ ...release, assets: release.assets.slice(0, 1) }, asset)).toBeUndefined();
  expect(releaseOf({ ...release, tag_name: "v1.2.3-beta" }, asset)).toBeUndefined();
  const digest = "a".repeat(64);
  expect(checksumOf(`${digest}  ${asset}\n`, asset)).toBe(digest);
  expect(checksumOf(`${digest}  ${asset}\n${digest}  ${asset}\n`, asset)).toBeUndefined();
});

test("report renderer returns a PDF document", async () => {
  const bytes = await reportPdf({
    title: "Example",
    question: "Why?",
    added: [],
    at: "2026-01-01T00:00:00Z",
    model: "test",
    version: "1",
    parts: [],
    sources: [],
  });
  expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
  expect(Buffer.from(bytes).toString("latin1")).toContain("%%EOF");
});

test("terminal secret input masks text and stops pasted input at a newline", () => {
  const state = fieldPaste(openField("secret"), "secret\nignored");
  expect(fieldShown(state).text).toBe("••••••");
  expect(fieldKey(state, { input: "", key: { return: true } })).toEqual({ kind: "submit", value: "secret" });
  expect(fieldKey(state, { input: "", key: { escape: true } })).toEqual({ kind: "back" });
});
