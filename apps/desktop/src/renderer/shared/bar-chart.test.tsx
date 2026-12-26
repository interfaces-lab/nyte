// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { BarChart } from "@nyte-ai/ui/chart";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a chart asked for one tick labels its first bar", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(108);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <BarChart
        label="Runs"
        series={[{ key: "runs", label: "Runs" }]}
        buckets={["Mon", "Tue", "Wed"].map((day) => ({ key: day, label: day, values: [1] }))}
        format={String}
        ticks={1}
      />,
    ),
  );
  expect([...host.querySelectorAll("text")].map((label) => label.textContent)).toEqual(["Mon"]);
  act(() => root.unmount());
  host.remove();
});
