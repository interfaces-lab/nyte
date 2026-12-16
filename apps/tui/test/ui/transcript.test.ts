import type { ChatsChange, ChatsStep } from "@nyte-ai/sdk/server";
import { SyntaxStyle } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { expect, test } from "bun:test";
import { createMemo, createRoot } from "solid-js";
import { AppProvider } from "../../src/app/context.tsx";
import { createStore } from "../../src/app/store.ts";
import { themeFor } from "../../src/lib/theme.ts";
import { initialState } from "../../src/model/state.ts";
import { Transcript } from "../../src/ui/transcript/transcript.tsx";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const RUN = "run_00000000-0000-7000-8000-000000000001";
const TURN = "entry_00000000-0000-7000-8000-000000000001";
const AT = "2026-12-05T00:00:00Z";

async function mountTranscript(options: { readonly expanded?: boolean } = {}) {
  const setup = await createTestRenderer({ width: 92, height: 24 });
  const theme = themeFor("auto", "dark");
  const style = SyntaxStyle.fromStyles(
    { default: { fg: theme.foreground } },
    setup.renderer.nativeScene,
  );
  const { store, dispose, unmount } = createRoot((end) => {
    const initial = {
      ...initialState({
        cwd: "/work",
        chat: CHAT,
        created: true,
        resumeLatest: false,
        model: null,
        thinking: null,
        browser: "host",
        host: null,
      }),
      ...(options.expanded === undefined ? {} : { expanded: options.expanded }),
    };
    const mounted = createStore(initial, () => undefined);
    const shownTheme = createMemo(() => theme);
    const shownSyntax = createMemo(() => ({ normal: style, subtle: style }));

    const stop = _render(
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
                return createComponent(Transcript, {});
              },
            });
          },
        }),
      setup.renderer.root,
    );

    return { store: mounted, dispose: end, unmount: stop };
  });

  return {
    setup,
    store,
    async close() {
      unmount();
      dispose();
      await setup.dispose();
    },
  };
}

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

    mounted.store.dispatch({ kind: "chat-event", chat: CHAT, event: chatEvent });
    const generation = mounted.store.state().chat.view?.generation ?? 1;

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
        kind: "work-event",
        chat: CHAT,
        generation,
        turn: TURN,
        event: { steps },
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
