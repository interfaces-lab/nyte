import type { ChatsChange, ChatsStep } from "@nyte-ai/sdk/server";
import { DiffRenderable, LineNumberRenderable, RGBA, getTreeSitterClient } from "@opentui/core";
import type { Renderable } from "@opentui/core";
import { expect, test } from "bun:test";
import { themeFor } from "../../src/lib/theme.ts";
import { Transcript } from "../../src/ui/transcript/transcript.tsx";
import { CHAT, newState } from "../model/state.ts";
import { mountUi } from "./mount.ts";

const RUN = "run_00000000-0000-7000-8000-000000000001";
const TURN = "entry_00000000-0000-7000-8000-000000000001";
const AT = "2026-12-05T00:00:00Z";

const mountTranscript = (options: { readonly expanded?: boolean } = {}) =>
  mountUi({
    width: 92,
    height: 24,
    state: { ...newState({ created: true }), ...options },
    view: Transcript,
  });

test("a settled command's multi-line output stays on its own card and never leaks to inline cards", async () => {
  const mounted = await mountTranscript();

  try {
    const chatEvent: ChatsChange = {
      chat: { id: CHAT, title: "Test", folder: "/work", held: false },
      head: TURN,
      read_through: "0",
      turns: [
        {
          id: TURN,
          created_at: AT,
          sequence: "1",
          run: RUN,
          text: "Check",
          work: { calls: 2 },
          steps: [],
        },
      ],
      runs: [{ id: RUN, created_at: AT, status: "running" }],
      inbox: [],
    };

    const branch: ChatsStep = {
      key: "call:a",
      created_at: AT,
      entry: "entry_00000000-0000-7000-8000-000000000002",
      kind: "tool",
      name: "shell",
      input: { command: "git branch --show-current" },
      outcome: "ok",
      result: "entry_00000000-0000-7000-8000-000000000003",
      text: "main",
    };
    const runningLs: ChatsStep = {
      key: "call:b",
      created_at: AT,
      entry: "entry_00000000-0000-7000-8000-000000000004",
      kind: "tool",
      name: "shell",
      input: { command: "ls" },
    };
    const doneLs: ChatsStep = {
      ...runningLs,
      outcome: "ok",
      result: "entry_00000000-0000-7000-8000-000000000005",
      text: "alpha.txt\nbeta.txt",
    };
    const pwd: ChatsStep = {
      key: "call:c",
      created_at: AT,
      entry: "entry_00000000-0000-7000-8000-000000000006",
      kind: "tool",
      name: "shell",
      input: { command: "pwd" },
      outcome: "ok",
      result: "entry_00000000-0000-7000-8000-000000000007",
      text: "/work",
    };

    for (const steps of [
      [branch, runningLs],
      [branch, doneLs],
      [branch, doneLs, pwd],
    ]) {
      mounted.store.dispatch({
        kind: "chat-event",
        chat: CHAT,
        event: { ...chatEvent, turns: chatEvent.turns.map((turn) => ({ ...turn, steps })) },
      });
      await mounted.setup.renderOnce();
    }

    const lines = mounted.setup
      .captureCharFrame()
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /git branch|\bls\b|\bpwd\b|alpha|beta/u.test(line));

    expect(lines).toEqual([
      "✓ Ran git branch --show-current  main",
      "✓ Ran ls  2 lines",
      "alpha.txt",
      "beta.txt",
      "✓ Ran pwd  /work",
    ]);
  } finally {
    await mounted.close();
  }
});

function diffGutters(root: Renderable): readonly (string | null)[] {
  const diffs: DiffRenderable[] = [];
  const walk = (node: Renderable): void => {
    if (node instanceof DiffRenderable) diffs.push(node);

    for (const child of node.getChildren()) walk(child);
  };

  walk(root);

  return diffs.map((diff) => {
    const gutter = diff.getChildren().find((child) => child instanceof LineNumberRenderable);

    return gutter?.getLineSigns().get(-1)?.after ?? null;
  });
}

