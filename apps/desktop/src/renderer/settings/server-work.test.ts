import { expect, test } from "vitest";
import { losesWork, parseServerWork, workSentence } from "./server-work.ts";
import type { ServerWork, WorkRun } from "./server-work.ts";

const names: Readonly<Record<string, string>> = { "claude-code": "Claude Code", codex: "Codex" };

const name = (provider: string): string => names[provider] ?? provider;

function run(chat: string, fate: WorkRun["fate"], change: Partial<WorkRun> = {}): WorkRun {
  return { chat, provider: undefined, waiting: false, fate, ...change };
}

const work = (runs: WorkRun[], terminals: ServerWork["terminals"] = []): ServerWork => ({
  runs,
  terminals,
});

test("the board's sentence: a Claude Code chat, the pnpm dev terminal and a waiting message", () => {
  const counted = work(
    [
      run("c1", "fails", { provider: "claude-code", waiting: true }),
      run("c2", "resumes", { provider: "anthropic" }),
    ],
    [
      { name: "pnpm dev", resumes: false },
      { name: "zsh", resumes: true },
    ],
  );

  expect(losesWork(counted)).toBe(true);
  expect(workSentence(counted, name)).toBe(
    "This stops 1 Claude Code chat and the pnpm dev terminal, and 1 chat's waiting message will start. Other chats pick up where they left off.",
  );
});

test("chats are counted once each, by provider, and many terminals by count", () => {
  const counted = work(
    [
      run("c1", "fails", { provider: "codex" }),
      run("c1", "fails", { provider: "codex" }),
      run("c2", "fails", { provider: "codex", waiting: true }),
      run("c3", "fails", { provider: "claude-code", waiting: true }),
      run("c4", "fails"),
    ],
    [
      { name: "a", resumes: false },
      { name: "b", resumes: false },
      { name: "c", resumes: false },
    ],
  );

  expect(workSentence(counted, name)).toBe(
    "This stops 2 Codex chats, 1 Claude Code chat, 1 chat and 3 terminals, and 2 chats' waiting messages will start.",
  );
  expect(
    workSentence(
      work(
        [],
        [
          { name: "vite", resumes: false },
          { name: "tsc --watch", resumes: false },
        ],
      ),
      name,
    ),
  ).toBe("This stops the vite and tsc --watch terminals.");
});

test("nothing is lost when every run resumes or waits and every terminal comes back", () => {
  expect(
    losesWork(work([run("c1", "resumes"), run("c2", "waits")], [{ name: "zsh", resumes: true }])),
  ).toBe(false);
  expect(losesWork(work([]))).toBe(false);
});

test("a server that can't count its work gets the general sentence", () => {
  expect(workSentence(undefined, name)).toBe(
    "Chats that can pause pick up where they left off. The others stop, and so do commands running in terminals.",
  );
});

test("server.work's answer is read with care, keeping what the sentence needs", () => {
  expect(
    parseServerWork({
      runs: [
        {
          id: "r1",
          chat: "c1",
          title: "Fix",
          status: "running",
          model: { provider: "claude-code", id: "opus" },
          external: true,
          waiting: true,
          fate: "fails",
        },
        { chat: "c2", fate: "explodes" },
      ],
      terminals: [{ id: "t1", name: "pnpm dev" }, { id: "t2" }],
    }),
  ).toEqual({
    runs: [{ chat: "c1", provider: "claude-code", waiting: true, fate: "fails" }],
    terminals: [{ name: "pnpm dev", resumes: false }],
  });
  expect(parseServerWork({ runs: [] })).toBeUndefined();
  expect(parseServerWork(null)).toBeUndefined();
});
