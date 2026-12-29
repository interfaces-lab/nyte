import { expect, test, vi } from "vitest";
import type { ChatsEntry, ChatsMessage } from "@nyte-ai/sdk/server";
import { chatTitler } from "../src/titles.ts";

const entry = (role: ChatsMessage["role"], text: string, number = 1): ChatsEntry => ({
  id: `entry_${number}`,
  number,
  run: "run_1",
  created_at: "",
  message: { role, parts: [{ type: "text", text }] },
});

function openTurn(history: readonly ChatsEntry[], untitled = true) {
  const titled = Promise.withResolvers<string>();
  const setTitle = vi.fn(async (title: string) => titled.resolve(title));
  const chat = { id: "chat_1" as const, title: "", held: false, created_at: "", updated_at: "" };

  return { turn: { chat, history, untitled, setTitle }, setTitle, titled: titled.promise };
}

test("an untitled chat takes the first non-empty line, cut to 100 chars, and named chats are left alone", async () => {
  const name = chatTitler({ signal: new AbortController().signal, log: () => undefined });
  const { turn, titled } = openTurn([entry("user", "/plan Why does fetch time out?")]);
  const write = vi.fn(async () => `\n  ${"a".repeat(120)}  \nbecause`);

  name(turn, write);
  expect(await titled).toBe(`${"a".repeat(97)}...`);
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({
      text: expect.stringContaining("<message>\nWhy does fetch time out?\n</message>"),
    }),
    expect.any(AbortSignal),
  );

  const ignored = vi.fn(async () => "Another");

  name(openTurn([entry("user", "hello")], false).turn, ignored);
  expect(ignored).not.toHaveBeenCalled();
});

test("a chat is asked about once at a time, and again after an answer of NONE", async () => {
  const name = chatTitler({ signal: new AbortController().signal, log: () => undefined });
  const { turn, setTitle } = openTurn([entry("user", "hey")]);
  const answer = Promise.withResolvers<string>();
  const write = vi.fn(() => answer.promise);

  name(turn, write);
  name(turn, write);
  expect(write).toHaveBeenCalledOnce();
  answer.resolve("NONE");
  await expect
    .poll(() => {
      name(turn, write);

      return write.mock.calls.length;
    })
    .toBe(2);
  expect(setTitle).not.toHaveBeenCalled();
});
