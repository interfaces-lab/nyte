// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { ServerError } from "@nyte-ai/sdk/server";
import type { CodeAnswer } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { FileTree } from "@nyte-ai/ui/trees";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { choose, dontAskAgain, questions } from "../../../test/file-tree.ts";
import { FOLDER, fakeConnection, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import type { Fake } from "../screens/chat-screen-kit.tsx";
import { createRelocateQuestion, RelocateDialog, relocateRows } from "./relocate-entries.tsx";
import type { Gesture, Moved, RelocateQuestion, UpdateImports } from "./relocate-entries.tsx";

const unmounts: (() => void)[] = [];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  toast.close();
  document.body.innerHTML = "";
});

type Imports = Readonly<Record<string, readonly string[]>>;

interface Served {
  readonly imports?: Imports;
  readonly unchecked?: readonly string[];
  readonly refused?: readonly string[];
}

function server({
  imports = {},
  unchecked = [],
  refused = [],
}: Served): (method: string, params: Record<string, unknown>) => unknown {
  const versions = new Map<string, number>();
  const covered = (path: string): readonly string[] => [
    path,
    ...Object.keys(imports).filter((file) => imports[file]?.includes(path)),
  ];
  const planned = (path: string): string =>
    covered(path)
      .map((file) => `${file}@${String(versions.get(file) ?? 0)}`)
      .join(" ");

  return (method, params) => {
    if (method !== "code.relocate") return undefined;
    const path = String(params["path"]);
    const id = planned(path);

    if (refused.includes(path)) {
      return new ServerError("conflict", `${String(params["to"])} is there already`);
    }
    if (params["expect"] !== undefined && params["expect"] !== id) {
      return new ServerError(
        "conflict",
        `the edit is no longer the one planned: it is now ${id}; nothing was changed`,
      );
    }
    const answer: CodeAnswer = unchecked.includes(path)
      ? { state: "partial", unchecked: [{ what: `what refers to ${path}`, why: "failed" }] }
      : { state: "complete" };
    const applied =
      params["plan"] !== true && (answer.state === "complete" || params["partial"] === true);

    if (applied) {
      for (const file of covered(path)) versions.set(file, (versions.get(file) ?? 0) + 1);
    }

    return {
      changes: covered(path).map((file) =>
        file === path
          ? { path: String(params["to"]), from: path, operation: "move", edits: 1 }
          : { path: file, edits: 1 },
      ),
      applied,
      id,
      answer,
    };
  };
}

const PATHS = ["src/a.ts", "src/b.ts", "main.ts", "lib/"];

const RENAME: Gesture = {
  kind: "rename",
  event: { sourcePath: "src/a.ts", destinationPath: "src/c.ts", isFolder: false },
};

const DRAG: Gesture = {
  kind: "drag",
  rows: [
    { path: "src/a.ts", to: "lib/a.ts" },
    { path: "src/b.ts", to: "lib/b.ts" },
    { path: "main.ts", to: "lib/main.ts" },
  ],
};

async function move(
  imports: UpdateImports,
  served: Served,
  gesture: Gesture,
): Promise<{
  readonly fake: Fake;
  readonly model: FileTree;
  readonly done: Promise<readonly Moved[]>;
}> {
  const model = new FileTree({ paths: PATHS, initialExpansion: "open" });
  const fake = fakeConnection({ snapshot: snapshot(), answer: server(served) });
  const question = createRelocateQuestion();
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  act(() => root.render(createElement(RelocateDialog, { question })));
  unmounts.push(() => act(() => root.unmount()));
  const rows =
    gesture.kind === "rename"
      ? [{ path: gesture.event.sourcePath, to: gesture.event.destinationPath }]
      : gesture.rows;

  for (const row of rows) model.move(row.path, row.to);
  const done = relocateRows(
    model,
    question,
    { connection: fake.connection, folder: FOLDER, imports },
    gesture,
  );

  await settle();

  return { fake, model, done };
}

function moves(fake: Fake): Fake["calls"] {
  return fake.calls.filter((call) =>
    ["code.relocate", "files.move", "settings.set"].includes(call.method),
  );
}

function relocate(path: string, to: string, more: Record<string, unknown> = {}): Fake["calls"][0] {
  return { method: "code.relocate", params: { folder: FOLDER, path, to, ...more } };
}

const MOVE_ONLY = {
  method: "files.move",
  params: { folder: FOLDER, from: "src/a.ts", to: "src/c.ts" },
};

const RENAMED = [{ from: "src/a.ts", to: "src/c.ts" }];

const MAIN_IMPORTS_A: Imports = { "main.ts": ["src/a.ts"] };

