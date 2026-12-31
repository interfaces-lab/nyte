import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { SidebarHead } from "./titlebar.tsx";

function render(width: number, actions: number): string {
  const expanded = Array.from({ length: actions }, (_, index) => <b key={index}>icon {index}</b>);

  return renderToStaticMarkup(
    <SidebarHead open width={width} end={{ expanded, compact: <i>three dots</i> }} />,
  );
}

describe("SidebarHead", () => {
  test("folds two icons into three dots until they keep 10px clear of the toggle (201px: 121 toggle + 10 + 60 icons + 10 end)", () => {
    expect(render(200, 2)).toContain("three dots");
    expect(render(200, 2)).not.toContain("icon 0");
    expect(render(201, 2)).toContain("icon 1");
    expect(render(201, 2)).not.toContain("three dots");
  });

  test("fits one icon from 169px, one icon and its gap narrower than two", () => {
    expect(render(168, 1)).toContain("three dots");
    expect(render(169, 1)).toContain("icon 0");
  });
});
