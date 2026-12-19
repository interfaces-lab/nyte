import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "the editor marks the symbol's uses, follows a JSX tag, walks a snippet, shows parameter hints and runs a refactor's command",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./language-features.browser-test.tsx", import.meta.url),
    );

    expect(output.startsWith("{"), output).toBe(true);
    expect(JSON.parse(output)).toEqual({
      refactor: ["textDocument/codeAction", "codeAction/resolve", "workspace/executeCommand"],
      commands: [{ command: "_typescript.applyRefactoring", arguments: [1] }],
      writes: ["count", "count"],
      reads: ["count"],
      highlightsAfterMove: 0,
      linked: "const view = <divx>hi</divx>;",
      placeholders: ["a", "b"],
      snippet: "pick(1, 2);",
      placeholdersAfter: 0,
      activeFirst: "a: string",
      count: true,
      cycled: "pick(a: number): number",
      call: "pick(x,)",
    });
  },
);
