// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { settle } from "../screens/chat-screen-kit.tsx";
import { EditorEmptyState } from "./editor-empty-state.tsx";
import { useExplorerVisibility } from "./explorer-visibility.ts";
import { PdfDocument } from "./file-pdf.tsx";
import type { PdfRuntime } from "./pdf-runtime.ts";
import { fileActions, useFileTabs } from "./file-store.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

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
  vi.unstubAllGlobals();
});

test("a PDF is opened once, and stays open while it is on screen", async () => {
  let opens = 0;
  let closes = 0;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a PDF that is only opened, shown and closed
  const runtime = {
    PdfViewer: ({ file }: { readonly file: unknown }) => (file === undefined ? "none" : "shown"),
    openPdf: (_bytes: unknown, hold: (close: () => void) => void) => {
      opens += 1;
      hold(() => {
        closes += 1;
      });

      return Promise.resolve({});
    },
  } as unknown as PdfRuntime;

  vi.stubGlobal("fetch", () => Promise.resolve({ ok: true, bytes: () => new Uint8Array() }));
  act(() =>
    root.render(
      <PdfDocument
        active
        url="nyte://a.pdf"
        runtime={runtime}
        document={{
          kind: "pdf",
          mime: "application/pdf",
          path: "/a.pdf",
          version: "1",
          size: 1,
        }}
      />,
    ),
  );
  await settle();
  await settle();

  expect(document.body.textContent).toContain("shown");
  expect({ opens, closes }).toEqual({ opens: 1, closes: 0 });
});

test("the Enter that ends a composition opens no file", () => {
  const opened = vi.fn<(path: string) => void>();

  act(() =>
    root.render(
      <EditorEmptyState
        files={["src/ni.ts"]}
        loading={false}
        changes={[]}
        explorerVisible
        onOpen={opened}
        onShowExplorer={() => undefined}
        onSearch={() => undefined}
        searchKeys={[]}
      />,
    ),
  );
  const input = document.querySelector("input");

  if (input === null) throw new Error("No field");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "ni");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = (isComposing: boolean): void =>
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing }),
      );
    });

  enter(true);
  expect(opened).not.toHaveBeenCalled();
  enter(false);
  expect(opened).toHaveBeenCalledWith("src/ni.ts");
});

test("a folder that was revealed doesn't open the sidebar again when the Editor mounts again", async () => {
  const VIEW = "/revealing";
  const toggled = vi.fn<() => void>();

  function Panel(): ReactElement {
    const tabs = useFileTabs(VIEW);
    const { bodyRef } = useExplorerVisibility({
      shown: true,
      revealRevision: tabs.revealRevision,
      revealOpensSidebar: tabs.revealOpensSidebar,
      sidebarVisible: false,
      onToggleSidebar: toggled,
      onRevealOpened: () => fileActions.sidebarOpened(VIEW),
    });

    return <div ref={bodyRef} />;
  }

  fileActions.reveal(VIEW, "src/");
  act(() => root.render(<Panel key="first" />));
  await settle();
  expect(toggled).toHaveBeenCalledTimes(1);
  act(() => root.render(<Panel key="second" />));
  await settle();
  expect(toggled).toHaveBeenCalledTimes(1);
});
