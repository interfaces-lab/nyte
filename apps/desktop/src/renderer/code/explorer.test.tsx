// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { CallOptions, Events, Params, Stream } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  choose,
  drag,
  key,
  mouse,
  questions,
  relocating,
  rowField,
  send,
  treePaths as paths,
  treeRow as row,
  typeInRow,
  UNCHECKED,
  updateImports,
} from "../../../test/file-tree.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import type { Fake } from "../screens/chat-screen-kit.tsx";
import { receiveChatExcerpts } from "../shared/add-to-chat.ts";
import { Explorer } from "./explorer.tsx";
import { createWorkspaceFeed } from "./workspace-feed.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type ExplorerProps = ComponentProps<typeof Explorer>;

const LISTING: Partial<Events<"files.watch">> = {
  files: ["docs/", "docs/notes.md", "src/", "src/a.ts", "src/lib/", "src/lib/util.ts", "z.ts"],
  ignored: ["dist/"],
};

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestIdleCallback", () => 0);
  window.localStorage.clear();
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function mount(
  options: {
    readonly listing?: Partial<Events<"files.watch">>;
    readonly answer?: Parameters<typeof fakeConnection>[0]["answer"];
    readonly props?: Partial<ExplorerProps>;
    readonly files?: () => AsyncIterable<unknown>;
    readonly imports?: Parameters<typeof updateImports>[0];
  } = {},
): Promise<{
  readonly fake: Fake;
  readonly opened: ReturnType<typeof vi.fn<ExplorerProps["onOpen"]>>;
  readonly render: (props: Partial<ExplorerProps>) => Promise<void>;
}> {
  const fake = fakeConnection({
    snapshot: snapshot([], []),
    streams: {
      "files.watch": { cursor: "1", root: FOLDER, ...(options.listing ?? LISTING) },
      "settings.watch": updateImports(options.imports ?? "ask"),
    },
    ...(options.answer === undefined ? {} : { answer: options.answer }),
  });
  const { files } = options;
  const connection: Fake["connection"] =
    files === undefined
      ? fake.connection
      : Object.assign(Object.create(fake.connection), {
          watch: (method: Stream, params: Params<Stream>, call?: CallOptions) =>
            method === "files.watch" ? files() : fake.connection.watch(method, params, call),
        });
  const feed = createWorkspaceFeed(connection, FOLDER);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const opened = vi.fn<ExplorerProps["onOpen"]>();
  let current: Partial<ExplorerProps> = options.props ?? {};

  const render = async (props: Partial<ExplorerProps>): Promise<void> => {
    current = { ...current, ...props };
    act(() =>
      root.render(
        <Explorer
          feed={feed}
          folder={FOLDER}
          connection={fake.connection}
          createSignal={undefined}
          onOpen={opened}
          onRenamed={() => undefined}
          onDeleted={() => undefined}
          {...current}
        />,
      ),
    );
    await settle();
  };

  await render({});
  const stop = feed.start();

  await settle();
  unmounts.push(() => {
    stop();
    act(() => root.unmount());
  });

  return { fake, opened, render };
}

function doubleClick(init: MouseEventInit = {}): Event[] {
  return [
    mouse("click", { ...init, detail: 1 }),
    mouse("click", { ...init, detail: 2 }),
    mouse("dblclick", { ...init, detail: 2 }),
  ];
}

function changes(fake: Fake): Fake["calls"] {
  return fake.calls.filter((call) =>
    [
      "files.write",
      "files.mkdir",
      "files.remove",
      "files.copy",
      "files.move",
      "code.relocate",
    ].includes(call.method),
  );
}

test("one click on a file opens a preview and leaves the focus, and a double-click or Return goes into the text", async () => {
  const { opened } = await mount();

  await send(row("z.ts"), mouse("click", { detail: 1 }));
  expect(opened.mock.calls).toEqual([["z.ts", { inSplit: false, preview: true, focus: false }]]);

  opened.mockClear();
  await send(row("z.ts"), ...doubleClick());
  expect(opened).toHaveBeenLastCalledWith("z.ts", { inSplit: false, preview: false });

  opened.mockClear();
  await send(row("z.ts"), key("Enter"));
  expect(opened.mock.calls).toEqual([["z.ts", { inSplit: false, preview: true }]]);
});

