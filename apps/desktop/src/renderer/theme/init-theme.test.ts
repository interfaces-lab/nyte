// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Palette } from "./appearance-store.ts";
import { THEME_VARIABLES } from "./generate-theme.ts";

const APPEARANCE = "nyte:appearance:v1";

const root = document.documentElement;

const variable = (name: string): string => root.style.getPropertyValue(name);

const written = (): string[] => THEME_VARIABLES.filter((name) => variable(name) !== "");

async function boot(stored: Record<string, unknown>, systemAccent: string | null = null) {
  localStorage.setItem(APPEARANCE, JSON.stringify(stored));
  const { getShellBridge } = await import("../lib/shell-bridge.ts");
  const shell = getShellBridge();
  const setTheme = vi.spyOn(shell, "setTheme");
  let accentChanged: (color: string | null) => void = () => undefined;
  vi.spyOn(shell, "getAccentColor").mockResolvedValue(systemAccent);
  vi.spyOn(shell, "onAccentColorChange").mockImplementation((listener) => {
    accentChanged = listener;

    return () => undefined;
  });
  const { initTheme } = await import("./init-theme.ts");
  initTheme();
  await new Promise((resolve) => setTimeout(resolve, 0));

  return {
    setTheme,
    accentChanged: (color: string | null) => accentChanged(color),
    ...(await import("./appearance-store.ts")),
  };
}

const moss: Palette = {
  light: { preset: "moss", base: "#f7faf6", accent: "#2f8a4c", contrast: 30 },
  dark: { preset: "moss", base: "#151c16", accent: "#4fb36c", contrast: 30 },
};

beforeAll(async () => {
  await import("./init-theme.ts");
}, 60_000);

beforeEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
  localStorage.clear();
  root.className = "";
  root.removeAttribute("style");
});

test("the stored appearance lands on the window when it boots", async () => {
  const { setTheme } = await boot({
    theme: "dark",
    palette: moss,
    uiFontSize: 15,
    codeFontSize: 14,
    uiFont: "local:Avenir Next",
    chatWidth: 1000,
    codeBlockWordWrap: true,
  });

  expect(root.dataset["displayMode"]).toBe("dark");
  expect(setTheme).toHaveBeenCalledWith("dark");
  expect(variable("--nyte-theme-145")).toBe("#151c16");
  expect(variable("--nyte-accent-focus")).not.toBe("");
  expect(variable("--nyte-font-size-base")).toBe("15px");
  expect(variable("--nyte-font-size-code")).toBe("14px");
  expect(variable("--nyte-font-family-sans")).toBe('"Avenir Next", system-ui, sans-serif');
  expect(variable("--nyte-conversation-measure")).toBe("1000px");
  expect(root.dataset["nyteCodeBlockWordWrap"]).toBe("true");
});

test("Nyte at contrast 30 writes no theme variables, so the built-in tokens draw it", async () => {
  const { preferences } = await boot({ theme: "dark" });

  expect(preferences.palette.get().dark).toEqual({
    preset: "nyte",
    base: "#1b1b1b",
    accent: "#3884d2",
    contrast: 30,
  });
  expect(written()).toEqual([]);

  preferences.theme.set("light");

  expect(written()).toEqual([]);
});

test("a window with nothing stored is untinted, 13px, 840px wide and uses arrow cursors", async () => {
  const { preferences } = await boot({});
  const arrow = [...root.classList];

  expect(written()).toEqual([]);
  expect(variable("--nyte-font-size-base")).toBe("13px");
  expect(variable("--nyte-conversation-measure")).toBe("840px");

  preferences.pointerCursors.set(true);

  expect(arrow.length).toBeGreaterThan(root.classList.length);
});

test("one unreadable value falls back alone and the rest still apply", async () => {
  await boot({
    theme: "light",
    palette: { ...moss, light: { ...moss.light, contrast: 400 } },
    uiFontSize: "huge",
    chatWidth: 1200,
  });

  expect(written()).toEqual([]);
  expect(variable("--nyte-font-size-base")).toBe("13px");
  expect(variable("--nyte-conversation-measure")).toBe("1200px");
});

test("the old Hue and Intensity become a tinted base in both modes", async () => {
  const { preferences } = await boot({ theme: "light", tintHue: 120, tintIntensity: 40 });
  const palette = preferences.palette.get();

  expect(palette.light.preset).toBe("custom");
  expect(palette.dark.preset).toBe("custom");
  expect(palette.light.base).not.toBe("#ffffff");
  expect(palette.dark.base).not.toBe("#1b1b1b");
  expect(palette.light.accent).toBe("#3884d2");
  expect(variable("--nyte-theme-0")).toBe(palette.light.base);

  preferences.palette.set({ ...palette, light: { ...palette.light, contrast: 40 } });

  expect(JSON.parse(localStorage.getItem(APPEARANCE) ?? "{}")).toEqual({
    theme: "light",
    palette: { ...palette, light: { ...palette.light, contrast: 40 } },
  });
});

test("a tint left at zero intensity is plain Nyte", async () => {
  const { preferences } = await boot({ tintHue: 30, tintIntensity: 0 });

  expect(preferences.palette.get().light.preset).toBe("nyte");
  expect(written()).toEqual([]);
});

test("each mode draws from its own inputs, and switching modes regenerates", async () => {
  const { preferences } = await boot({ theme: "light", palette: moss });

  expect(variable("--nyte-theme-0")).toBe("#f7faf6");
  expect(variable("--nyte-accent-80")).toBe("#2f8a4c");

  preferences.theme.set("dark");

  expect(variable("--nyte-theme-145")).toBe("#151c16");
  expect(variable("--nyte-theme-0")).not.toBe("#f7faf6");
});

test("a System accent follows the Mac's, now and when it changes", async () => {
  const { accentChanged, systemAccent } = await boot(
    {
      theme: "light",
      palette: {
        ...moss,
        light: { preset: "custom", base: "#ffffff", accent: "system", contrast: 30 },
      },
    },
    "#9547b8",
  );

  expect(systemAccent.get()).toBe("#9547b8");
  expect(variable("--nyte-accent-80")).toBe("#9547b8");
  expect(variable("--nyte-theme-0")).toBe("");

  accentChanged("#3884d2");

  expect(written()).toEqual([]);
});

test("a changed preference repaints this window and is kept for the next one", async () => {
  const { preferences } = await boot({ chatWidth: 700 });

  preferences.chatWidth.set(800);
  preferences.palette.set(moss);

  expect(variable("--nyte-conversation-measure")).toBe("800px");
  expect(variable("--nyte-accent-80")).toBe("#2f8a4c");
  expect(JSON.parse(localStorage.getItem(APPEARANCE) ?? "{}")).toEqual({
    chatWidth: 800,
    palette: moss,
  });
});

test("a preference changed in another window repaints this one", async () => {
  await boot({ uiFontSize: 13 });
  const newValue = JSON.stringify({ uiFontSize: 16 });

  window.dispatchEvent(new StorageEvent("storage", { key: APPEARANCE, newValue }));

  expect(variable("--nyte-font-size-base")).toBe("16px");
});
