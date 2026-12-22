import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { ChatsEntry, ChatsMessage } from "@nyte-ai/sdk/server";
import { handOff, writeHistory } from "../src/harness/handoff.ts";

const text = (value: string): ChatsMessage["parts"] => [{ type: "text", text: value }];
const user = (value: string): ChatsMessage => ({ role: "user", parts: text(value) });
const assistant = (value: string): ChatsMessage => ({ role: "assistant", parts: text(value) });
const summary = (value: string): ChatsMessage => ({ role: "compaction", parts: text(value) });
const tool = (
  id: string,
  name: string,
  input: Record<string, unknown>,
  output: string,
  result: Partial<ChatsMessage> = {},
): ChatsMessage[] => [
  { role: "assistant", parts: [{ type: "tool_call", id, name, input }] },
  { role: "tool", call: id, name, outcome: "ok", parts: text(output), ...result },
];

test("a tool call and its result read as one step, with what an edit changed in place of its text", () => {
  const { text: written, whole } = writeHistory(
    [
      user("fix it"),
      ...tool("c1", "shell", { command: "pnpm test" }, "1 failed", { outcome: "error" }),
      ...tool("c2", "edit", { path: "/a.ts", old: "x", new: "y" }, "Edited /a.ts", {
        edits: [{ path: "/a.ts", status: "modified", added: 1, removed: 1 }],
      }),
      assistant("Fixed."),
    ],
    10_000,
  );

  expect(written).toBe(
    [
      "User: fix it",
      'Tool shell (error): {"command":"pnpm test"}\n1 failed',
      "Tool edit: changed /a.ts\nEdited /a.ts",
      "Assistant: Fixed.",
    ].join("\n\n"),
  );
  expect(whole).toContain('"old":"x"');
});

test("a chat past its budget keeps its summary, first and latest requests, latest answer and latest step", () => {
  const filler = Array.from({ length: 200 }, (_, index) => [
    user(`question ${index} ${"q".repeat(200)}`),
    ...tool(`f${index}`, "shell", { command: `step ${index}` }, "o".repeat(900)),
    assistant(`answer ${index} ${"a".repeat(200)}`),
  ]).flat();
  const messages = [
    summary("They chose Postgres."),
    user("ORIGINAL: never touch the migrations"),
    ...filler,
    user("LATEST: now add the index"),
    assistant("LATEST ANSWER: added it"),
    ...tool("last", "shell", { command: "pnpm test" }, "LATEST RESULT: 3 failed"),
  ];
  const budget = 20_000;
  const { text: written } = writeHistory(messages, budget);

  expect(Buffer.byteLength(written)).toBeLessThan(budget + 1000);
  for (const kept of ["Postgres", "ORIGINAL", "LATEST:", "LATEST ANSWER", "LATEST RESULT"]) {
    expect(written).toContain(kept);
  }
  expect(written).toContain("answer 199");
  expect(written).not.toContain("answer 5 ");
  expect(written).toContain("[steps left out]");
  expect(written.indexOf("ORIGINAL")).toBeLessThan(written.indexOf("answer 199"));
});

test("a message too long for the budget is shortened, and one in another script counts by its bytes", () => {
  const budget = 12_000;
  const { text: written } = writeHistory(
    [user(`HEAD ${"漢".repeat(50_000)} TAIL`), assistant("Read.")],
    budget,
  );

  expect(Buffer.byteLength(written)).toBeLessThan(budget);
  expect(written).toContain("HEAD");
  expect(written).toContain("TAIL");
  expect(written).toContain("Assistant: Read.");
});

test("a command in the history can't run again", () => {
  expect(writeHistory([user("/deploy staging")], 1000).text).toBe("User: `/deploy` staging");
  expect(writeHistory([user("/usr/bin/env is missing")], 1000).text).toBe(
    "User: /usr/bin/env is missing",
  );
});

test("what was left out can be read in the session's own folder", () => {
  const folder = join(mkdtempSync(join(tmpdir(), "nyte-handoff-test-")), "session");
  const history = [
    user("build it"),
    ...tool("c1", "shell", { command: "build" }, `START${"x".repeat(5000)}exit 1`),
    user("next"),
  ].map((message, index): ChatsEntry => ({
    id: `entry_${index}`,
    number: index,
    run: "run_1",
    created_at: "",
    message,
  }));
  const context = handOff({ history, input: "entry_3" }, undefined, folder);
  const file = join(folder, "entry_3.md");

  expect(context).toContain(`All of it is in ${file};`);
  expect(context).toMatch(/START[\s\S]*characters left out[\s\S]*exit 1/u);
  expect(context).not.toContain("User: next");
  expect(readFileSync(file, "utf8")).toContain("x".repeat(5000));
  expect(statSync(folder).mode & 0o777).toBe(0o700);
});