test("a click with ⌘ or ⇧ only selects, and a double-click with ⌥ opens one split", async () => {
  const { opened } = await mount({ listing: { files: ["a.ts", "b.ts", "c.ts"] } });

  await send(row("a.ts"), mouse("click", { detail: 1, metaKey: true }));
  await send(row("c.ts"), mouse("click", { detail: 1, shiftKey: true }));
  expect(opened).not.toHaveBeenCalled();
  expect(paths('[data-item-selected="true"]')).toEqual(["a.ts", "b.ts", "c.ts"]);

  await send(row("a.ts"), ...doubleClick({ altKey: true }));
  expect(opened.mock.calls).toEqual([["a.ts", { inSplit: true, preview: false }]]);
});

test("the tree unfolds to the file in front and marks it, and folds nothing else away", async () => {
  const { render } = await mount({ props: { activePath: "src/a.ts" } });

  expect(paths('[data-item-selected="true"]')).toEqual(["src/a.ts"]);
  await render({ activePath: "docs/notes.md" });
  expect(paths('[data-item-selected="true"]')).toEqual(["docs/notes.md"]);
  expect(paths()).toContain("src/a.ts");
});

test("New File starts at the top until a row or a file is chosen", async () => {
  const { render } = await mount();
  const named = async (seq: number): Promise<string | undefined> => {
    await render({ createSignal: { kind: "file", seq } });
    const path = paths().find((candidate) => candidate?.endsWith("untitled"));

    await send(rowField(), key("Escape"));

    return path;
  };

  expect(await named(1)).toBe("untitled");

  await render({ activePath: "src/a.ts" });
  expect(await named(2)).toBe("src/untitled");

  await send(row("docs/"), mouse("click", { detail: 1 }));
  expect(await named(3)).toBe("docs/untitled");
  expect(paths()).not.toContain("docs/untitled");
});

test("New File and New Folder are named in the row, which makes them where it is", async () => {
  const { fake, opened, render } = await mount({ props: { activePath: "src/a.ts" } });

  await render({ createSignal: { kind: "file", seq: 1 } });
  expect(rowField().value).toBe("untitled");
  await typeInRow("date.ts");
  expect(opened).toHaveBeenLastCalledWith("src/date.ts", { inSplit: false, preview: false });

  await render({ createSignal: { kind: "folder", seq: 2 } });
  expect(rowField().value).toBe("new-folder");
  await typeInRow("notes");

  expect(changes(fake)).toEqual([
    {
      method: "files.write",
      params: { folder: FOLDER, path: "src/date.ts", text: "", expect: "absent" },
    },
    { method: "files.mkdir", params: { folder: FOLDER, path: "src/notes" } },
  ]);
  expect(paths()).toEqual(expect.arrayContaining(["src/date.ts", "src/notes/"]));
});

test("F2 and a drop move rows as Update Imports on File Move says, ask in the explorer, and say what moved", async () => {
  const onRenamed = vi.fn<ExplorerProps["onRenamed"]>();
  const { fake } = await mount({
    answer: relocating(["lib"]),
    imports: "always",
    listing: { files: ["a.md", "docs/", "docs/notes.md", "lib/", "lib/x.ts", "z.ts"] },
    props: { onRenamed },
  });

  await send(row("z.ts"), mouse("click", { detail: 1 }));
  await send(row("z.ts"), key("F2"));
  await typeInRow("y.ts");
  await drag(["a.md", "lib/"], "docs/");
  expect(questions()).toEqual([
    `Move “lib” without checking what refers to it?Not checked: what refers to lib (${UNCHECKED}). Only what was checked is updated.CancelMove Anyway`,
  ]);
  await choose("Move Anyway");

  expect(changes(fake)).toEqual([
    { method: "code.relocate", params: { folder: FOLDER, path: "z.ts", to: "y.ts" } },
    { method: "code.relocate", params: { folder: FOLDER, path: "a.md", to: "docs/a.md" } },
    { method: "code.relocate", params: { folder: FOLDER, path: "lib", to: "docs/lib" } },
    {
      method: "code.relocate",
      params: { folder: FOLDER, path: "lib", to: "docs/lib", expect: "plan-lib", partial: true },
    },
  ]);
  expect(onRenamed.mock.calls).toEqual([
    ["z.ts", "y.ts"],
    ["a.md", "docs/a.md"],
    ["lib", "docs/lib"],
  ]);
  expect(paths()).toEqual(["docs/", "y.ts"]);
});

