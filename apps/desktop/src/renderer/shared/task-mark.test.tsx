import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TaskMark } from "./task-mark.tsx";
import type { TaskMarkProps } from "./task-mark.tsx";

function classes(mark: TaskMarkProps): string[] {
  const html = renderToStaticMarkup(<TaskMark {...mark} />);

  return /class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];
}

test("the waiting mark is drawn in the warning tone, a failed one in danger, and neither in the other's", () => {
  const warning = props(intent.warning).className?.split(" ") ?? [];
  const danger = props(intent.danger).className?.split(" ") ?? [];

  expect(classes({ state: "waiting" })).toEqual(expect.arrayContaining(warning));
  expect(classes({ state: "waiting" })).not.toEqual(expect.arrayContaining(danger));
  expect(classes({ state: "failed" })).toEqual(expect.arrayContaining(danger));
  expect(classes({ state: "failed" })).not.toEqual(expect.arrayContaining(warning));
});
