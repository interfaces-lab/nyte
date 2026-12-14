import { hasLine } from "./qa.ts";
import type { Interaction, Qa } from "./qa.ts";
import { FAKE_TRANSCRIPT } from "./stack.ts";

function shows(qa: Qa, line: string): boolean {
  return hasLine(qa.tui.frame(), line);
}

async function scrollTo(qa: Qa, line: string): Promise<void> {
  for (let page = 0; page < 10 && !shows(qa, line); page += 1) await qa.press("pageup");

  await qa.seesLine(line);
}

async function clear(qa: Qa, length: number): Promise<void> {
  for (let left = length; left > 0; left -= 1) await qa.press("backspace");
}

export const INTERACTIONS: readonly Interaction[] = [
  {
    name: "A chat with thinking, a shell call, an edit and a failed run is drawn whole",
    seed: FAKE_TRANSCRIPT,
    async play(qa) {
      await qa.seesLine("✗ The scripted model gave up on purpose.");
      await qa.seesLine("I wrote NOTES.md with two points, and pnpm build still passes.");
      await qa.seesLine("✓ edited NOTES.md  +4 -0");
      await scrollTo(qa, "◆ Thought");
      await qa.seesLine("✓ ran ls -a  4 lines");
      await qa.seesLine("The folder holds a README and nothing else yet.");
      await qa.expect("the terminal is titled after the chat", () =>
        qa.tui.terminal.titles.includes(
          "Nyte - A chat with thinking, a shell call, an edit and a failed run is drawn whole",
        ),
      );
    },
  },
  {
    name: "Enter sends a message and the answer streams in",
    async play(qa) {
      await qa.sees("Ask anything");
      await qa.type("say hello from qa");
      await qa.press("enter");
      await qa.seesLine("hello from qa");
    },
  },
  {
    name: "Esc stops the run that is going",
    async play(qa) {
      await qa.type("sleep 30");
      await qa.press("enter");
      await qa.sees("Working ·");
      await qa.sees("esc stop");
      await qa.press("escape");
      await qa.expect(
        "the run is stopped",
        async () =>
          (await qa.stack.server.call("chats.read", { chat: qa.chat })).runs?.at(-1)?.status ===
          "stopped",
      );
    },
  },
  {
    name: "Ctrl+K lists the commands, each with its key beside it",
    async play(qa) {
      await qa.sees("Ask anything");
      await qa.press("ctrl+k");
      await qa.sees("Commands");
      await qa.sees("Switch chat");
      await qa.sees("ctrl+r");
    },
  },
  {
    name: "Ctrl+O shows a tool's whole output",
    seed: [{ lines: ["run seq 1 30"] }],
    async play(qa) {
      await qa.seesLine("… 27 earlier lines · ctrl+o expand");
      await qa.press("ctrl+o");
      await qa.seesLine("15");
      await qa.lacks("27 earlier lines");
    },
  },
  {
    name: "Esc twice opens the branches, and picking your message rewrites it as a new version",
    seed: [{ lines: ["say alpha"] }, { lines: ["say beta"] }],
    async play(qa) {
      await qa.seesLine("beta");
      await qa.press("escape");
      await qa.sees("Esc again to go back to an earlier message");
      await qa.press("escape");
      await qa.sees("• user: say alpha");
      await qa.type("user: say alpha");
      await qa.press("enter");
      await qa.sees("✎ say alpha");
      await qa.expect("the transcript rolled back to before the message", () => !shows(qa, "beta"));
      await clear(qa, "say alpha".length);
      await qa.type("say gamma");
      await qa.press("enter");
      await qa.seesLine("gamma");
      await qa.lacks("beta");
      await qa.seesLine("› say gamma");
    },
  },
];
