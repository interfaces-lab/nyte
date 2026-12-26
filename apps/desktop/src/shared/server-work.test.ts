import { expect, test } from "vitest";
import type { AppWork, AppWorkRun } from "@nyte-ai/sdk/server";
import { losesWork, workSentence } from "./server-work.ts";

const names: Readonly<Record<string, string>> = { "claude-code": "Claude Code", codex: "Codex" };

const name = (provider: string): string => names[provider] ?? provider;

function run(
  chat: string,
  fate: AppWorkRun["fate"],
  { provider, waiting }: { readonly provider?: string; readonly waiting?: boolean } = {},
): AppWorkRun {
  const model = provider === undefined ? undefined : { provider, id: "model" };

  return { id: `run_${chat}`, chat, title: "", status: "running", fate, model, waiting };
}

const work = (
  runs: AppWorkRun[],
  terminals: readonly { readonly name: string; readonly resumes: boolean }[] = [],
  paths: readonly string[] = [],
): AppWork => ({
  runs,
  terminals: terminals.map((terminal) => ({ id: "term_1", ...terminal })),
  documents: paths.map((path) => ({ path })),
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

test("a server that can't count its work gets the general sentence, and one that loses none says so", () => {
  expect(workSentence(undefined, name)).toBe(
    "Chats pick up where they left off once it starts again. Commands running in terminals stop. Unsaved changes in files that aren't open in a window may be lost.",
  );
  expect(workSentence(work([run("c1", "waits")]), name)).toBe(
    "Chats pick up where they left off once it starts again.",
  );
});

test("unsaved text comes back with the server, so it isn't lost work", () => {
  expect(losesWork(work([], [], ["/w/a.txt"]))).toBe(false);
  expect(workSentence(work([run("c1", "fails")], [], ["/w/a.txt"]), name)).toBe(
    "This stops 1 chat.",
  );
});

test("subagents working after their chat's run count as lost work", () => {
  const subagents = [
    { chat: "chat_1", name: "Parser" },
    { chat: "chat_1", name: "Wrapper" },
  ] as const;
  const counted = { ...work([], [{ name: "vite", resumes: false }]), subagents: [...subagents] };

  expect(losesWork({ ...work([]), subagents: [...subagents] })).toBe(true);
  expect(workSentence(counted, name)).toBe("This stops 2 subagents and the vite terminal.");
});

test("a terminal whose name can't be read is counted", () => {
  expect(workSentence(work([], [{ name: "", resumes: false }]), name)).toBe(
    "This stops 1 terminal.",
  );
});

test("programs under the debugger end with the server, and count as lost work", () => {
  const debugging = [
    { session: "abc", target: "shop", folder: "/repo" },
    { session: "def", target: "cart.ts", folder: "/repo", chat: "chat_1" as const },
  ];

  expect(losesWork({ ...work([]), debugging })).toBe(true);
  expect(workSentence({ ...work([], [{ name: "vite", resumes: false }]), debugging }, name)).toBe(
    "This stops the vite terminal and 2 programs under the debugger.",
  );
});
