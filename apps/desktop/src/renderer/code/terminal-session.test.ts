// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { expect, test } from "vitest";
import { endedWithServer } from "../terminal/holds-terminal.ts";
import { attachTerminalInput, exitMessage } from "./terminal-session.tsx";

test("a shell's end says whether it exited, was killed, or went with its server", () => {
  expect([0, 3, -1, null].map((code) => exitMessage(code))).toEqual([
    "Shell exited",
    "Shell exited with code 3",
    "Shell was ended by a signal",
    "The Nyte server restarted, which ended this shell.",
  ]);
});

test("only an exit without a code went with the server", async () => {
  const terminal = { folder: "/repo", columns: 80, rows: 24, pid: 1, started_at: 1, epoch: 1 };
  const stub = {
    async *watch() {
      yield await Promise.resolve({
        cursor: 1,
        terminals: [
          { ...terminal, id: "term_live" },
          { ...terminal, id: "term_exited", exit: { code: 0 } },
          { ...terminal, id: "term_lost", exit: {} },
        ],
      });
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one watch the check makes
  const connection = stub as unknown as Connection;
  const ended = (id: string): Promise<boolean> =>
    endedWithServer(connection, id, new AbortController().signal);

  expect(await ended("term_live")).toBe(false);
  expect(await ended("term_exited")).toBe(false);
  expect(await ended("term_lost")).toBe(true);
});

test("the key that begins a composition isn't also typed", () => {
  const sent: string[] = [];
  const element = document.createElement("div");
  const textarea = document.createElement("textarea");
  const terminal = { key: () => new TextEncoder().encode("k"), selectionText: () => "" };
  const stop = attachTerminalInput({
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- what a key press asks of the terminal
    terminal: terminal as unknown as Parameters<typeof attachTerminalInput>[0]["terminal"],
    element,
    textarea,
    takesInput: () => true,
    send: (bytes) => sent.push(new TextDecoder().decode(bytes)),
    typed: () => undefined,
    focused: () => undefined,
  });
  const press = (keyCode: number): void => {
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", keyCode }));
  };

  press(229);
  expect(sent).toEqual([]);
  press(75);
  expect(sent).toEqual(["k"]);
  stop();
});
