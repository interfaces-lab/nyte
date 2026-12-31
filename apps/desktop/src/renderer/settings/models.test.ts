import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Look {
  readonly name: string;
  readonly paint: string;
}

test("every button and dropdown on the Models page has the same paint", async () => {
  const controls = await testRenderer<readonly Look[]>(
    new URL("./models.browser-test.tsx", import.meta.url),
  );

  expect(controls.map(({ name }) => name)).toEqual([
    "Add Provider…",
    "Anthropic: Connected",
    "Models for Anthropic",
    "Models for Claude Code",
    "Models for Codex",
    "Sign In to Antigravity",
    "Web search provider",
    "Change Key…",
    "Manage…",
  ]);
  const [first] = controls;

  expect(controls.filter(({ paint }) => paint !== first?.paint)).toEqual([]);
});