test("ctrl+o expand and collapse resyncs DiffView gutters to match a fresh mount", async () => {
  const beforeLines = Array.from(
    { length: 120 },
    (_, i) => `const x${String(i + 1)} = ${String(i + 1)};`,
  );
  const afterLines = [...beforeLines];
  afterLines[1] = "const x2 = 999;";
  afterLines[2] = "const x3 = 999;";
  afterLines[104] = "const x105 = 999;";
  afterLines[105] = "const x106 = 999;";

  const step: ChatsStep = {
    key: "call:edit-multi",
    created_at: AT,
    entry: "entry_00000000-0000-7000-8000-000000000002",
    result: "entry_00000000-0000-7000-8000-000000000003",
    kind: "tool",
    name: "edit",
    tool: { kind: "edit" },
    input: {
      path: "/work/src/big.txt",
      old: beforeLines.join("\n"),
      new: afterLines.join("\n"),
    },
    outcome: "ok",
    edits: [{ path: "/work/src/big.txt", status: "modified", added: 2, removed: 2 }],
  };
  const chatEvent: ChatsChange = {
    chat: { id: CHAT, title: "Gutter", folder: "/work", held: false },
    head: TURN,
    read_through: "1",
    turns: [
      {
        id: TURN,
        created_at: AT,
        sequence: "1",
        run: RUN,
        text: "Edit",
        work: { steps: 1, calls: 1 },
        steps: [step],
      },
    ],
    runs: [{ id: RUN, created_at: AT, ended_at: AT, status: "completed" }],
    inbox: [],
  };

  const toggled = await mountTranscript({ expanded: false });
  const freshExpanded = await mountTranscript({ expanded: true });

  try {
    for (const mounted of [toggled, freshExpanded]) {
      mounted.store.dispatch({ kind: "chat-event", chat: CHAT, event: chatEvent });
      await mounted.setup.renderOnce();
    }

    const collapsed = diffGutters(toggled.setup.renderer.root);
    const expectedExpanded = diffGutters(freshExpanded.setup.renderer.root);

    expect(collapsed).toEqual(["  "]);
    expect(expectedExpanded).toEqual(["    ", "  "]);

    toggled.store.dispatch({ kind: "toggle-tools" });
    await toggled.setup.renderOnce();
    expect(diffGutters(toggled.setup.renderer.root)).toEqual(expectedExpanded);

    toggled.store.dispatch({ kind: "toggle-tools" });
    await toggled.setup.renderOnce();
    expect(diffGutters(toggled.setup.renderer.root)).toEqual(collapsed);

    toggled.store.dispatch({ kind: "toggle-tools" });
    await toggled.setup.renderOnce();
    expect(diffGutters(toggled.setup.renderer.root)).toEqual(expectedExpanded);
  } finally {
    await toggled.close();
    await freshExpanded.close();
  }
});

const settled = (options: {
  readonly steps?: ChatsStep[];
  readonly answer?: string;
}): ChatsChange => ({
  chat: { id: CHAT, title: "", folder: "/work", held: false },
  head: TURN,
  read_through: "1",
  turns: [
    {
      id: TURN,
      created_at: AT,
      sequence: "1",
      run: RUN,
      text: "Go",
      work: {},
      steps: options.steps ?? [],
      ...(options.answer === undefined
        ? {}
        : { answer: { id: TURN, created_at: AT, sequence: "2", text: options.answer } }),
    },
  ],
  runs: [{ id: RUN, created_at: AT, ended_at: "2026-12-05T00:01:12Z", status: "completed" }],
  inbox: [],
});

test("the words an edit changed stand out in its diff", async () => {
  await getTreeSitterClient().initialize();
  const mounted = await mountTranscript();
  const step: ChatsStep = {
    key: "call:edit",
    created_at: AT,
    entry: "entry_00000000-0000-7000-8000-000000000002",
    result: "entry_00000000-0000-7000-8000-000000000003",
    kind: "tool",
    name: "edit",
    tool: { kind: "edit" },
    input: { path: "/work/notes.txt", old: "ship on Friday", new: "ship on Monday" },
    outcome: "ok",
  };

  try {
    mounted.store.dispatch({ kind: "chat-event", chat: CHAT, event: settled({ steps: [step] }) });
    await mounted.setup.waitForVisualIdle();
    const theme = themeFor("auto", "dark", true);
    const marked = (color: string): readonly string[] =>
      mounted.setup
        .captureSpans()
        .lines.flatMap((line) => line.spans)
        .filter((span) => span.bg.equals(RGBA.fromHex(color)))
        .map((span) => span.text);

    expect(marked(theme.diffRemovedEmphasis)).toEqual(["Friday"]);
    expect(marked(theme.diffAddedEmphasis)).toEqual(["Monday"]);
  } finally {
    await mounted.close();
  }
});

test.each([
  ["prose, on its last line", "Done.\n\nAll is\nwell.", "well.  Worked for 1m 12s"],
  ["a list, on its last item", "- one\n- two", "- two  Worked for 1m 12s"],
  ["words it holds twice, below them", "Done.\n\n- Done.", "Worked for 1m 12s"],
  ["a code block, below it", "Run:\n\n```\nls\n```", "Worked for 1m 12s"],
  ["a table with an empty cell, below it", "| a | b |\n|---|---|\n| 1 |  |", "Worked for 1m 12s"],
])("a reply that ends in %s says once how long it took", async (_, answer, line) => {
  const mounted = await mountTranscript();

  try {
    mounted.store.dispatch({ kind: "chat-event", chat: CHAT, event: settled({ answer }) });
    await mounted.setup.renderOnce();
    const told = mounted.setup
      .captureCharFrame()
      .split("\n")
      .filter((row) => row.includes("Worked for"))
      .map((row) => row.trim());

    expect(told).toEqual([line]);
  } finally {
    await mounted.close();
  }
});
