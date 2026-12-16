import type { ChatsChange, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { DiffRenderable, SyntaxStyle } from "@opentui/core";
import type { Renderable } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { createMemo, createRoot } from "solid-js";
import { AppProvider } from "../src/app/context.tsx";
import { createStore } from "../src/app/store.ts";
import { themeFor } from "../src/lib/theme.ts";
import type { Msg } from "../src/model/msg.ts";
import { reduce } from "../src/model/reduce.ts";
import { deriveScreen } from "../src/model/screen.ts";
import { initialState } from "../src/model/state.ts";
import type { State } from "../src/model/state.ts";
import { Screen } from "../src/ui/screen.tsx";

const USAGE = `Times what one streamed token and one keystroke cost on a long chat, and counts the diff views a token mounts again (it should be 0).

  bun --preload ./test/preload.ts --preload @opentui/solid/preload scripts/bench.ts

  TURNS=<n>  how long the chat is (30)
  SOAK=<n>   only stream n tokens, to profile with bun --cpu-prof
`;

if (process.argv.includes("--help")) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const TURNS = Number(process.env["TURNS"] ?? 30);
const SOAK = Number(process.env["SOAK"] ?? 0);
const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const RUN_DONE = "run_00000000-0000-7000-8000-000000000001";
const RUN_LIVE = "run_00000000-0000-7000-8000-000000000002";
const AT = "2026-12-05T00:00:00Z";

const id = (n: number) => `entry_00000000-0000-7000-8000-${String(n).padStart(12, "0")}` as const;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

const file = (seed: number, lines = 160): string =>
  Array.from(
    { length: lines },
    (_, i) =>
      `  const value${String(i)} = compute(${String(seed)}, ${String(i)}); // line ${String(i)}`,
  ).join("\n");

function steps(t: number): ChatsStep[] {
  let n = 0;
  const step = (extra: Partial<ChatsStep>): ChatsStep => ({
    key: `call:${String(t)}-${String(n)}`,
    created_at: AT,
    entry: id(100_000 + t * 100 + n++),
    kind: "tool",
    ...extra,
  });
  const edits = Array.from({ length: 4 }, (_, k) => {
    const before = file(t * 10 + k);

    return step({
      name: "edit",
      label: "edit src/file.ts",
      input: {
        path: `/work/src/file${String(k)}.ts`,
        old: before,
        new: before.replaceAll(/line 4\d/gu, "line changed").replace("value7 ", "renamed7 "),
      },
      result: id(200_000 + t * 100 + n),
      outcome: "ok",
      text: "ok",
    });
  });
  const shells = Array.from({ length: 4 }, () =>
    step({
      name: "bash",
      label: "$ pnpm test",
      input: { command: "pnpm test" },
      result: id(300_000 + t * 100 + n),
      outcome: "ok",
      text: Array.from({ length: 200 }, (_, i) => `ok ${String(i)} test passes`).join("\n"),
    }),
  );

  return [
    ...edits,
    ...shells,
    step({ kind: "thinking", text: "Thinking about the change. ".repeat(40) }),
    step({ kind: "text", text: "Now I look at @file:///work/src/file0.ts again. ".repeat(10) }),
  ];
}

const ANSWER = `## Done\n\nI changed [$review](/skills/review) and @file:///work/src/a.ts.\n\n\`\`\`ts\n${file(1, 20)}\n\`\`\`\n\n- one\n- two\n`;

function turn(t: number, run: typeof RUN_DONE | typeof RUN_LIVE): ChatsTurn {
  return {
    id: id(t),
    created_at: AT,
    sequence: String(t),
    run,
    text: `Please fix @file:///work/src/file${String(t)}.ts and run [$test](/skills/test)`,
    work: { steps: 10 },
    steps: [],
    ...(run === RUN_DONE ? { answer: { id: id(50_000 + t), created_at: AT, text: ANSWER } } : {}),
  };
}

function snapshot(live: string): ChatsChange {
  return {
    chat: { id: CHAT, title: "Long chat", folder: "/work", held: false },
    head: id(TURNS),
    read_through: "0",
    turns: Array.from({ length: TURNS }, (_, i) =>
      turn(i + 1, i + 1 === TURNS ? RUN_LIVE : RUN_DONE),
    ),
    runs: [
      { id: RUN_DONE, created_at: AT, ended_at: "2026-12-05T00:01:00Z", status: "completed" },
      { id: RUN_LIVE, created_at: AT, status: "running" },
    ],
    inbox: [],
    live: { run: RUN_LIVE, items: [{ id: "a", kind: "text", text: live }] },
  };
}

function build(): State {
  let state = initialState({
    cwd: "/work",
    chat: CHAT,
    created: true,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    host: null,
  });
  const apply = (msg: Msg): void => {
    state = reduce(state, msg).state;
  };

  apply({ kind: "chat-event", chat: CHAT, event: snapshot("Starting") });
  const generation = state.chat.view?.generation ?? 0;

  for (let t = 1; t <= TURNS; t++) {
    apply({ kind: "work-event", chat: CHAT, generation, turn: id(t), event: { steps: steps(t) } });
  }

  apply({
    kind: "replied",
    method: "files.list",
    params: { folder: "/work" },
    reply: null,
    result: {
      cursor: "",
      root: "/work",
      ignored: [],
      files: Array.from(
        { length: 50_000 },
        (_, i) => `src/dir${String(i % 500)}/file${String(i)}.ts`,
      ),
    },
  });

  return state;
}

function report(label: string, ms: number): void {
  say(`${label.padEnd(46)} ${ms.toFixed(3)} ms`);
}

function time(label: string, runs: number, body: (i: number) => void): void {
  for (let i = 0; i < 3; i++) body(i);
  const start = performance.now();

  for (let i = 0; i < runs; i++) body(i + 3);
  report(label, (performance.now() - start) / runs);
}

function diffViews(node: Renderable, found = new Set<Renderable>()): Set<Renderable> {
  if (node instanceof DiffRenderable) found.add(node);

  for (const child of node.getChildren()) diffViews(child, found);

  return found;
}

const base = build();
let live = "Streaming";

say(`${String(TURNS)} turns, ${String(TURNS * 10)} steps, ${String(TURNS * 4)} edits, 50k files\n`);
say("model only");
time("deriveScreen (any message)", 20, () => deriveScreen(base));
time("token: reduce + deriveScreen", 20, () => {
  live += " token";
  deriveScreen(reduce(base, { kind: "chat-event", chat: CHAT, event: snapshot(live) }).state);
});
time("keystroke: reduce + deriveScreen", 20, (i) => {
  deriveScreen(reduce(base, { kind: "draft", text: "hello".repeat(1 + (i % 3)), cursor: 5 }).state);
});

const setup = await createTestRenderer({ width: 120, height: 40 });
const theme = themeFor("auto", "dark");
const syntax = {
  normal: SyntaxStyle.fromStyles({ default: { fg: theme.foreground } }, setup.renderer.nativeScene),
  subtle: SyntaxStyle.fromStyles({ default: { fg: theme.dim } }, setup.renderer.nativeScene),
};
const store = createRoot(() => {
  const mounted = createStore(base, () => undefined);
  const shownTheme = createMemo(() => theme);
  const shownSyntax = createMemo(() => syntax);

  _render(
    () =>
      createComponent(RendererContext.Provider, {
        value: setup.renderer,
        get children() {
          return createComponent(AppProvider, {
            value: {
              screen: mounted.screen,
              dispatch: (msg) => mounted.dispatch(msg),
              theme: shownTheme,
              syntax: shownSyntax,
              attach: { composer: () => () => undefined, scroll: () => () => undefined },
            },
            get children() {
              return createComponent(Screen, {});
            },
          });
        },
      }),
    setup.renderer.root,
  );

  return mounted;
});

async function token(): Promise<void> {
  live += " token";
  store.dispatch({ kind: "chat-event", chat: CHAT, event: snapshot(live) });
  await setup.renderOnce();
}

await setup.renderOnce();

if (SOAK > 0) {
  for (let i = 0; i < SOAK; i++) await token();
  await setup.dispose();
  process.exit(0);
}

say("\nmodel + Solid + one frame");
const before = diffViews(setup.renderer.root);

await token();
say(
  `diff views mounted again by one token: ${String([...diffViews(setup.renderer.root)].filter((view) => !before.has(view)).length)}`,
);

async function frames(label: string, act: (i: number) => void): Promise<void> {
  const taken: number[] = [];

  for (let i = 0; i < 23; i++) {
    const start = performance.now();

    act(i);
    await setup.renderOnce();

    if (i >= 3) taken.push(performance.now() - start);
  }

  report(label, taken.reduce((sum, ms) => sum + ms, 0) / taken.length);
}

await frames("token", () => {
  live += " token";
  store.dispatch({ kind: "chat-event", chat: CHAT, event: snapshot(live) });
});
await frames("keystroke", (i) =>
  store.dispatch({ kind: "draft", text: "hello".repeat(1 + (i % 3)), cursor: 5 }),
);

await setup.dispose();
process.exit(0);
