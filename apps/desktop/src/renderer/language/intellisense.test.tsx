// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { act } from "react";
import type { KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useIntellisense } from "./intellisense.ts";
import type { IntellisenseController } from "./intellisense.ts";
import { canRename } from "./intellisense-rename.ts";
import type { DefinitionTarget, LspPosition } from "./lsp.ts";

const LINE = "export const greet = 1;";

const NAME = { start: { line: 0, character: 13 }, end: { line: 0, character: 18 } };

interface Asked {
  readonly method: string;
  readonly params: { readonly new_name?: string };
  readonly signal: AbortSignal | undefined;
  readonly resolve: (value: unknown) => void;
  readonly reject: (cause: Error) => void;
}

let unmount = (): void => undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function editing(path = "src/greet.ts") {
  const asked: Asked[] = [];
  const went: DefinitionTarget[] = [];
  const applied: unknown[] = [];
  let caret: LspPosition = { line: 0, character: 15 };
  let version = 1;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls the editor makes, answered by the test
  const connection = {
    supports: () => true,
    call: (
      method: string,
      params: Asked["params"] & { readonly method?: string },
      options?: { readonly signal?: AbortSignal },
    ) => {
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      const signal = options?.signal;

      signal?.addEventListener("abort", () => reject(new Error("aborted")));
      asked.push({
        method: params.method ?? method,
        params,
        signal,
        resolve: (value) => resolve(method === "language.request" ? { result: value } : value),
        reject,
      });

      return promise;
    },
  } as unknown as Connection;
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the parts of the editor the popups read
  const editor = {
    getText: () => LINE,
    getViewState: () => ({ selections: [{ start: caret, end: caret, direction: 0 }] }),
    getEditState: () => ({
      document: {
        version,
        lineCount: 1,
        getLineText: () => LINE,
        normalizeEol: (text: string) => text,
        offsetAt: ({ line, character }: LspPosition) => line * 100 + character,
        positionAt: (offset: number) => ({ line: 0, character: offset }),
      },
    }),
    setSelections: () => undefined,
    getRangeRect: () => new DOMRect(10, 10, 10, 10),
    applyEdits: (edits: unknown) => applied.push(edits),
    focus: () => undefined,
  } as unknown as Editor<"file">;
  let held: IntellisenseController | undefined;
  const View = ({ active }: { readonly active: boolean }): null => {
    held = useIntellisense({
      connection,
      folder: "/repo",
      path,
      editor: () => editor,
      flushed: () => Promise.resolve(),
      onNavigate: (target) => went.push(target),
      active,
    });

    return null;
  };
  const root = createRoot(document.createElement("div"));
  const render = (active: boolean): void => act(() => root.render(<View active={active} />));

  render(true);
  unmount = () => act(() => root.unmount());
  const controller = (): IntellisenseController => {
    if (held === undefined) throw new Error("not rendered");

    return held;
  };
  const settle = (ms = 0): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));

  return {
    asked,
    went,
    applied,
    settle,
    leave: () => render(false),
    popup: () => controller().popupProps.popup,
    hints: () => controller().popupProps.signature?.help.signatures.map(({ label }) => label),
    suggested: () => controller().popupProps.completion?.ranked.map(({ item }) => item.label),
    says: () => {
      const popup = controller().popupProps.popup;

      return popup?.kind === "message" ? [popup.message, popup.detail] : popup?.kind;
    },
    answer: async (value: unknown): Promise<void> => {
      asked.at(-1)?.resolve(value);
      await settle();
    },
    fail: async (reason: string): Promise<void> => {
      asked.at(-1)?.reject(new Error(reason));
      await settle();
    },
    run: async (action: keyof IntellisenseController["actions"], wait = 0): Promise<void> => {
      act(() => void controller().actions[action]());
      await settle(wait);
    },
    rename: async (name: string): Promise<void> => {
      act(() => controller().popupProps.onSubmitRename(name));
      await settle();
    },
    accept: async (): Promise<void> => {
      act(() => controller().popupProps.onPickCompletion(0));
      await settle();
    },
    cancel: () => act(() => controller().popupProps.onCancelRename()),
    escape: () =>
      act(() => {
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the fields of a key press the editor reads
        controller().onKeyDown({
          key: "Escape",
          nativeEvent: { isComposing: false },
          preventDefault: () => undefined,
          stopPropagation: () => undefined,
        } as unknown as KeyboardEvent<HTMLElement>);
      }),
    type: (text: string) =>
      act(() => {
        version += 1;
        controller().onEditChange([
          {
            start: caret.character,
            end: caret.character,
            range: { start: caret, end: caret },
            text,
          },
        ]);
      }),
    move: (character: number) =>
      act(() => {
        caret = { line: 0, character };
        controller().onSelectionChange();
      }),
  };
}

