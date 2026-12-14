// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import { preferences } from "../theme/appearance-store.ts";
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

test("the switches change the cursor and code block wrap of the open window", async () => {
  preferences.pointerCursors.set(false);
  preferences.codeBlockWordWrap.set(false);
  const host = await render(<AppearanceSettings />);
  const arrow = root.classList.length;

  act(() => control(row(host, "Use pointer cursors"), '[type="checkbox"]').click());
  act(() => control(row(host, "Code block word wrap"), '[type="checkbox"]').click());

  expect(preferences.pointerCursors.get()).toBe(true);
  expect(root.classList.length).toBeLessThan(arrow);
  expect(root.dataset["nyteCodeBlockWordWrap"]).toBe("true");
});

test("the tint and chat width sliders repaint the window as they move", async () => {
  const host = await render(<AppearanceSettings />);

  slide(host, "Tint hue", 30);
  slide(host, "Tint intensity", 75);
  slide(host, "Chat width", 1000);

  expect(preferences.tintHue.get()).toBe(30);
  expect(root.style.getPropertyValue("--nyte-custom-hue")).toBe("30");
  expect(root.style.getPropertyValue("--nyte-custom-chroma-scale")).toBe("0.75");
  expect(root.style.getPropertyValue("--nyte-conversation-measure")).toBe("1000px");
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
