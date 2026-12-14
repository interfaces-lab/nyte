// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { applyTint } from "@nyte-ai/ui/appearance";
import { beforeEach, expect, test, vi } from "vitest";

const APPEARANCE = "nyte:appearance:v1";

const root = document.documentElement;

function tintClasses(): readonly string[] {
  applyTint();
  const classes = [...root.classList];
  root.className = "";

  return classes;
}

async function boot(stored: Record<string, unknown>) {
  localStorage.setItem(APPEARANCE, JSON.stringify(stored));
  const { getShellBridge } = await import("../lib/shell-bridge.ts");
  const setTheme = vi.spyOn(getShellBridge(), "setTheme");
  const { initTheme } = await import("./init-theme.ts");
  initTheme();

  return { setTheme, ...(await import("./appearance-store.ts")) };
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  root.className = "";
  root.removeAttribute("style");
});

test("the stored appearance lands on the window when it boots", async () => {
  const tint = tintClasses();
  const { setTheme } = await boot({
    theme: "dark",
    tintHue: 120,
    tintIntensity: 40,
    uiFontSize: 15,
    codeFontSize: 14,
    uiFont: "local:Avenir Next",
    chatWidth: 1000,
    codeBlockWordWrap: true,
  });

  expect(tint.length).toBeGreaterThan(0);
  expect([...root.classList]).toEqual(expect.arrayContaining([...tint]));
  expect(root.dataset["displayMode"]).toBe("dark");
  expect(setTheme).toHaveBeenCalledWith("dark");
  expect(root.style.getPropertyValue("--nyte-custom-hue")).toBe("120");
  expect(root.style.getPropertyValue("--nyte-custom-chroma-scale")).toBe("0.4");
  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("15px");
  expect(root.style.getPropertyValue("--nyte-font-size-code")).toBe("14px");
  expect(root.style.getPropertyValue("--nyte-font-family-sans")).toBe(
    '"Avenir Next", system-ui, sans-serif',
  );
  expect(root.style.getPropertyValue("--nyte-conversation-measure")).toBe("1000px");
  expect(root.dataset["nyteCodeBlockWordWrap"]).toBe("true");
});

test("a window with nothing stored is untinted, 13px, 840px wide and uses arrow cursors", async () => {
  const { preferences } = await boot({});
  const arrow = [...root.classList];

  expect(root.style.getPropertyValue("--nyte-custom-hue")).toBe("250");
  expect(root.style.getPropertyValue("--nyte-custom-chroma-scale")).toBe("0");
  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("13px");
  expect(root.style.getPropertyValue("--nyte-conversation-measure")).toBe("840px");

  preferences.pointerCursors.set(true);

  expect(arrow.length).toBeGreaterThan(root.classList.length);
});

test("one unreadable value falls back alone and the rest still apply", async () => {
  await boot({ tintHue: 999, tintIntensity: 60, uiFontSize: "huge", chatWidth: 1200 });

  expect(root.style.getPropertyValue("--nyte-custom-hue")).toBe("250");
  expect(root.style.getPropertyValue("--nyte-custom-chroma-scale")).toBe("0.6");
  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("13px");
  expect(root.style.getPropertyValue("--nyte-conversation-measure")).toBe("1200px");
});

test("a changed preference repaints this window and is kept for the next one", async () => {
  const { preferences } = await boot({ tintHue: 120 });

  preferences.tintHue.set(30);
  preferences.chatWidth.set(700);

  expect(root.style.getPropertyValue("--nyte-custom-hue")).toBe("30");
  expect(root.style.getPropertyValue("--nyte-conversation-measure")).toBe("700px");
  expect(JSON.parse(localStorage.getItem(APPEARANCE) ?? "{}")).toEqual({
    tintHue: 30,
    chatWidth: 700,
  });
});

test("a preference changed in another window repaints this one", async () => {
  await boot({ uiFontSize: 13 });
  const newValue = JSON.stringify({ uiFontSize: 16 });

  window.dispatchEvent(new StorageEvent("storage", { key: APPEARANCE, newValue }));

  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("16px");
});
