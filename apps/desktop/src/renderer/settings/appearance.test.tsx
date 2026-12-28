// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { NYTE_PALETTE, preferences } from "../theme/appearance-store.ts";
import { initTheme } from "../theme/init-theme.ts";
import { AppearanceSettings } from "./appearance.tsx";
import { chooseCodeTheme, importCodeTheme } from "./code-theme.tsx";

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

test("Mode picks System, Light or Dark for the window", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);
  const dark = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Mode"] button')].find(
    (node) => node.textContent === "Dark",
  );

  act(() => dark?.click());

  expect(preferences.theme.get()).toBe("dark");
  preferences.theme.set("light");
});

test("Pane Style takes the inset, gap and radius off the panes, and back", async () => {
  const host = await render(<AppearanceSettings />);
  const press = (label: string): void => {
    const toggle = [
      ...host.querySelectorAll<HTMLButtonElement>('[aria-label="Pane style"] button'),
    ].find((node) => node.textContent === label);

    if (toggle === undefined) throw new Error(`no ${label} toggle`);
    act(() => toggle.click());
  };

  press("Compact");

  expect(preferences.paneStyle.get()).toBe("compact");
  expect(root.style.getPropertyValue("--nyte-shell-flush")).toBe("1");

  press("Comfortable");

  expect(preferences.paneStyle.get()).toBe("comfortable");
  expect(root.style.getPropertyValue("--nyte-shell-flush")).toBe("");
});

test("a preset sets both modes, and Nyte takes the window back to the built-in tokens", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  pick(host, 'input[name="theme-preset-light"][value="claude"]');

  expect(preferences.palette.get()).toEqual({
    light: { preset: "claude", base: "#faf9f5", accent: "#c6613f", contrast: 30 },
    dark: { preset: "claude", base: "#1f1e1d", accent: "#c6613f", contrast: 30 },
  });
  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe("#faf9f5");
  expect(root.style.getPropertyValue("--nyte-accent-80")).toBe("#c6613f");

  pick(host, 'input[name="theme-preset-light"][value="nyte"]');

  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe("");
  expect(root.style.getPropertyValue("--nyte-accent-80")).toBe("");
});

test("the accent dots and the contrast slider change both modes and keep the preset", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  pick(host, 'input[name="accent-both"][value="#e0438f"]');
  slide(host, "Contrast", 80);

  expect(preferences.palette.get().light).toMatchObject({
    preset: "nyte",
    accent: "#e0438f",
    contrast: 80,
  });
  expect(preferences.palette.get().dark).toMatchObject({ accent: "#e0438f", contrast: 80 });
  expect(root.style.getPropertyValue("--nyte-accent-80")).not.toBe("");
  expect(root.style.getPropertyValue("--nyte-theme-30")).not.toBe("");
});

test("Advanced tints the picked preset without making it custom", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);
  const advanced = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "Advanced",
  );

  act(() => advanced?.click());
  slide(host, "Hue", 140);
  slide(host, "Tint", 60);

  expect(preferences.tint.get()).toEqual({ hue: 140, strength: 60 });
  expect(preferences.palette.get().light.preset).toBe("nyte");
  expect(root.style.getPropertyValue("--nyte-theme-0")).not.toBe("");
  expect(host.querySelector('input[aria-label="Transparency"]')).toBeNull();

  slide(host, "Tint", 0);

  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe("");
});

test("Custom keeps a base for each mode, and says when it was toned down", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  expect(host.querySelector('input[aria-label="Base color hex"]')).toBeNull();
  pick(host, 'input[name="theme-preset-light"][value="custom"]');
  await settle();
  type(control(host, 'input[aria-label="Base color hex"]'), "F00");

  expect(preferences.palette.get().light).toMatchObject({ preset: "custom", base: "#ff0000" });
  expect(row(host, "Base").textContent).toContain("Adjusted for translucency");
  expect(root.style.getPropertyValue("--nyte-theme-0")).not.toBe("");

  type(control(host, 'input[aria-label="Base color hex"]'), "not a colour");

  expect(preferences.palette.get().light.base).toBe("#ff0000");
});

test("Custom's Dark tab edits dark mode without repainting a light window", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);

  pick(host, 'input[name="theme-preset-light"][value="custom"]');
  await settle();
  const painted = root.style.getPropertyValue("--nyte-theme-0");
  const dark = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "Dark",
  );

  act(() => dark?.click());
  await settle();
  pick(host, 'input[name="accent-dark"][value="#179c5a"]');
  slide(host, "Contrast", 70);

  expect(preferences.palette.get().dark).toMatchObject({
    preset: "custom",
    accent: "#179c5a",
    contrast: 70,
  });
  expect(preferences.palette.get().light).toMatchObject({ accent: "#3884d2", contrast: 30 });
  expect(root.style.getPropertyValue("--nyte-theme-0")).toBe(painted);
});

test("a font size step is applied when it is committed", async () => {
  preferences.uiFontSize.set(13);
  const host = await render(<AppearanceSettings />);
  const size = control(host, 'input[aria-label="Interface font size"]');

  act(() => {
    size.focus();
    size.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    size.blur();
  });

  expect(preferences.uiFontSize.get()).toBe(14);
  expect(root.style.getPropertyValue("--nyte-font-size-base")).toBe("14px");
});

test("picking a built-in code theme colours the window, and Same as Theme takes it back", async () => {
  startLight();
  await render(<AppearanceSettings />);

  act(() => chooseCodeTheme("light", "built-in:GitHub Light"));

  expect(preferences.themes.get().light).toEqual({ source: "built-in", name: "GitHub Light" });
  expect(root.style.getPropertyValue("--nyte-bg-chrome")).toBe("#f6f8fa");

  act(() => chooseCodeTheme("light", "nyte"));

  expect(root.style.getPropertyValue("--nyte-bg-chrome")).toBe("");
});

test("an imported code theme is chosen for its mode, and removing it returns to the theme", async () => {
  startLight();
  const host = await render(<AppearanceSettings />);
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

  act(() =>
    [...host.querySelectorAll("button")].find((button) => button.textContent === "Remove")?.click(),
  );

  expect(preferences.importedThemes.get()).toEqual([]);
  expect(preferences.themes.get().light).toEqual({ source: "nyte" });
  expect(root.style.getPropertyValue("--nyte-bg-base")).toBe("");
});

test("a code theme imported for the mode that isn't on screen says where it went", async () => {
  startLight();
  const said = vi.spyOn(toast, "add");
  const file = new File(
    [JSON.stringify({ name: "Ink", type: "dark", colors: { "editor.background": "#101010" } })],
    "ink.json",
  );

  await importCodeTheme(file, "light");
  expect(preferences.themes.get().dark).toEqual({ source: "imported", name: "Ink" });
  expect(said).toHaveBeenCalledExactlyOnceWith({
    type: "success",
    title: "Added Ink for dark mode",
  });

  await importCodeTheme(file, "dark");
  expect(said).toHaveBeenCalledOnce();
});

test("a theme file that can't be read says so", async () => {
  const said = vi.spyOn(toast, "add").mockClear();
  const file = new File([], "gone.json");

  vi.spyOn(file, "text").mockRejectedValue(new Error("The file could not be read."));
  await importCodeTheme(file, "light");
  expect(said).toHaveBeenCalledExactlyOnceWith({
    type: "error",
    title: "Couldn't use gone.json",
    description: "The file could not be read.",
  });
});
