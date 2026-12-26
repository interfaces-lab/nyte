// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Button } from "@nyte-ai/ui/button";
import { act, useRef } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settle } from "../screens/chat-screen-kit.tsx";
import { useFileClosing } from "./file-closing.tsx";
import type { FileEditorHandle } from "./file-editor.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const VIEW = "/closing";
const FILE = `${VIEW}/a.ts`;

let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");

  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function Closing({ save }: { readonly save: () => Promise<boolean> }): ReactElement {
  const tabs = useFileTabs(VIEW);
  const editor: FileEditorHandle = { save, discard: () => Promise.resolve() };
  const editors = useRef(new Map(tabs.tabs.map((tab) => [tab.id, editor] as const)));
  const { closeFile, confirmation } = useFileClosing({
    viewKey: VIEW,
    pendingFile: tabs.pendingClose,
    editors,
  });

  return (
    <>
      {tabs.tabs.map((tab) => (
        <Button key={tab.id} onClick={() => closeFile(tab.id)}>
          {tab.displayPath}
        </Button>
      ))}
      {confirmation}
    </>
  );
}

async function press(label: string): Promise<void> {
  const found = [...document.querySelectorAll<HTMLElement>("button")].find(
    (button) => button.textContent.trim() === label,
  );

  if (found === undefined) throw new Error(`No button reading ${label}`);
  act(() => found.click());
  await settle();
}

const shown = (): readonly string[] =>
  [...document.querySelectorAll("button")].map((button) => button.textContent.trim());

test("an unsaved file can be saved as it closes, and stays open when the save fails", async () => {
  let saves = false;

  fileActions.open(VIEW, { path: FILE });
  fileActions.setDirty(VIEW, FILE, true);
  act(() =>
    root.render(
      <Closing
        save={() => {
          if (saves) fileActions.setDirty(VIEW, FILE, false);

          return Promise.resolve(saves);
        }}
      />,
    ),
  );

  await press("a.ts");
  expect(shown()).toEqual(expect.arrayContaining(["Cancel", "Discard Changes", "Save"]));
  await press("Save");
  expect(shown()).toContain("a.ts");
  expect(document.querySelector("[role='alertdialog'][data-open]")).toBeNull();

  saves = true;
  await press("a.ts");
  await press("Save");
  expect(shown()).not.toContain("a.ts");
});
