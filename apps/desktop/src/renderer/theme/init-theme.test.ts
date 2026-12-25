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

const claude: Palette = {
  light: { preset: "claude", base: "#faf9f5", accent: "#c6613f", contrast: 30 },
  dark: { preset: "claude", base: "#1f1e1d", accent: "#c6613f", contrast: 30 },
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
    palette: claude,
    uiFontSize: 15,
    codeFontSize: 14,
    uiFont: "local:Avenir Next",
    fullWidthChat: true,
    codeBlockWordWrap: true,
  });

  expect(root.dataset["displayMode"]).toBe("dark");
  expect(setTheme).toHaveBeenCalledWith("dark");
  expect(variable("--nyte-theme-145")).toBe("#1f1e1d");
  expect(variable("--nyte-accent-focus")).not.toBe("");
  expect(variable("--nyte-font-size-base")).toBe("15px");
  expect(variable("--nyte-font-size-code")).toBe("14px");
  expect(variable("--nyte-font-family-sans")).toBe('"Avenir Next", system-ui, sans-serif');
  expect(variable("--nyte-conversation-measure")).toBe("100%");
  expect(variable("--nyte-prose-measure")).toBe("100%");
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

test("a window with nothing stored is untinted, 13px, at the default chat width and uses arrow cursors", async () => {
  const { preferences } = await boot({});
  const arrow = [...root.classList];

  expect(written()).toEqual([]);
  expect(variable("--nyte-font-size-base")).toBe("13px");
  expect(variable("--nyte-conversation-measure")).toBe("");

  preferences.pointerCursors.set(true);

  expect([...root.classList]).toEqual(arrow);
});

test("one unreadable value falls back alone and the rest still apply", async () => {
  await boot({
    theme: "light",
    palette: { ...claude, light: { ...claude.light, contrast: 400 } },
    uiFontSize: "huge",
    fullWidthChat: true,
  });

  expect(written()).toEqual([]);
  expect(variable("--nyte-font-size-base")).toBe("13px");
  expect(variable("--nyte-conversation-measure")).toBe("100%");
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

test("a palette kept from a retired preset keeps its colours as custom", async () => {
  const moss = { preset: "moss", base: "#f7faf6", accent: "#2f8a4c", contrast: 30 };
  const { preferences } = await boot({
    theme: "light",
    palette: { light: moss, dark: claude.dark },
  });

  expect(preferences.palette.get()).toEqual({
    light: { ...moss, preset: "custom" },
    dark: claude.dark,
  });
  expect(variable("--nyte-theme-0")).toBe("#f7faf6");
});

test("a tint left at zero intensity is plain Nyte", async () => {
  const { preferences } = await boot({ tintHue: 30, tintIntensity: 0 });

  expect(preferences.palette.get().light.preset).toBe("nyte");
  expect(written()).toEqual([]);
});

test("glass sets how opaque surfaces are on macOS, and off macOS they stay opaque", async () => {
  const { preferences } = await boot({ glass: 40 });

  expect(variable("--nyte-reduce-transparency")).toBe("1");

  root.dataset["platform"] = "darwin";
  preferences.glass.set(30);

  expect(variable("--nyte-reduce-transparency")).toBe("0.7");

  preferences.glass.set(100);

  expect(variable("--nyte-reduce-transparency")).toBe("0");
});

test("each mode draws from its own inputs, and switching modes regenerates", async () => {
  const { preferences } = await boot({ theme: "light", palette: claude });

  expect(variable("--nyte-theme-0")).toBe("#faf9f5");
  expect(variable("--nyte-accent-80")).toBe("#c6613f");

  preferences.theme.set("dark");

  expect(variable("--nyte-theme-145")).toBe("#1f1e1d");
  expect(variable("--nyte-theme-0")).not.toBe("#faf9f5");
});

test("a System accent follows the Mac's, now and when it changes", async () => {
  const { accentChanged, systemAccent } = await boot(
    {
      theme: "light",
      palette: {
        ...claude,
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
  const { preferences } = await boot({ fullWidthChat: false });

  preferences.fullWidthChat.set(true);
  preferences.palette.set(claude);

  expect(variable("--nyte-conversation-measure")).toBe("100%");
  expect(variable("--nyte-accent-80")).toBe("#c6613f");
  expect(JSON.parse(localStorage.getItem(APPEARANCE) ?? "{}")).toEqual({
    fullWidthChat: true,
    palette: claude,
  });
});

test("a late event from another window repaints with the newest value and writes nothing back", async () => {
  await boot({ uiFontSize: 13 });
  const newest = JSON.stringify({ uiFontSize: 16 });

  localStorage.setItem(APPEARANCE, newest);
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: APPEARANCE,
      newValue: JSON.stringify({ uiFontSize: 14 }),
      storageArea: localStorage,
    }),
  );

  expect(localStorage.getItem(APPEARANCE)).toBe(newest);
  expect(variable("--nyte-font-size-base")).toBe("16px");
});
