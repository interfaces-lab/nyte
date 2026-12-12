import { expect, test } from "vitest";
import { toolLineText, toolLineWords } from "../../src/view/tool-line-words.ts";

test("a call reads its verb, then what it acted on relative to the folder", () => {
  expect(toolLineWords({ kind: "read", path: "/repo/src/app.ts" }, "past", "/repo")).toEqual({
    verb: "Read",
    subject: "src/app.ts",
    code: true,
    noun: undefined,
  });
  expect(
    toolLineText(
      toolLineWords({ kind: "shell", command: "cd /repo && npm test" }, "running", "/repo"),
    ),
  ).toBe("Running npm test");
});

test("a call that didn't finish has no verb and ends on its tool's noun", () => {
  expect(toolLineText(toolLineWords({ kind: "edit", path: "a.ts" }, "none", undefined))).toBe(
    "a.ts edit",
  );
  expect(
    toolLineText(
      toolLineWords(
        { kind: "delegate", role: "task", title: "Review", child: null },
        "none",
        undefined,
      ),
    ),
  ).toBe("Review agent");
});

test("a custom tool reads its own words, an MCP tool its name and server", () => {
  expect(toolLineWords({ kind: "custom", label: "websearch" }, "past", undefined)).toMatchObject({
    verb: "Searched web",
    subject: undefined,
  });
  expect(
    toolLineText(
      toolLineWords({ kind: "custom", label: "linear: list_issues" }, "past", undefined),
    ),
  ).toBe("Ran list_issues · linear");
  expect(
    toolLineWords({ kind: "custom", label: "Previewing canvas" }, "none", undefined).verb,
  ).toBe("Previewing canvas");
});
