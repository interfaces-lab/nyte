import { Editor } from "@nyte-ai/ui/diffs/edit";
import type { EditorOptions, EditorSelection, EditorType } from "@nyte-ai/ui/diffs/edit";
import { CodeView, EditProvider } from "@nyte-ai/ui/diffs/react";
import type { CodeViewItem, CodeViewReactOptions } from "@nyte-ai/ui/diffs/react";
import { createRoot } from "react-dom/client";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const LINES = ["const view = <p>x</p>;", "abcdefg = 1;", "ab", "abcdefg = 2;"] as const;
const KEYS = {
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
} as const;

function press(key: keyof typeof KEYS, modifiers = 0): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener("renderer-key-pressed", done);
      resolve();
    };

    document.addEventListener("renderer-key-pressed", done);
    window.rendererKey(JSON.stringify({ key, ...KEYS[key], modifiers }));
  });
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until<Value>(read: () => Value | undefined | null | false): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }

  throw new Error(window.fixtureFailure ?? "Timed out waiting for editor");
}

function findFirstLine(scope: Document | ShadowRoot = document): HTMLElement | null {
  for (const element of scope.querySelectorAll("*")) {
    const inner = element.shadowRoot;

    if (inner === null) continue;
    const hit = inner.querySelector<HTMLElement>('[data-line="1"]') ?? findFirstLine(inner);

    if (hit !== null) return hit;
  }

  return null;
}

function snapshot(selection: EditorSelection) {
  return {
    start: { ...selection.start },
    end: { ...selection.end },
    direction: selection.direction,
  };
}

function readSelection(editor: Editor) {
  const selection = editor.getViewState().selections?.at(-1);

  if (selection === undefined) throw new Error("Expected an active selection");

  return snapshot(selection);
}

function readCaret(editor: Editor) {
  const selection = readSelection(editor);

  return selection.direction === -1 ? selection.start : selection.end;
}

function placeCaret(editor: Editor, line: number, character: number): void {
  const pos = { line, character };

  editor.setSelections([{ start: pos, end: pos, direction: "none" }]);
  editor.focus({ preventScroll: true });
}

async function walkDownTo(editor: Editor, targetLine: number) {
  const steps: { readonly line: number; readonly character: number }[] = [];

  for (let step = 0; step < 10; step += 1) {
    await press("ArrowDown");
    const caret = readCaret(editor);

    steps.push(caret);
    if (caret.line >= targetLine) break;
  }

  return steps;
}

export async function run(): Promise<string> {
  const host = document.createElement("div");

  host.style.cssText = "width:104px;height:300px;font-family:monospace;font-size:13px;";
  document.body.append(host);
  const root = createRoot(host);

  let attached: Editor | undefined;
  const publishedOverflows: ReturnType<typeof snapshot>[] = [];
  const items: readonly CodeViewItem<undefined>[] = [
    {
      id: "view.tsx",
      type: "file",
      edit: true,
      file: { name: "view.tsx", contents: `${LINES.join("\n")}\n`, cacheKey: "view.tsx@1" },
    },
  ];
  const options: CodeViewReactOptions<undefined, undefined> = {
    disableFileHeader: true,
    overflow: "wrap",
  };
  const editorOptions: Omit<EditorOptions<EditorType, undefined, undefined>, "onChange"> = {
    onAttach: (editor) => {
      attached = editor;
    },
    onSelectionChange: (selections) => {
      for (const selection of selections) {
        const startLimit = LINES[selection.start.line]?.length ?? 0;
        const endLimit = LINES[selection.end.line]?.length ?? 0;

        if (selection.start.character > startLimit || selection.end.character > endLimit) {
          publishedOverflows.push(snapshot(selection));
        }
      }
    },
  };

  try {
    root.render(
      <EditProvider createEditor={(editorType, opts, key) => new Editor(editorType, opts, key)}>
        <CodeView initialItems={items} editorOptions={editorOptions} options={options} />
      </EditProvider>,
    );

    const editor = await until(() => attached);
    const firstLine = await until(findFirstLine);

    await nextFrame();
    await nextFrame();

    const lineHeight = Number.parseFloat(getComputedStyle(firstLine).lineHeight) || 20;
    const visualRowsLine0 = Math.round(firstLine.getBoundingClientRect().height / lineHeight);

    placeCaret(editor, 0, 5);
    const downFromRow0 = await walkDownTo(editor, 1);

    await press("ArrowUp");
    const backToLastWrappedRow = readCaret(editor);

    await press("ArrowUp");
    const backToRowAbove = readCaret(editor);

    const rowAboveLast = downFromRow0.at(-3);

    if (rowAboveLast === undefined) throw new Error("Expected at least 3 rows on line 0");

    placeCaret(editor, 0, rowAboveLast.character);
    await press("ArrowDown", 8);
    const shiftDownToLastRow = readSelection(editor);

    await press("ArrowDown", 8);
    const shiftDownToLine1 = readSelection(editor);

    placeCaret(editor, 0, rowAboveLast.character);
    await press("ArrowDown");
    await press("ArrowDown", 8);
    const shiftFromClampedLastRow = readSelection(editor);

    placeCaret(editor, 1, 5);
    const acrossShortLine2 = await walkDownTo(editor, 3);

    return JSON.stringify({
      wrapped: visualRowsLine0 >= 3 && downFromRow0.length >= 3,
      publishedOverflows,
      allWithinLine: [...downFromRow0, ...acrossShortLine2].every(
        (pos) => pos.character <= (LINES[pos.line]?.length ?? 0),
      ),
      lastWrappedRow: downFromRow0.at(-2),
      landedLine1: downFromRow0.at(-1),
      backToLastWrappedRow,
      returnedToRowAbove:
        backToRowAbove.line === rowAboveLast.line &&
        backToRowAbove.character === rowAboveLast.character,
      shiftDownToLastRow: {
        anchorKept:
          shiftDownToLastRow.start.line === rowAboveLast.line &&
          shiftDownToLastRow.start.character === rowAboveLast.character,
        end: shiftDownToLastRow.end,
        direction: shiftDownToLastRow.direction,
      },
      shiftDownToLine1: {
        anchorKept:
          shiftDownToLine1.start.line === rowAboveLast.line &&
          shiftDownToLine1.start.character === rowAboveLast.character,
        end: shiftDownToLine1.end,
        direction: shiftDownToLine1.direction,
      },
      shiftFromClampedLastRow,
      shortLine2: acrossShortLine2.find((pos) => pos.line === 2),
      restoredLine3: acrossShortLine2.at(-1),
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
