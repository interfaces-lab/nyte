// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import { NYTE_PALETTE, preferences } from "../theme/appearance-store.ts";
import { initTheme } from "../theme/init-theme.ts";
import { AppearanceSettings } from "./appearance.tsx";
import { ThemesSettings } from "./themes.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const root = document.documentElement;

const mounted: (() => void)[] = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  initTheme();
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(page: ReactElement): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const view = createRoot(host);
  act(() => view.render(page));
  mounted.push(() => {
    act(() => view.unmount());
    host.remove();
  });
  await settle();

  return host;
}

function row(host: HTMLElement, title: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>("[data-settings-row]")].find((candidate) =>
    candidate.textContent.includes(title),
  );

  if (found === undefined) throw new Error(`no ${title} row`);

  return found;
}

function control(within: HTMLElement, selector: string): HTMLInputElement {
  const found = within.querySelector<HTMLInputElement>(selector);

  if (found === null) throw new Error(`no ${selector}`);

  return found;
}

function slide(host: HTMLElement, label: string, value: number): void {
  const input = control(host, `input[aria-label="${label}"]`);

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      String(value),
    );
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function pick(host: HTMLElement, selector: string): void {
  act(() => control(host, selector).click());
}

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

function startLight(): void {
  preferences.theme.set("light");
  preferences.palette.set(NYTE_PALETTE);
}

test("the pointer cursor switch changes the open window", async () => {
  preferences.pointerCursors.set(false);
  const host = await render(<AppearanceSettings />);
  const arrow = root.classList.length;

  act(() => control(row(host, "Use pointer cursors"), '[type="checkbox"]').click());

  expect(preferences.pointerCursors.get()).toBe(true);
  expect(root.classList.length).toBeLessThan(arrow);
});

test("a preset colours the window, and Nyte takes it back to the built-in tokens", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  pick(host, 'input[name="theme-preset-light"][value="claude"]');

  expect(preferences.palette.get().light).toEqual({
    preset: "claude",
    base: "#faf9f5",
    accent: "#c6613f",
    contrast: 30,
  });
  expect(preferences.palette.get().dark.preset).toBe("nyte");
  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe("#faf9f5");
  expect(root.style.getPropertyValue("--nyte-accent-80")).toBe("#c6613f");

  pick(host, 'input[name="theme-preset-light"][value="nyte"]');

  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe("");
  expect(root.style.getPropertyValue("--nyte-accent-80")).toBe("");
});

test("a typed base makes the theme custom and says when it was toned down", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  type(control(host, 'input[aria-label="Base color hex"]'), "F00");

  expect(preferences.palette.get().light).toMatchObject({ preset: "custom", base: "#ff0000" });
  expect(row(host, "Base").textContent).toContain("Toned down");
  expect(root.style.getPropertyValue("--nyte-theme-0")).not.toBe("");

  type(control(host, 'input[aria-label="Base color hex"]'), "not a colour");

  expect(preferences.palette.get().light.base).toBe("#ff0000");
});

test("the accent dots and the contrast slider repaint the window as they move", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  pick(host, 'input[name="accent-light"][value="#e0438f"]');
  slide(host, "Contrast", 80);

  expect(preferences.palette.get().light).toMatchObject({
    preset: "custom",
    accent: "#e0438f",
    contrast: 80,
  });
  expect(root.style.getPropertyValue("--nyte-accent-80")).not.toBe("");
  expect(root.style.getPropertyValue("--nyte-theme-30")).not.toBe("");
});

test("the Dark tab edits dark mode without repainting a light window", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);
  const dark = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "Dark",
  );

  act(() => dark?.click());
  await settle();
  pick(host, 'input[name="theme-preset-dark"][value="linear"]');

  expect(preferences.palette.get().dark).toMatchObject({ preset: "linear", contrast: 27 });
  expect(preferences.palette.get().light.preset).toBe("nyte");
  expect(root.style.getPropertyValue("--nyte-theme-145")).toBe("");
});

test("a font size step is applied when it is committed", async () => {
  preferences.uiFontSize.set(13);
  const host = await render(<AppearanceSettings />);
  const size = control(host, 'input[aria-label="UI font size"]');

  act(() => {
    size.focus();
    size.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    size.blur();
  });

  expect(preferences.uiFontSize.get()).toBe(14);
  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("14px");
});

test("picking a built-in theme colours the window, and Nyte takes it back", async () => {
  const host = await render(<ThemesSettings />);
  const pick = (value: string): void =>
    act(() => control(host, `input[name="theme-light"][value="${value}"]`).click());

  pick("built-in:GitHub Light");

  expect(preferences.themes.get().light).toEqual({ source: "built-in", name: "GitHub Light" });
  expect(root.style.getPropertyValue("--nyte-bg-chrome")).toBe("#f6f8fa");

  pick("nyte");

  expect(root.style.getPropertyValue("--nyte-bg-chrome")).toBe("");
});

test("an imported theme is chosen for its mode, and removing it returns to Nyte", async () => {
  const host = await render(<ThemesSettings />);
  const file = new File(
    [
      JSON.stringify({
        name: "Paper White",
        type: "light",
        colors: { "editor.background": "#fffdf7", "editor.foreground": "#222222" },
      }),
    ],
    "paper-white.json",
  );
  const picker = control(host, 'input[type="file"]');
  Object.defineProperty(picker, "files", { value: [file], configurable: true });

  act(() => {
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();

  expect(preferences.themes.get().light).toEqual({ source: "imported", name: "Paper White" });
  expect(root.style.getPropertyValue("--nyte-bg-base")).toBe("#fffdf7");
  expect(control(host, 'input[value="imported:Paper White"]').checked).toBe(true);

  act(() =>
    [...host.querySelectorAll("button")].find((button) => button.textContent === "Remove")?.click(),
  );

  expect(preferences.importedThemes.get()).toEqual([]);
  expect(preferences.themes.get().light).toEqual({ source: "nyte" });
  expect(root.style.getPropertyValue("--nyte-bg-base")).toBe("");
});
