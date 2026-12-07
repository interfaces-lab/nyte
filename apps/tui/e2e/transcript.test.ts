import { afterAll, beforeAll, expect, test } from "bun:test";
import { mountTui } from "./app.ts";
import { FAKE_TRANSCRIPT, seed, startStack } from "./stack.ts";
import type { Stack } from "./stack.ts";

const START_MS = 180_000;

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, START_MS);

afterAll(async () => {
  await stack.stop();
});

test(
  "a chat with thinking, a shell call, an edit and a failed run is drawn whole",
  async () => {
    const chat = await seed(stack, "Look around", FAKE_TRANSCRIPT);
    const tui = await mountTui(stack, { chat });

    try {
      await tui.showsLine("The folder holds a README and nothing else yet.");
      await tui.showsLine("I wrote NOTES.md with two points, and pnpm build still passes.");
      const frame = await tui.showsLine("The scripted model gave up on purpose.");

      expect(frame).toContain("│ Changed 1 file  +4 −0");
      expect(frame).toContain("│ NOTES.md  +4 −0");
      expect(frame).toContain("▸ Worked · 3 steps · 1 tool");
      expect(tui.terminal.titles.at(-1)).toBe("Nyte - Look around");
    } finally {
      await tui.close();
    }
  },
  START_MS,
);

test(
  "a message typed into a new chat is sent, and the answer streams in",
  async () => {
    const tui = await mountTui(stack);

    try {
      await tui.type("say hello from the end-to-end test");
      tui.setup.mockInput.pressEnter();

      await tui.shows("› Ask anything");
      const frame = await tui.showsLine("hello from the end-to-end test");

      expect(frame.split("\n").map((row) => row.trim())).toContain(
        "say hello from the end-to-end test",
      );
    } finally {
      await tui.close();
    }
  },
  START_MS,
);