test.each([
  { imports: "always", made: [relocate("src/a.ts", "src/c.ts")] },
  { imports: "never", made: [MOVE_ONLY] },
] as const)("set to $imports, a rename is one call and asks nothing", async ({ imports, made }) => {
  const { fake, model, done } = await move(imports, { imports: MAIN_IMPORTS_A }, RENAME);

  expect(questions()).toEqual([]);
  expect(await done).toEqual(RENAMED);
  expect(moves(fake)).toEqual(made);
  expect(model.getItem("src/c.ts")).not.toBeNull();
});

const PLANNED = relocate("src/a.ts", "src/c.ts", { plan: true });

test("set to ask, a rename that changes no other file is made as planned without asking", async () => {
  const { fake, done } = await move("ask", {}, RENAME);

  expect(questions()).toEqual([]);
  expect(await done).toEqual(RENAMED);
  expect(moves(fake)).toEqual([
    PLANNED,
    relocate("src/a.ts", "src/c.ts", { expect: "src/a.ts@0" }),
  ]);
});

const UPDATED = relocate("src/a.ts", "src/c.ts", { expect: "src/a.ts@0 main.ts@0" });

function saved(value: UpdateImports): Fake["calls"][0] {
  return { method: "settings.set", params: { id: "editor.update_imports", value } };
}

test.each([
  { choice: "Update Imports", remember: false, made: [UPDATED], moved: RENAMED },
  { choice: "Rename Only", remember: false, made: [MOVE_ONLY], moved: RENAMED },
  { choice: "Update Imports", remember: true, made: [saved("always"), UPDATED], moved: RENAMED },
  { choice: "Rename Only", remember: true, made: [saved("never"), MOVE_ONLY], moved: RENAMED },
  { choice: "Cancel", remember: false, made: [], moved: [] },
])(
  "set to ask, a rename that changes another file asks once, and $choice (Don't ask again: $remember) does what it says",
  async ({ choice, remember, made, moved }) => {
    const { fake, model, done } = await move("ask", { imports: MAIN_IMPORTS_A }, RENAME);

    expect(questions()).toEqual([
      "Update imports for “a.ts”?1 file refers to it.Don't ask againCancelRename OnlyUpdate Imports",
    ]);
    if (remember) await dontAskAgain();
    await choose(choice);

    expect(await done).toEqual(moved);
    expect(moves(fake)).toEqual([PLANNED, ...made]);
    expect(model.getItem(moved.length > 0 ? "src/c.ts" : "src/a.ts")).not.toBeNull();
  },
);

const UNCHECKED_RENAME =
  "Rename “a.ts” without checking what refers to it?Not checked: what refers to src/a.ts (failed). Only what was checked is updated.CancelRename Anyway";

test.each([
  {
    imports: MAIN_IMPORTS_A,
    asked:
      "Update imports for “a.ts”?1 file refers to it. Not checked: what refers to src/a.ts (failed). Imports are updated only where checked.Don't ask againCancelRename OnlyUpdate Imports",
    choice: "Update Imports",
    made: [relocate("src/a.ts", "src/c.ts", { expect: "src/a.ts@0 main.ts@0", partial: true })],
    moved: RENAMED,
  },
  {
    imports: {},
    asked: UNCHECKED_RENAME,
    choice: "Rename Anyway",
    made: [relocate("src/a.ts", "src/c.ts", { expect: "src/a.ts@0", partial: true })],
    moved: RENAMED,
  },
  {
    imports: {},
    asked: UNCHECKED_RENAME,
    choice: "Cancel",
    made: [],
    moved: [],
  },
])(
  "a plan the server could not check in full is asked about in the one question, which names the gaps, and $choice does what it says",
  async ({ imports, asked, choice, made, moved }) => {
    const { fake, model, done } = await move("ask", { imports, unchecked: ["src/a.ts"] }, RENAME);

    expect(questions()).toEqual([asked]);
    await choose(choice);

    expect(await done).toEqual(moved);
    expect(moves(fake)).toEqual([PLANNED, ...made]);
    expect(model.getItem(moved.length > 0 ? "src/c.ts" : "src/a.ts")).not.toBeNull();
  },
);

test("set to always, a drag asks once about the moves the server could not check, and makes them on confirm", async () => {
  const { fake, done } = await move("always", { unchecked: ["src/a.ts", "src/b.ts"] }, DRAG);

  expect(questions()).toEqual([
    "Move 2 items without checking what refers to them?Not checked: what refers to src/a.ts (failed); what refers to src/b.ts (failed). Only what was checked is updated.CancelMove Anyway",
  ]);
  await choose("Move Anyway");

  expect(await done).toEqual([
    { from: "src/a.ts", to: "lib/a.ts" },
    { from: "src/b.ts", to: "lib/b.ts" },
    { from: "main.ts", to: "lib/main.ts" },
  ]);
  expect(moves(fake)).toEqual([
    relocate("src/a.ts", "lib/a.ts"),
    relocate("src/b.ts", "lib/b.ts"),
    relocate("main.ts", "lib/main.ts"),
    relocate("src/a.ts", "lib/a.ts", { expect: "src/a.ts@0", partial: true }),
    relocate("src/b.ts", "lib/b.ts", { expect: "src/b.ts@0", partial: true }),
  ]);
});