test("closing the field of a rename that runs stops the rename", async () => {
  const view = editing();

  await view.run("startRename");
  await view.answer({ range: NAME, placeholder: "greet" });
  await view.rename("salute");
  expect(view.popup()).toMatchObject({ kind: "rename", busy: true });
  expect(view.asked.at(-1)).toMatchObject({ method: "code.rename" });
  expect(view.asked.at(-1)?.signal?.aborted).toBe(false);

  view.cancel();
  await view.settle();
  expect(view.asked.at(-1)?.signal?.aborted).toBe(true);
  expect(view.popup()).toBeUndefined();
});

test("a name the language can't have is refused in the field, which stays open", async () => {
  const view = editing();

  await view.run("startRename");
  await view.answer({ range: NAME, placeholder: "greet" });
  await view.rename("go/add.go");
  expect(view.popup()).toMatchObject({
    kind: "rename",
    busy: false,
    problem: "“go/add.go” can’t be a name here.",
  });
  expect(view.asked.map(({ method }) => method)).toEqual(["textDocument/prepareRename"]);

  await view.rename("salute");
  expect(view.asked.at(-1)?.params.new_name).toBe("salute");
  expect(view.popup()).toMatchObject({ kind: "rename", busy: true, problem: undefined });
});

test.each([
  ["a.ts", "greet", "my names", false],
  ["a.tsx", "greet", "9lives", false],
  ["a.ts", "greet", "$größe", true],
  ["a.ts", "#secret", "#hidden", true],
  ["a.ts", "./greet", "./other file", true],
  ["a.py", "greet", "$greet", false],
  ["a.go", "greet", "my names", true],
])("in %s %s may become %s: %s", (path, from, to, may) => {
  expect(canRename(path, from, to)).toBe(may);
});

test("typing or moving the caret drops a lookup, whose late answer then goes nowhere", async () => {
  const view = editing();
  const found = { uri: "file:///repo/src/other.ts", range: NAME };

  await view.run("goToDefinition", 400);
  expect(view.says()).toEqual(["Resolving definition…", undefined]);
  view.type("x");
  await view.answer(found);
  expect([view.says(), view.went]).toEqual([undefined, []]);

  await view.run("goToDefinition");
  view.move(3);
  await view.answer(found);
  expect(view.went).toEqual([]);

  await view.run("goToDefinition");
  await view.answer(found);
  expect(view.went).toMatchObject([{ path: "src/other.ts", line: 1, column: 14 }]);
});

test("suggestions asked for by hand say that they are looked for, and why there are none", async () => {
  const view = editing();

  await view.run("triggerCompletion", 400);
  expect(view.says()).toEqual(["Finding suggestions…", undefined]);
  await view.fail("a.py needs a language server that isn't installed");
  expect(view.says()).toEqual([
    "Couldn’t find suggestions",
    "a.py needs a language server that isn't installed",
  ]);

  await view.run("triggerCompletion", 400);
  view.escape();
  expect(view.says()).toBeUndefined();
  expect(view.asked.at(-1)?.signal?.aborted).toBe(true);
});

