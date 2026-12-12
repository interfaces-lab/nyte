import { Value } from "typebox/value";
import { describe, expect, test } from "vitest";
import { VscodeThemeSchema, parseThemeFile } from "./vscode-theme.ts";

const VSCODE_THEME = `{
  "name": "Night Owl",
  "type": "dark",
  "colors": {
    "editor.background": "#011627",
    "editor.foreground": "#d6deeb",
    "editor.selectionBackground": "#1d3b53",
    "statusBar.background": "#011627",
  },
  "tokenColors": [
    { "name": "Comment", "scope": ["comment"], "settings": { "foreground": "#637777", "fontStyle": "italic" } },
    { "scope": "variable.other.property", "settings": { "foreground": "#baebe2" } },
    { "scope": "keyword", "settings": { "foreground": "not a color" } },
    { "scope": 42, "settings": { "foreground": "#c792ea", "unknown": true } },
    "not a rule",
  ],
}`;

function color(red: number, green: number, blue: number): string {
  return `<dict>
    <key>Blue Component</key><real>${String(blue)}</real>
    <key>Color Space</key><string>sRGB</string>
    <key>Green Component</key><real>${String(green)}</real>
    <key>Red Component</key><real>${String(red)}</real>
  </dict>`;
}

const ITERM_PRESET = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Ansi 1 Color</key>${color(1, 0, 0)}
  <key>Ansi 2 Color</key>${color(0, 1, 0)}
  <key>Ansi 4 Color</key>${color(0, 0, 1)}
  <key>Ansi 8 Color</key>${color(0.5, 0.5, 0.5)}
  <key>Background Color</key>${color(0.1, 0.1, 0.1)}
  <key>Foreground Color</key>${color(0.9, 0.9, 0.9)}
  <key>Selection Color</key>${color(0.2, 0.3, 0.4)}
</dict>
</plist>`;

describe("parseThemeFile", () => {
  test("keeps a VS Code theme's editor colors and valid token rules", () => {
    const theme = parseThemeFile(VSCODE_THEME, "night-owl.json");

    expect(theme.name).toBe("Night Owl");
    expect(theme.scheme).toBe("dark");
    expect(theme.colors).toStrictEqual({
      "editor.background": "#011627",
      "editor.foreground": "#d6deeb",
      "editor.selectionBackground": "#1d3b53",
    });
    expect(theme.tokenColors).toStrictEqual([
      {
        name: "Comment",
        scope: ["comment"],
        settings: { foreground: "#637777", fontStyle: "italic" },
      },
      { scope: "variable.other.property", settings: { foreground: "#baebe2" } },
    ]);
    expect(Value.Check(VscodeThemeSchema, theme)).toBe(true);
  });

  test("reads an iTerm2 preset's colors into the window and its code", () => {
    const theme = parseThemeFile(ITERM_PRESET, "Snazzy.itermcolors");

    expect(theme.name).toBe("Snazzy");
    expect(theme.scheme).toBe("dark");
    expect(theme.colors).toStrictEqual({
      "editor.background": "#1a1a1a",
      "editor.foreground": "#e6e6e6",
      "textLink.foreground": "#0000ff",
      "editor.selectionBackground": "#334d66",
    });
    expect(theme.tokenColors?.[0]).toStrictEqual({ settings: { foreground: "#e6e6e6" } });

    const scopes = (foreground: string) =>
      theme.tokenColors?.filter((rule) => rule.settings.foreground === foreground);

    expect(scopes("#ff0000")?.[0]?.scope).toContain("variable.other.property");
    expect(scopes("#00ff00")?.[0]?.scope).toContain("string");
    expect(scopes("#0000ff")?.[0]?.scope).toContain("entity.name.function");
    expect(scopes("#808080")?.[0]?.settings.fontStyle).toBe("italic");
    expect(Value.Check(VscodeThemeSchema, theme)).toBe(true);
  });
});
