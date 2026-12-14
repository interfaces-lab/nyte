import { expect, test } from "vitest";
import { testRenderer } from "../../../../test/renderer.ts";

test(
  "an agent link in a reply draws as the agent with its state, and opens the agent's chat",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./agent-citation.browser-test.tsx", import.meta.url),
    );

    expect(output.startsWith("{"), output).toBe(true);

    expect(JSON.parse(output)).toEqual({
      chips: ["Step groups agent", "Composer queue Working", "Subagent agent"],
      opened: [
        ["chat_queue", "chat_parent", "Composer queue"],
        ["chat_gone", "chat_parent", null],
      ],
      hash: "",
    });
  },
);
