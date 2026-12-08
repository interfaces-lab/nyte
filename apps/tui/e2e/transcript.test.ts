import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mountTui } from "./app.ts";
import { FAKE_QUESTION, FAKE_TRANSCRIPT, seed, startStack } from "./stack.ts";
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
    const tui = await mountTui(stack, { chat, height: 80 });

    try {
      await tui.showsLine("The folder holds a README and nothing else yet.");
      await tui.showsLine("I wrote NOTES.md with two points, and pnpm build still passes.");
      const frame = await tui.showsLine("✗ The scripted model gave up on purpose.");
      const rows = frame.split("\n").map((row) => row.replace(/[█▐▌]\s*$/u, "").trim());

      expect(rows).toContain("◆ Thought");
      expect(rows).toContain("✓ ran ls -a  4 lines");
      expect(rows).toContain("✓ edited NOTES.md  +4 -0");
      expect(rows.some((row) => row.startsWith("✓ changed"))).toBe(false);
      expect(rows.filter((row) => row.startsWith("Worked for "))).toHaveLength(2);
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

      await tui.shows("❯ Ask anything");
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

function tidied(frame: string): string[] {
  return frame.split("\n").map((row) => row.trim().replaceAll(/\s{2,}/gu, "  "));
}

test(
  "a message sent with tab while the run waits for an answer waits under the transcript",
  async () => {
    const chat = await seed(stack, "Ask first", [FAKE_QUESTION]);
    const tui = await mountTui(stack, { chat });

    try {
      await tui.shows("Ship it today?");
      await tui.type("and then deploy");
      tui.setup.mockInput.pressTab();

      const frame = await tui.shows("queued · ctrl+q pending");

      expect(tidied(frame)).toContain("↓ and then deploy  queued · ctrl+q pending");
    } finally {
      await tui.close();
    }
  },
  START_MS,
);

test(
  "@ offers the folder's files by name, with the path beside, and tab puts the path in",
  async () => {
    mkdirSync(join(stack.folder, "docs"), { recursive: true });
    writeFileSync(join(stack.folder, "docs", "guide.md"), "# Guide\n");
    const tui = await mountTui(stack);

    try {
      await tui.type("look at @gui");
      const frame = await tui.shows("docs/guide.md");

      expect(tidied(frame)).toContain("❯ guide.md  docs/guide.md");
      tui.setup.mockInput.pressTab();
      await tui.shows("look at @docs/guide.md");
    } finally {
      await tui.close();
    }
  },
  START_MS,
);

test(
  "/ offers the folder's skills, and the sent turn reads as typed",
  async () => {
    const skill = join(stack.folder, ".nyte", "skills", "review");

    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      "---\nname: review\ndescription: Review a branch\n---\nRead the diff.\n",
    );
    const tui = await mountTui(stack);

    try {
      await tui.type("/rev");
      const frame = await tui.shows("Review a branch");

      expect(tidied(frame)).toContain("❯ /review  Review a branch");
      tui.setup.mockInput.pressTab();
      await tui.shows("/review ");
      await tui.type("the parser");
      tui.setup.mockInput.pressEnter();

      await tui.shows("❯ Ask anything");
      const sent = await tui.shows("You said: /review the parser");
      const chat = tui.app.store.state().chat.id;
      let stored = "";

      for await (const change of stack.server.watch("chats.watch", {})) {
        if (change.chats.some((row) => row.id === chat)) break;
      }

      for await (const event of stack.server.watch("turns.watch", { chat })) {
        stored = event.turns?.at(-1)?.text ?? "";

        if (stored !== "") break;
      }

      expect(sent).not.toContain("$review");
      expect(tidied(sent)).toContain("/review  the parser");
      expect(stored).toBe(`[$review](${join(skill, "SKILL.md")}) the parser`);
    } finally {
      await tui.close();
    }
  },
  START_MS,
);

test(
  "ctrl+k lists the commands in a panel, each with its key beside it",
  async () => {
    const tui = await mountTui(stack);

    try {
      await tui.shows("Ask anything");
      tui.setup.mockInput.pressKey("k", { ctrl: true });
      const frame = await tui.shows("Commands");

      expect(tidied(frame)).toContain("❯ New chat  in this folder");
      expect(tidied(frame)).toContain("Switch chat  ctrl+r");
    } finally {
      await tui.close();
    }
  },
  START_MS,
);

test(
  "a question the run asks shows under the transcript, and Enter answers it",
  async () => {
    const chat = await seed(stack, "Ship it", [FAKE_QUESTION]);
    const tui = await mountTui(stack, { chat });

    try {
      await tui.showsLine("Ship it today?");
      tui.setup.mockInput.pressArrow("down");
      tui.setup.mockInput.pressEnter();

      await tui.showsLine("You answered: No");
    } finally {
      await tui.close();
    }
  },
  START_MS,
);