test("a move the server refuses is shown, and it and the rows after it go back", async () => {
  const add = vi.spyOn(toast, "add");
  const { fake, model, done } = await move("always", { refused: ["src/b.ts"] }, DRAG);

  expect(await done).toEqual([{ from: "src/a.ts", to: "lib/a.ts" }]);
  expect(add).toHaveBeenCalledWith({
    type: "error",
    title: "Couldn't move 2 items",
    description: "lib/b.ts is there already",
  });
  expect(moves(fake)).toEqual([relocate("src/a.ts", "lib/a.ts"), relocate("src/b.ts", "lib/b.ts")]);
  expect(["lib/a.ts", "src/b.ts", "main.ts"].map((path) => model.getItem(path) !== null)).toEqual([
    true,
    true,
    true,
  ]);
});

test("a row a listing put back while the question was open stays where the listing put it", async () => {
  const listed = ["src/a.ts", "lib/b.ts", "docs/"];
  const model = new FileTree({ paths: listed, initialExpansion: "open" });
  const { connection } = fakeConnection({
    snapshot: snapshot(),
    answer: server({ unchecked: ["src/a.ts", "lib/b.ts"] }),
  });
  const question: RelocateQuestion = {
    ...createRelocateQuestion(),
    ask: async () => {
      model.resetPaths(listed);

      return { kind: "cancel" };
    },
  };

  model.move("src/a.ts", "docs/");
  model.move("lib/b.ts", "docs/");

  const moved = await relocateRows(
    model,
    question,
    { connection, folder: FOLDER, imports: "always" },
    {
      kind: "drag",
      rows: [
        { path: "src/a.ts", to: "docs/a.ts" },
        { path: "lib/b.ts", to: "docs/b.ts" },
      ],
    },
  );

  expect(moved).toEqual([]);
  expect(model.getItem("src/a.ts")).not.toBeNull();
  expect(model.getItem("lib/b.ts")).not.toBeNull();
  expect(model.getItem("docs/a.ts")).toBeNull();
});

const SHARED: Imports = { "main.ts": ["src/a.ts", "src/b.ts"] };

const EACH_OTHER: Imports = { "src/a.ts": ["src/b.ts"], "src/b.ts": ["src/a.ts"] };

test.each([
  { case: "share an importer", imports: SHARED, unchecked: [] },
  { case: "import each other", imports: EACH_OTHER, unchecked: [] },
  {
    case: "share an importer, and the server could not check them",
    imports: SHARED,
    unchecked: ["src/a.ts", "src/b.ts"],
  },
])(
  "a drag of two files that $case asks once, and Update Imports moves both",
  async ({ imports, unchecked }) => {
    const model = new FileTree({ paths: PATHS, initialExpansion: "open" });
    const fake = fakeConnection({ snapshot: snapshot(), answer: server({ imports, unchecked }) });
    const add = vi.spyOn(toast, "add");
    const asked: string[] = [];
    const question: RelocateQuestion = {
      ...createRelocateQuestion(),
      ask: async (next) => {
        asked.push(next.kind);

        return { kind: "relocate", remember: false };
      },
    };
    const partial = unchecked.length === 0 ? {} : { partial: true };

    model.move("src/a.ts", "lib/");
    model.move("src/b.ts", "lib/");

    const moved = await relocateRows(
      model,
      question,
      { connection: fake.connection, folder: FOLDER, imports: "ask" },
      {
        kind: "drag",
        rows: [
          { path: "src/a.ts", to: "lib/a.ts" },
          { path: "src/b.ts", to: "lib/b.ts" },
        ],
      },
    );

    expect(add).not.toHaveBeenCalled();
    expect(asked).toEqual(["imports"]);
    expect(fake.calls.map(({ params }) => params)).toEqual([
      { folder: FOLDER, path: "src/a.ts", to: "lib/a.ts", plan: true },
      { folder: FOLDER, path: "src/b.ts", to: "lib/b.ts", plan: true },
      { folder: FOLDER, path: "src/a.ts", to: "lib/a.ts", expect: expect.any(String), ...partial },
      { folder: FOLDER, path: "src/b.ts", to: "lib/b.ts", ...partial },
    ]);
    expect(moved).toEqual([
      { from: "src/a.ts", to: "lib/a.ts" },
      { from: "src/b.ts", to: "lib/b.ts" },
    ]);
    expect(model.getItem("lib/a.ts")).not.toBeNull();
    expect(model.getItem("lib/b.ts")).not.toBeNull();
  },
);
