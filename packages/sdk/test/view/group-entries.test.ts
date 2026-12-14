import { expect, test } from "vitest";
import type { ChatsStep } from "../../src/server/client.ts";
import { stepEntries } from "../../src/view/group-entries.ts";
import { stepGroupFacts } from "../../src/view/group-headline.ts";
import { showsTool } from "../../src/view/tool-words.ts";
import { stepRowView } from "../../src/view/view-kinds.ts";
import { stepMessages } from "../../src/view/work-to-messages.ts";

function steps(names: readonly string[]) {
  return stepMessages({
    steps: names.map((name, index): ChatsStep => ({
      key: `call:c${String(index)}`,
      entry: "entry_1",
      created_at: "2026-12-11T16:58:01.000Z",
      kind: "tool",
      name,
      tool: name.startsWith("browser_")
        ? { kind: "browse", extension: "browser" }
        : { kind: "list", title: "List" },
      result: "entry_2",
      outcome: "ok",
    })),
    live: [],
    answer: undefined,
    run: "completed",
  }).filter(showsTool);
}

test("browser calls in a row are one entry, and a call between them starts another", () => {
  const entries = stepEntries(
    steps(["browser_open", "browser_click", "browser_type", "list", "browser_capture"]),
    true,
  );

  expect(
    entries.map((entry) =>
      entry.kind === "browser" ? entry.steps.map((step) => step.tool) : entry.kind,
    ),
  ).toEqual([["browser_open", "browser_click", "browser_type"], "tool", ["browser_capture"]]);
  expect(entries.map((entry) => entry.key)).toEqual(["call:c0", "call:c3", "call:c4"]);
});

test("a settled run of only browser calls shows as its one card, with no group around it", () => {
  const view = stepRowView({
    messages: steps(["browser_open", "browser_click", "browser_capture"]),
    running: false,
  });

  expect(view.kind === "entry" && view.entry.kind).toBe("browser");
});

test("a list with no path counts as exploring a directory, not as a tool", () => {
  expect(stepGroupFacts(steps(["list", "list"]), false).line).toEqual({
    verb: "Explored",
    detail: "1 directory",
  });
});
