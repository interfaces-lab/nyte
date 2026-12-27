// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settle } from "../../../test/settle.ts";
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
  document.body.innerHTML = "";
});

async function choose(option: string): Promise<void> {
  act(() => document.querySelector<HTMLElement>('button[title="Select Language Mode"]')?.click());
  await settle();
  const target = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((each) =>
    each.textContent.startsWith(option),
  );

  if (target === undefined) throw new Error(`no language says ${option}`);
  act(() => target.click());
  await settle();
}

test("a file is shown as the language its name says, until another is chosen for it", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const shown = (): string | undefined =>
    document.querySelector('button[title="Select Language Mode"]')?.textContent;

  unmount = () => act(() => root.unmount());
  act(() => root.render(<LanguageMode path="/repo/server.conf" />));
  expect(shown()).toBe("Plain Text");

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
  expect(shown()).toBe("Plain Text");
});

test("a language whose name begins with what is typed comes before one that only has it", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  unmount = () => act(() => root.unmount());
  act(() => root.render(<LanguageMode path="/repo/server.conf" />));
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
