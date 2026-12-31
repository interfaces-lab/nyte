import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const AGENTS = ["Claude Code", "Codex", "OpenCode", "Gemini CLI", "GitHub Copilot"];

test("at any width, picking an agent shows it whole and covers neither this machine nor the plus menu, which stays alone without agents", async () => {
  const output = await testRenderer(new URL("./harness-bar.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    reached: { 600: AGENTS, 448: AGENTS, 280: AGENTS },
    apart: [600, 448, 280, 200],
  });
});
