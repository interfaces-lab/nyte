// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settle } from "../../../test/settle.ts";
import { chooseFileLanguage } from "../editing/file-languages.ts";
import { LanguageMode } from "./language-mode.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmount();
  chooseFileLanguage("/repo/server.conf", undefined);
  document.body.innerHTML = "";
});

function Picker({
  path,
  returnFocus = () => true,
}: {
  readonly path: string;
  readonly returnFocus?: () => HTMLElement | boolean;
}): ReactElement {
  const [open, setOpen] = useState(false);

  return <LanguageMode path={path} open={open} onOpenChange={setOpen} returnFocus={returnFocus} />;
}

async function pick(option: string): Promise<void> {
  const target = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((each) =>
    each.textContent.startsWith(option),
  );

  if (target === undefined) throw new Error(`no language says ${option}`);
  act(() => target.click());
  await settle();
}

async function choose(option: string): Promise<void> {
  act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
  await settle();
  await pick(option);
}

test("a file is shown as the language its name says, until another is chosen for it", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const shown = (): string | undefined =>
    document.querySelector('button[title="Select Language Mode"]')?.textContent;

  unmount = () => act(() => root.unmount());
  act(() => root.render(<Picker path="/repo/server.conf" />));
  expect(shown()).toBe("Nginx");

  await choose("JSON with Comments");
  expect(shown()).toBe("JSON with Comments");
  act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
  await settle();
  expect(
    [...document.querySelectorAll('[role="option"]')]
      .map((option) => option.textContent)
      .filter((label) => label.endsWith("current")),
  ).toEqual(["JSON with Commentsjsonc, current"]);

  await choose("Auto Detect");
  expect(shown()).toBe("Nginx");
});

test("a language whose name begins with what is typed comes before one that only has it", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  unmount = () => act(() => root.unmount());
  act(() => root.render(<Picker path="/repo/server.conf" />));
  act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
  await settle();
  const input = document.querySelector<HTMLInputElement>('[role="combobox"]');

  if (input === null) throw new Error("the picker has no search field");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "json");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  expect(
    [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent),
  ).toEqual([
    "JSONjson",
    "JSON Linesjsonl",
    "JSON with Commentsjsonc",
    "JSON5json5",
    "Jsonnetjsonnet",
    "Hjsonhjson",
  ]);
});

test("the window opens the picker the language name opens, and hears when it closes", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const asked: boolean[] = [];
  const show = (open: boolean): void =>
    act(() =>
      root.render(
        <LanguageMode
          path="/repo/server.conf"
          open={open}
          onOpenChange={(next) => asked.push(next)}
          returnFocus={() => true}
        />,
      ),
    );

  unmount = () => act(() => root.unmount());
  show(false);
  act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
  await settle();
  expect(asked).toEqual([true]);
  expect(document.querySelector('[role="combobox"]')).toBeNull();

  show(true);
  await settle();
  await pick("JSON with Comments");
  expect(asked).toEqual([true, false]);
  expect(document.querySelector('button[title="Select Language Mode"]')?.textContent).toBe(
    "JSON with Comments",
  );
});

test("the picker gives the focus back where the window says, after a pick and after Escape", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const before = document.body.appendChild(document.createElement("button"));
  const open = async (): Promise<void> => {
    act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
    await settle();
  };

  unmount = () => act(() => root.unmount());
  act(() => root.render(<Picker path="/repo/server.conf" returnFocus={() => before} />));
  await choose("YAML");
  expect(document.activeElement).toBe(before);

  await open();
  expect(document.activeElement).not.toBe(before);
  act(() => {
    document
      .querySelector('[role="combobox"]')
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await settle();
  expect(document.querySelector('[role="combobox"]')).toBeNull();
  expect(document.activeElement).toBe(before);
});
