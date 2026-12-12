import { CANVAS_VARIABLES, sanitizeCanvasVariables } from "@nyte-ai/canvas/protocol";
import { describe, expect, test } from "vitest";
import { canvasTheme } from "./canvas-theme.ts";

describe("canvas theme", () => {
  test("names only variables the shell accepts, with the values the window holds, untinted", () => {
    const held = new Map([
      ["--nyte-custom-hue", "250"],
      ["--nyte-font-family-sans", ' InterVariable, "Inter Variable", system-ui '],
      ["--nyte-reduce-transparency", "1"],
      ["--nyte-window-zoom", "1.1"],
    ]);
    const { theme, styles } = canvasTheme({
      dark: true,
      variable: (name) => held.get(name) ?? "",
    });

    expect(theme).toBe("dark");
    expect(styles.variables).toEqual({
      "--nyte-font-family-sans": 'InterVariable, "Inter Variable", system-ui',
      "--nyte-reduce-transparency": "1",
    });
    expect(
      Object.keys(styles.variables).every((name) =>
        CANVAS_VARIABLES.some((known) => known === name),
      ),
    ).toBe(true);
    expect(sanitizeCanvasVariables(styles.variables)).toEqual(styles.variables);
  });

  test("a light window draws a light canvas", () => {
    expect(canvasTheme({ dark: false, variable: () => "" })).toEqual({
      theme: "light",
      styles: { variables: {} },
    });
  });
});
