import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("one click in the tree leaves the keyboard there and Return goes into the text, the command menu gives the focus back, search keeps its results and shows and selects each match, and long paths and outlines keep what matters in view", async () => {
  const output = await testRenderer(new URL("./files.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    clicked: {
      focus: "main.ts",
      text: "const greet = 1;",
      field: "main.ts",
    },
    entered: "textbox",
    menu: { closed: "textbox", typed: "zconst greet = 1;" },
    menuFromTree: "main.ts",
    search: { inView: [true, true], place: "Ln 3, Col 56", kept: ["greet", 2] },
    followed: "src/lib/util.ts",
    palette: { name: true, end: true, sideways: false },
    breadcrumbs: { name: true, overflows: false },
    outline: { before: false, after: true },
  });
});
