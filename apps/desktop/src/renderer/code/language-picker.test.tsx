// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { useLanguagePicker } from "./language-picker.ts";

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

test("the picker is open for the file it was opened for, closes when another comes to the front, and gives the focus back to where it was opened from", () => {
  const root = createRoot(document.createElement("div"));
  const editor = document.body.appendChild(document.createElement("textarea"));
  const button = document.body.appendChild(document.createElement("button"));
  let picker: ReturnType<typeof useLanguagePicker> | undefined;
  const Window = ({ path }: { readonly path: string | null }): null => {
    picker = useLanguagePicker(path, (held) => (held instanceof HTMLElement ? held : true));

    return null;
  };
  const front = (path: string | null): void => act(() => root.render(<Window path={path} />));

  unmount = () => act(() => root.unmount());
  front("a.ts");
  act(() => picker?.show(editor));
  expect(picker?.props.languageOpen).toBe(true);
  act(() => picker?.props.onLanguageOpenChange(false));
  expect(picker?.props.languageOpen).toBe(false);
  expect(picker?.props.languageReturnFocus()).toBe(editor);

  button.focus();
  act(() => picker?.props.onLanguageOpenChange(true));
  expect(picker?.props.languageReturnFocus()).toBe(button);
  front("b.ts");
  expect(picker?.props.languageOpen).toBe(false);
  front("a.ts");
  expect(picker?.props.languageOpen).toBe(false);
});
