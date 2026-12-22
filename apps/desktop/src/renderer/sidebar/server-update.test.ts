import { expect, test } from "vitest";
import type { ShellServerWait } from "../../shared/bridge-contract.ts";
import { waitsOnlyInFront, waitSentence } from "./server-update.ts";

const NAMES: Readonly<Record<string, string>> = { "claude-code": "Claude Code", codex: "Codex" };

const sentence = (...on: ShellServerWait[]): string =>
  waitSentence(on, (provider) => NAMES[provider] ?? provider);

const claude = { kind: "chats", count: 1, provider: "claude-code" } as const;
const terminal = { kind: "terminal", name: "pnpm dev" } as const;
const file = { kind: "file", name: "a.txt" } as const;

test.each<readonly [string, ShellServerWait]>([
  ["Waiting for 1 Claude Code chat", claude],
  ["Waiting for 2 Codex chats", { kind: "chats", count: 2, provider: "codex" }],
  ["Waiting for 1 other-agent chat", { kind: "chats", count: 1, provider: "other-agent" }],
  ["Waiting for 1 chat", { kind: "chats", count: 1 }],
  ["Waiting for 3 chats", { kind: "chats", count: 3 }],
  ["Waiting for the pnpm dev terminal", terminal],
  ["Waiting for a terminal", { kind: "terminal", name: "" }],
  ["Waiting for unsaved changes in a.txt", file],
  ["Waiting for unsaved changes in the Editor", { kind: "file", name: "" }],
  ["Finishes when you leave Nyte", { kind: "in_front" }],
  ["Restart to finish it", { kind: "unknown" }],
])("%s", (expected, wait) => {
  expect(sentence(wait)).toBe(expected);
});

test("several name the first of files, chats, then terminals, and count the rest", () => {
  expect(sentence(terminal, claude, terminal)).toBe("Waiting for 1 Claude Code chat and 2 more");
  expect(sentence(terminal, claude, file)).toBe("Waiting for unsaved changes in a.txt and 2 more");
  expect(sentence(claude, { kind: "chats", count: 3 })).toBe(
    "Waiting for 1 Claude Code chat and 3 more",
  );
  expect(sentence(terminal, { kind: "terminal", name: "" })).toBe(
    "Waiting for the pnpm dev terminal and 1 more",
  );
});

test("Nyte being in front, or a server that can't say, isn't counted with the rest", () => {
  expect(sentence({ kind: "in_front" }, claude)).toBe("Waiting for 1 Claude Code chat");
  expect(sentence({ kind: "unknown" }, file)).toBe("Waiting for unsaved changes in a.txt");
  expect(sentence()).toBe("Restart to finish it");
});

test("only Nyte being in front, alone, means nothing would be lost", () => {
  expect(waitsOnlyInFront([{ kind: "in_front" }])).toBe(true);
  expect(waitsOnlyInFront([{ kind: "in_front" }, claude])).toBe(false);
  expect(waitsOnlyInFront([{ kind: "unknown" }])).toBe(false);
  expect(waitsOnlyInFront([])).toBe(false);
});
