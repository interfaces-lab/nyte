// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { CodeFolding } from "../editing/code-folding.ts";
import { GutterSlots } from "../editing/gutter-slots.ts";
import { FileCodeView, itemEditorOptions } from "./file-code-view.tsx";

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

test("a file is shown as the language chosen for it, and by its name while none is", () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  let viewer: CodeViewHandle<undefined, undefined> | null = null;
  const folding = new CodeFolding(
    { fetch: () => Promise.resolve([]), editor: () => undefined },
    new GutterSlots(),
  );
  const show = (lang: "json" | undefined): void =>
    act(() =>
      root.render(
        <FileCodeView
          onViewer={(handle) => {
            viewer = handle;
          }}
          path="/repo/server.conf"
          name="server.conf"
          lang={lang}
          editKey="/repo\n1"
          text={() => '{ "listen": 80 }\n'}
          className={undefined}
          createOptions={() =>
            itemEditorOptions({
              path: "/repo/server.conf",
              text: () => '{ "listen": 80 }\n',
              latest: () => undefined,
              folding,
            })
          }
          options={{}}
          onEdited={() => undefined}
          onEnded={() => undefined}
          onUnmount={() => undefined}
          onScroll={() => undefined}
        />,
      ),
    );
  const shownAs = (): string | undefined => {
    const item = viewer?.getItem("/repo/server.conf");

    return item?.type === "file" ? (item.file.lang ?? "by name") : undefined;
  };

  unmount = () => {
    act(() => root.unmount());
    folding.dispose();
  };
  show(undefined);
  expect(shownAs()).toBe("by name");
  show("json");
  expect(shownAs()).toBe("json");
  show(undefined);
  expect(shownAs()).toBe("by name");
});
