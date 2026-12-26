// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { ServerError } from "@nyte-ai/sdk/server";
import type { CallOptions, Events, Params, Stream } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

function rows(): HTMLElement[] {
  const tree = document.querySelector("file-tree-container")?.shadowRoot;

  return [...(tree?.querySelectorAll<HTMLElement>('[data-type="item"]') ?? [])];
}

function paths(marked?: string): (string | undefined)[] {
  return rows()
    .filter((row) => marked === undefined || row.matches(marked))
    .map((row) => row.dataset["itemPath"]);
}

function row(path: string): HTMLElement {
  const found = rows().find((candidate) => candidate.dataset["itemPath"] === path);

  if (found === undefined) throw new Error(`No row for ${path}`);

  return found;
}

function retarget(event: Event, target: HTMLElement): Event {
  const root = target.getRootNode();

  if (!(root instanceof ShadowRoot)) return event;

  return Object.defineProperty(event, "target", {
    get: () =>
      event.currentTarget instanceof Node && event.currentTarget.getRootNode() === root
        ? target
        : root.host,
  });
}

async function send(target: HTMLElement, ...events: readonly Event[]): Promise<void> {
  for (const event of events) act(() => void target.dispatchEvent(retarget(event, target)));
  await settle();
}

function mouse(type: string, init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, ...init });
}

function key(name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...init,
  });
}

function doubleClick(init: MouseEventInit = {}): Event[] {
  return [
    mouse("click", { ...init, detail: 1 }),
    mouse("click", { ...init, detail: 2 }),
    mouse("dblclick", { ...init, detail: 2 }),
  ];
}

async function choose(text: string): Promise<void> {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find(
    (candidate) => candidate.textContent.replace("⌘⌫", "").trim() === text,
  );

  if (item === undefined) throw new Error(`Nothing reads ${text}`);
  await send(item, mouse("click", { detail: 1 }));
}

function field(label: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);

  if (found === null) throw new Error(`No field ${label}`);

  return found;
}

async function submit(label: string, text: string): Promise<void> {
  const input = field(label);

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await send(input, key("Enter"));
}

function changes(fake: Fake): Fake["calls"] {
  return fake.calls.filter((call) =>
    ["files.write", "files.mkdir", "files.remove", "files.copy"].includes(call.method),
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
  const place = (): string | undefined => document.querySelector("span[title]")?.textContent;

  await render({ createSignal: { kind: "file", seq: 1 } });
  expect(place()).toBeUndefined();

  await render({ activePath: "src/a.ts", createSignal: { kind: "file", seq: 2 } });
  await render({ createSignal: { kind: "file", seq: 3 } });
  expect(place()).toBe("src/");

  await send(row("docs/"), mouse("click", { detail: 1 }));
  await render({ createSignal: { kind: "file", seq: 4 } });
  expect(place()).toBe("docs/");
});

test("a typed path is tidied, a slash at its end makes a folder, and one that leads out is refused", async () => {
  const { fake, opened, render } = await mount({ props: { activePath: "src/a.ts" } });

  await render({ createSignal: { kind: "file", seq: 1 } });
  await submit("New file path", ".././/date.ts");
  expect(opened).toHaveBeenLastCalledWith("date.ts", { inSplit: false, preview: false });

  await render({ createSignal: { kind: "file", seq: 2 } });
  await submit("New file path", "notes/");

  await render({ createSignal: { kind: "file", seq: 3 } });
  await submit("New file path", "../../out.ts");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Enter a path inside this folder.",
  );
  expect(changes(fake)).toEqual([
    {
      method: "files.write",
      params: { folder: FOLDER, path: "date.ts", text: "", expect: "absent" },
    },
    { method: "files.mkdir", params: { folder: FOLDER, path: "src/notes" } },
  ]);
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

const BROKEN = "exit status 3: no runtime here";

const unstarted = (method: string, params: Record<string, unknown>): unknown => {
  switch (method) {
    case "language.status":
      return {
        servers: String(params["path"]).endsWith(".ts")
          ? [{ name: "typescript", root: FOLDER, state: "failed", message: BROKEN }]
          : [],
      };
    case "language.tokens":
    case "language.move":
      return new ServerError("internal", `nothing was moved: typescript failed: ${BROKEN}`);
    default:
      return undefined;
  }
};

function moves(fake: Fake): Fake["calls"] {
  return fake.calls.filter((call) => ["files.move", "language.move"].includes(call.method));
}

function question(): string | null | undefined {
  return document.querySelector('[role="alertdialog"]:not([data-ending-style])')?.textContent;
}

test("a file whose language server can't start is renamed without its imports once the owner says so", async () => {
  const onRenamed = vi.fn<ExplorerProps["onRenamed"]>();
  const { fake } = await mount({ answer: unstarted, props: { onRenamed } });

  await send(row("z.ts"), mouse("click", { detail: 1 }));
  await send(row("z.ts"), key("F2"));
  await submit("New name", "y.ts");
  expect(question()).toContain("Move “z.ts” without updating imports?");
  expect(question()).toContain(
    `Imports of “z.ts” can’t be updated, because the language server can’t start. typescript: ${BROKEN}`,
  );
  expect(moves(fake)).toEqual([]);

  await choose("Cancel");
  expect(moves(fake)).toEqual([]);
  expect(field("New name").value).toBe("y.ts");
  expect(field("New name").readOnly).toBe(false);

  await submit("New name", "y.ts");
  await choose("Move Without Updating Imports");
  expect(moves(fake)).toEqual([
    { method: "files.move", params: { folder: FOLDER, from: "z.ts", to: "y.ts" } },
  ]);
  expect(onRenamed.mock.calls).toEqual([["z.ts", "y.ts"]]);
});

test("a drag asks before any of its files moves, and puts them all back when it is canceled", async () => {
  const listing = { files: ["a.md", "docs/", "docs/notes.md", "z.ts"], ignored: [] };
  const { fake } = await mount({ answer: unstarted, listing });
  const drop = async (): Promise<void> => {
    await send(row("a.md"), mouse("click", { detail: 1 }));
    await send(row("z.ts"), mouse("click", { detail: 1, metaKey: true }));
    await send(row("z.ts"), mouse("dragstart"));
    const target = row("docs/");
    const tree = target.getRootNode();

    Object.assign(tree, { elementFromPoint: () => target });
    await send(target, mouse("dragover"), mouse("drop"));
    act(() => void window.dispatchEvent(new Event("dragend")));
    await settle();
  };

  await drop();
  expect(question()).toContain("Move 2 items without updating imports?");
  expect(question()).toContain("Imports of “z.ts” can’t be updated");
  expect(moves(fake)).toEqual([]);

  await choose("Cancel");
  expect(moves(fake)).toEqual([]);
  expect(paths()).toEqual(expect.arrayContaining(["a.md", "docs/", "z.ts"]));

  await drop();
  await choose("Move Without Updating Imports");
  expect(moves(fake)).toEqual([
    { method: "files.move", params: { folder: FOLDER, from: "a.md", to: "docs/a.md" } },
    { method: "files.move", params: { folder: FOLDER, from: "z.ts", to: "docs/z.ts" } },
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
  expect(field("New name").value).toBe("a copy 2.ts");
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
  expect(document.activeElement).toBe(field("New file path"));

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
