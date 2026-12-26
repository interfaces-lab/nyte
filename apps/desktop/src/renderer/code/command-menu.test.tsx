// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settle } from "../../../test/settle.ts";
import { CommandMenu } from "./command-menu.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type MenuProps = ComponentProps<typeof CommandMenu>;

let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
});

async function mount(): Promise<(props: Partial<MenuProps>) => Promise<string>> {
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  unmount = () => act(() => root.unmount());

  return async (props) => {
    act(() =>
      root.render(
        <CommandMenu
          query=""
          files={["a.ts", "b.ts", "src/c.ts"]}
          filesLoading={false}
          commands={[]}
          onQueryChange={() => undefined}
          onClose={() => undefined}
          onOpenFile={() => undefined}
          {...props}
        />,
      ),
    );
    await settle();

    return (document.querySelector('[data-slot="command-empty"]')?.textContent ?? "").replace(
      "\u2060",
      "",
    );
  };
}

function options(): (string | null)[] {
  return [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
}

test("offers the files used last before the others, and only while nothing is typed", async () => {
  const render = await mount();

  await render({ recent: ["src/c.ts", "gone.ts", "b.ts"] });
  expect(options()).toEqual(["c.tssrc", "b.ts", "a.ts"]);
  expect(document.querySelector('[role="option"][data-highlighted]')?.textContent).toBe("c.tssrc");
  await render({ query: "a", recent: ["b.ts"] });
  expect(options()[0]).toBe("a.ts");
});

test("asks for a file before it offers a line or a symbol, and tells symbols that load from none", async () => {
  const render = await mount();

  expect(await render({ query: ":5" })).toBe("Open a file first");
  expect(options()).toEqual([]);
  expect(await render({ query: "@" })).toBe("Open a file first");
  await render({ query: ":5", activePath: "a.ts", activeFileLineCount: 9 });
  expect(options()).toEqual(["Go to line 5a.ts"]);

  expect(await render({ query: "@", activePath: "a.ts" })).toBe("Loading symbols…");
  expect(await render({ query: "@", activePath: "a.ts", symbols: [] })).toBe(
    "No symbols in this file",
  );
  expect(
    await render({
      query: "@",
      activePath: "a.ts",
      symbols: [],
      symbolsUnavailable: "no server",
    }),
  ).toBe("Unavailable: no server");
});

test("says that the files could not be listed, and that some were left out", async () => {
  const render = await mount();

  expect(await render({ files: [], filesFailure: "the folder is gone" })).toBe(
    "Couldn’t list the files: the folder is gone",
  );
  await render({ filesTruncated: true });
  expect(document.querySelector('[data-slot="command-popup"]')?.textContent).toContain(
    "too many files to list",
  );
});
