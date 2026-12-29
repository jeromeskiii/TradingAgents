// Copyright 2026 Tauric Research
// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { render } from "ink";
import { ChatApp } from "../src/cli/ChatApp.js";

test("chat edits and submits a draft, and exits through a slash command", async () => {
  const rawModes: boolean[] = [];
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (enabled: boolean) => rawModes.push(enabled),
  });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 100, rows: 35 });
  let printed = "";
  stdout.on("data", (chunk) => {
    printed += stripVTControlCharacters(String(chunk));
  });
  const asked: string[] = [];
  const saved: string[] = [];
  const unexpected = (): never => {
    throw new Error("Unexpected chat action");
  };
  const instance = render(
    <ChatApp
      engine={{
        ask(question) {
          asked.push(question);
          return {
            id: "t1",
            events: { async *[Symbol.asyncIterator]() {} },
            outcome: Promise.reject(new Error("stubbed turn")),
            cancel() {},
          };
        },
      }}
      info={{
        version: "1.0.0",
        model: "test-model",
        provider: "test",
        data: "offline",
        tauricKey: false,
        sync: "off",
      }}
      history={{ entries: ["earlier question"], add: (question) => saved.push(question) }}
      setup={{ facts: unexpected, actions: unexpected }}
      sessions={{
        list: unexpected,
        current: () => "test",
        deletesFromAccount: false,
        delete: unexpected,
        startNew: unexpected,
        open: unexpected,
      }}
      sync={{ wanted: async () => false, answer: unexpected }}
    />,
    { stdin, stdout, stderr: stdout, interactive: true, debug: true, patchConsole: false },
  );
  async function send(keys: string) {
    stdin.write(keys);
    await instance.waitUntilRenderFlush();
  }
  try {
    await instance.waitUntilRenderFlush();
    await send("draft text");
    await send("\x1b[A");
    expect(printed).toContain("earlier question");
    await send("\x1b[B");
    await send("\x7f");
    await send("t!");
    await send("\r");
    expect(asked).toEqual(["draft text!"]);
    expect(saved).toEqual(asked);
    await send("/exit");
    stdin.write("\r");
    await instance.waitUntilExit();
    expect(rawModes).toEqual([true, false]);
  } finally {
    instance.unmount();
    stdin.destroy();
    stdout.destroy();
  }
});
