import { Editor } from "@nyte-ai/ui/diffs/edit";
import type { EditorOptions, EditorType, Marker } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { EDITOR_KEYMAP } from "./editor-keymap.ts";
import { indentUnit } from "./indentation.ts";

export function createEditor<EType extends EditorType>(
  editorType: EType,
  options: EditorOptions<EType, undefined, undefined>,
  editStateKey?: string,
): Editor<EType> {
  return new Editor(editorType, options, editStateKey);
}

export function fileEditor(
  viewer: CodeViewHandle<undefined, undefined> | null,
  path: string,
): Editor<"file"> | undefined {
  const found = viewer?.getEditor(path);

  return found instanceof Editor && found.type === "file" ? found : undefined;
}

/** Pierre throws on markers before the editor has a text document; callers apply them again on attach. */
export function showMarkers(editor: Editor | undefined, markers: Marker[]): void {
  if (editor?.getEditState() === undefined) return;
  // oxlint-disable-next-line eslint/no-restricted-properties -- the one guarded call
  editor.setMarkers(markers);
}

export function fileEditorOptions(path: string, text: string) {
  return {
    historyMaxEntries: 200,
    addCaretGesture: "alt-shift-click",
    indentUnit: indentUnit(path, text),
    autoClosePairs: true,
    keymap: EDITOR_KEYMAP,
  } as const;
}

export function adoptSheet(host: Element, sheet: CSSStyleSheet): void {
  const root = host.shadowRoot;

  if (root === null || root.adoptedStyleSheets.includes(sheet)) return;
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

export function latestValue<Value>(initial: Value) {
  let value = initial;

  return {
    get: (): Value => value,
    set: (next: Value): void => {
      value = next;
    },
  };
}
