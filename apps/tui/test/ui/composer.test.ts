import { PasteEvent, TextareaRenderable } from "@opentui/core";
import { expect, test } from "bun:test";
import { createHandle } from "../../src/effects/ports.ts";
import type { ComposerOp } from "../../src/model/effect.ts";
import { Composer } from "../../src/ui/composer/composer.tsx";
import { newState } from "../model/state.ts";
import { mountUi } from "./mount.ts";

const LOG = Array.from({ length: 12 }, (_, at) => `step ${String(at + 1)} ok`).join("\n");

const LABEL = "[Pasted #1 · 12 lines]";

async function mountComposer() {
  const composer = createHandle<(op: ComposerOp) => void>();
  const mounted = await mountUi({
    width: 80,
    height: 16,
    state: newState({ created: true }),
    view: Composer,
    onEffect: (effect) => {
      if (effect.kind === "composer") composer.current()?.(effect.op);
    },
    attach: { composer: (run) => composer.attach(run) },
  });
  const { setup } = mounted;
  await setup.renderOnce();
  const area = setup.renderer.root.findDescendantById("input");

  if (!(area instanceof TextareaRenderable)) throw new Error("The composer has no textarea.");

  return {
    ...mounted,
    area,
    async settle() {
      await Promise.resolve();
      await setup.renderOnce();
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

test("a completed path after wide characters leaves the cursor behind it", async () => {
  const mounted = await mountComposer();

  try {
    mounted.store.dispatch({
      kind: "replied",
      method: "files.watch",
      params: { folder: "/work" },
      reply: null,
      result: { cursor: "", root: "/work", files: ["src/main.ts"] },
    });
    await mounted.setup.mockInput.typeText("日本語 @main");
    await mounted.settle();
    mounted.store.dispatch({ kind: "accept" });
    await mounted.settle();
    await mounted.setup.mockInput.typeText("X");
    await mounted.settle();

    expect(mounted.area.plainText).toBe("日本語 @src/main.ts X");
  } finally {
    await mounted.close();
  }
});
