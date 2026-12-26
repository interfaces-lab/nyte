import { expect, test, vi } from "vitest";
import { showLine } from "./show-line.ts";
import { createLayout, openTab } from "./split-layout.ts";

test("a file with no tab is opened at the line without the focus", () => {
  const open = vi.fn<Parameters<typeof showLine>[0]["open"]>();
  const layout = openTab(
    createLayout(() => "pane"),
    { kind: "file", path: "src/main.ts" },
  );

  showLine({ layout, setLayout: vi.fn(), opened: { current: new Map() }, open }, "cov_test.go", 10);
  expect(open.mock.calls).toEqual([["cov_test.go", { line: 10, preview: true, focus: false }]]);
});
