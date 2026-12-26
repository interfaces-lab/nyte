import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the editor marks the symbol's uses, follows a JSX tag, walks a snippet, shows parameter hints, leaves out a refactor that asks a question, runs a refactor's command and keeps a hover card open while the pointer is on it", async () => {
  const output = await testRenderer(
    new URL("./language-features.browser-test.tsx", import.meta.url),
  );

  expect(output).toEqual({
    staysUnderPointer: true,
    offered: ["Extract to function"],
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
});
