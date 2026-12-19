import { PasteEvent, SyntaxStyle, TextareaRenderable } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { expect, test } from "bun:test";
import { createMemo, createRoot } from "solid-js";
import { AppProvider } from "../../src/app/context.tsx";
import { createStore } from "../../src/app/store.ts";
import { createHandle } from "../../src/effects/ports.ts";
import { themeFor } from "../../src/lib/theme.ts";
import type { ComposerOp } from "../../src/model/effect.ts";
import { initialState } from "../../src/model/state.ts";
import { Composer } from "../../src/ui/composer/composer.tsx";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";

const LOG = Array.from({ length: 12 }, (_, at) => `step ${String(at + 1)} ok`).join("\n");

const LABEL = "[Pasted #1 · 12 lines]";

async function mountComposer() {
  const setup = await createTestRenderer({ width: 80, height: 16 });
  const theme = themeFor("auto", "dark", true);
  const style = SyntaxStyle.fromStyles(
    { default: { fg: theme.foreground } },
    setup.renderer.nativeScene,
  );
  const composer = createHandle<(op: ComposerOp) => void>();
  const { store, dispose, unmount } = createRoot((end) => {
    const mounted = createStore(
      initialState({
        cwd: "/work",
        chat: CHAT,
        created: true,
        resumeLatest: false,
        model: null,
        thinking: null,
        browser: "host",
        host: null,
      }),
      (effect) => {
        if (effect.kind === "composer") composer.current()?.(effect.op);
      },
    );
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
                attach: { composer: (run) => composer.attach(run), scroll: () => () => undefined },
              },
              get children() {
                return createComponent(Composer, {});
              },
            });
          },
        }),
      setup.renderer.root,
    );

    return { store: mounted, dispose: end, unmount: stop };
  });
  await setup.renderOnce();
  const area = setup.renderer.root.findDescendantById("input");

  if (!(area instanceof TextareaRenderable)) throw new Error("The composer has no textarea.");

  return {
    setup,
    store,
    area,
    async settle() {
      await Promise.resolve();
      await setup.renderOnce();
    },
    async close() {
      unmount();
      dispose();
      await setup.dispose();
    },
  };
}

test("a long paste shows as a label, whole to the cursor, and pasting it again shows the text", async () => {
  const mounted = await mountComposer();

  try {
    await mounted.setup.mockInput.pasteBracketedText(`${LOG}\n`);
    await mounted.settle();

    expect(mounted.area.plainText).toBe(`${LABEL} `);
    expect(mounted.store.state().draft).toBe(`${LABEL} `);
    expect(mounted.area.extmarks.getVirtual()).toHaveLength(1);
    expect(mounted.setup.captureCharFrame()).toContain(LABEL);

    await mounted.setup.mockInput.pasteBracketedText(LOG);
    await mounted.settle();

    expect(mounted.area.plainText).toBe(`${LOG} `);
    expect(mounted.store.state().draft).toBe(`${LOG} `);
    expect(mounted.area.extmarks.getVirtual()).toHaveLength(0);

    mounted.area.undo();
    await mounted.settle();

    expect(mounted.area.plainText).toBe(`${LABEL} `);
    expect(mounted.area.extmarks.getVirtual()).toHaveLength(1);

    mounted.setup.mockInput.pressBackspace();
    mounted.setup.mockInput.pressBackspace();
    await mounted.settle();

    expect(mounted.area.plainText).toBe("");
  } finally {
    await mounted.close();
  }
});

test("a short paste goes in as text after what was typed", async () => {
  const mounted = await mountComposer();

  try {
    await mounted.setup.mockInput.typeText("fix ");
    await mounted.setup.mockInput.pasteBracketedText("this\r\nnow");
    await mounted.settle();

    expect(mounted.area.plainText).toBe("fix this\nnow");
    expect(mounted.store.state().draft).toBe("fix this\nnow");
    expect(mounted.area.extmarks.getVirtual()).toHaveLength(0);
  } finally {
    await mounted.close();
  }
});

test("a paste deleted before the composer reports leaves the draft empty", async () => {
  const mounted = await mountComposer();

  try {
    mounted.area.onPaste?.(new PasteEvent(new TextEncoder().encode(LOG)));
    mounted.area.deleteCharBackward();
    mounted.area.deleteCharBackward();
    await mounted.settle();

    expect(mounted.area.plainText).toBe("");
    expect(mounted.store.state().draft).toBe("");
  } finally {
    await mounted.close();
  }
});

test("a paste after a zero-width character lands where typing would", async () => {
  const mounted = await mountComposer();

  try {
    await mounted.setup.mockInput.typeText("a\u200Bb");
    mounted.setup.mockInput.pressArrow("left");
    await mounted.setup.mockInput.pasteBracketedText("X");
    await mounted.settle();

    expect(mounted.area.plainText).toBe("a\u200BXb");
  } finally {
    await mounted.close();
  }
});

test("a long paste over a selection takes its place, and one undo brings it back", async () => {
  const mounted = await mountComposer();

  try {
    await mounted.setup.mockInput.typeText("see this here");
    mounted.area.setSelection(4, 8);
    await mounted.setup.mockInput.pasteBracketedText(LOG);
    await mounted.settle();

    expect(mounted.area.plainText).toBe(`see ${LABEL} here`);
    expect(mounted.store.state().draft).toBe(`see ${LABEL} here`);

    mounted.area.undo();
    await mounted.settle();

    expect(mounted.area.plainText).toBe("see this here");
  } finally {
    await mounted.close();
  }
});