test("asking for suggestions leaves the parameter hints open", async () => {
  const view = editing();

  await view.run("triggerParameterHints");
  await view.answer({ signatures: [{ label: "greet(name: string)" }] });
  expect(view.hints()).toEqual(["greet(name: string)"]);

  await view.run("triggerCompletion");
  await view.answer([{ label: "greeting" }]);
  expect(view.suggested()).toEqual(["greeting"]);
  expect(view.hints()).toEqual(["greet(name: string)"]);
});

test("formatting says that it waits, that nothing changed, and that typing dropped it", async () => {
  const view = editing();

  await view.run("formatDocument", 400);
  expect(view.says()).toEqual(["Formatting…", undefined]);
  await view.answer([]);
  expect(view.says()).toEqual(["Already formatted", undefined]);

  await view.run("formatDocument", 400);
  view.type("x");
  expect(view.says()).toEqual(["Formatting…", undefined]);
  await view.answer([{ range: NAME, newText: "hello" }]);
  expect(view.says()).toEqual(["Not formatted", "The text changed before the answer came."]);
  expect(view.applied).toEqual([]);

  await view.run("formatDocument");
  await view.answer([{ range: NAME, newText: "hello" }]);
  expect(view.applied).toEqual([[{ range: NAME, newText: "hello" }]]);
  expect(view.says()).toBeUndefined();
});

test("organizing imports applies the server's action as a quick fix is applied, and says when there is none", async () => {
  const view = editing();
  const edit = {
    documentChanges: [
      {
        textDocument: { uri: "file:///repo/src/greet.ts", version: 4 },
        edits: [{ range: NAME, newText: "hello" }],
      },
    ],
  };

  await view.run("organizeImports", 400);
  expect(view.says()).toEqual(["Organizing imports…", undefined]);
  expect(view.asked.at(-1)).toMatchObject({
    method: "textDocument/codeAction",
    params: { params: { context: { only: ["source.organizeImports"] } } },
  });
  await view.answer([]);
  expect(view.says()).toEqual([
    "Nothing to organize",
    "The language server offers no change to the imports.",
  ]);

  await view.run("organizeImports");
  await view.answer([{ title: "Organize Imports", kind: "source.organizeImports.ts", data: 1 }]);
  expect(view.asked.at(-1)).toMatchObject({
    method: "codeAction/resolve",
    params: { params: { data: 1 } },
  });
  await view.answer({ title: "Organize Imports", kind: "source.organizeImports.ts", edit });
  expect(view.asked.at(-1)).toMatchObject({ method: "language.apply", params: { edit } });
  await view.answer(null);
  expect(view.says()).toBeUndefined();
});

test("a file that goes behind another closes its popup and stops what it looks up", async () => {
  const view = editing();

  await view.run("findReferences");
  await view.answer([{ uri: "file:///repo/src/other.ts", range: NAME }]);
  expect(view.says()).toBe("locations");
  const search = view.asked.find(({ method }) => method === "code.references");

  view.leave();
  expect(view.says()).toBeUndefined();
  expect(search?.signal?.aborted).toBe(true);
});

test("a suggestion that was resolved for one place is not applied at another", async () => {
  const view = editing();
  const item = { label: "greeting" };
  const earlier = { start: { line: 10, character: 0 }, end: { line: 10, character: 2 } };

  await view.run("triggerCompletion");
  await view.answer([item]);
  expect(view.asked.at(-1)?.method).toBe("completionItem/resolve");
  await view.answer({ ...item, detail: "x", textEdit: { range: earlier, newText: "greeting" } });

  await view.run("triggerCompletion");
  await view.answer([item]);
  await view.accept();
  await view.answer(null);
  expect(view.applied).toEqual([
    [
      {
        range: { start: { line: 0, character: 13 }, end: { line: 0, character: 15 } },
        newText: "greeting",
      },
    ],
  ]);
});