test("the menu on a selected row acts on the selection, and on another row only on that one", async () => {
  const { fake } = await mount({ listing: { files: ["a.ts", "b.ts", "c.ts"] } });

  await send(row("a.ts"), mouse("click", { detail: 1 }));
  await send(row("b.ts"), mouse("click", { detail: 1, metaKey: true }));
  await send(row("b.ts"), mouse("contextmenu", { button: 2 }));
  await choose("Delete 2 Items…");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Delete 2 items?Move “a.ts” and “b.ts” to the Trash?",
  );
  await choose("Delete");
  expect(changes(fake)).toEqual([
    { method: "files.remove", params: { folder: FOLDER, paths: ["a.ts", "b.ts"] } },
  ]);

  await send(row("c.ts"), mouse("contextmenu", { button: 2 }));
  expect(paths("[data-menu-open]")).toEqual(["c.ts"]);
  await choose("Delete…");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Delete c.ts?");
  expect(paths("[data-menu-open]")).toEqual([]);
});

test("⌘⌫ asks before it deletes the focused row", async () => {
  const { fake } = await mount();

  await send(row("z.ts"), mouse("click", { detail: 1 }));
  await send(row("z.ts"), key("Backspace", { metaKey: true }));
  expect(changes(fake)).toEqual([]);
  await choose("Delete");
  expect(changes(fake)).toEqual([
    { method: "files.remove", params: { folder: FOLDER, paths: ["z.ts"] } },
  ]);
});

test("the menu reveals a file in Finder, adds it to the chat and duplicates it under a free name", async () => {
  const revealInFolder = vi.fn(() => Promise.resolve());
  const received = vi.fn(() => document.body);
  const stop = receiveChatExcerpts(received);

  unmounts.push(stop);
  vi.stubGlobal("nyteShell", { ...getShellBridge(), platform: "darwin", revealInFolder });
  const { fake, opened } = await mount({ listing: { files: ["a.ts", "a copy.ts"] } });
  const menu = async (item: string): Promise<void> => {
    await send(row("a.ts"), mouse("contextmenu", { button: 2 }));
    await choose(item);
  };

  await menu("Reveal in Finder");
  expect(revealInFolder).toHaveBeenCalledWith(`${FOLDER}/a.ts`);

  await menu("Add File to Chat");
  expect(received).toHaveBeenCalledWith({
    reference: { kind: "file", file: expect.objectContaining({ path: `${FOLDER}/a.ts` }) },
  });

  await menu("Duplicate");
  expect(changes(fake)).toEqual([
    { method: "files.copy", params: { folder: FOLDER, from: "a.ts", to: "a copy 2.ts" } },
  ]);
  expect(opened).toHaveBeenLastCalledWith("a copy 2.ts", {
    inSplit: false,
    preview: true,
    focus: false,
  });
  expect(rowField().value).toBe("a copy 2.ts");
});

test("a file deleted from an ignored folder leaves the tree", async () => {
  let files = ["a.txt", "b.txt"];

  await mount({
    answer: (method, params) => {
      if (method === "files.remove") files = ["b.txt"];

      return method === "files.list" && params["folder"] === `${FOLDER}/dist`
        ? { files }
        : undefined;
    },
  });

  await send(row("dist/"), mouse("click", { detail: 1 }));
  expect(paths()).toContain("dist/a.txt");
  await send(row("dist/a.txt"), mouse("click", { detail: 1 }));
  await send(row("dist/a.txt"), key("Backspace", { metaKey: true }));
  await choose("Delete");
  expect(paths()).not.toContain("dist/a.txt");
  expect(paths()).toContain("dist/b.txt");
});

test("an empty folder offers New File, and a listing the server cut says so", async () => {
  await mount({ listing: {} });
  expect(document.body.textContent).toContain("This folder is empty.");
  await choose("New File");
  expect(document.querySelector("file-tree-container")?.shadowRoot?.activeElement).toBe(rowField());
  await send(rowField(), key("Escape"));

  await mount({ listing: { files: ["a.ts"], truncated: true } });
  expect(document.querySelector('[role="status"]')?.textContent).toContain(
    "too many files to list",
  );
});

test("a row says that its folder can't be read for as long as that is so", async () => {
  const later = [Promise.withResolvers<string[]>(), Promise.withResolvers<string[]>()];
  const files = async function* () {
    yield { cursor: "1", root: FOLDER, files: ["empty/"], unreadable: ["empty/"] };
    let from = 1;

    for (const next of later) {
      const unreadable = await next.promise;

      yield { cursor: String(from + 1), from: String(from), root: FOLDER, unreadable };
      from += 1;
    }
    await new Promise(() => undefined);
  };

  await mount({ files });
  expect(row("empty/").textContent).toContain("No access");
  later[0]?.resolve([]);
  await settle();
  expect(row("empty/").textContent).not.toContain("No access");
  later[1]?.resolve(["empty/"]);
  await settle();
  expect(row("empty/").textContent).toContain("No access");
});
