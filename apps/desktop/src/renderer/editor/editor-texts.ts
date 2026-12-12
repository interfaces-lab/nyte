import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import type { FileBuffer } from "./file-document.ts";

const SETTLE_MS = 250;

const texts = new Map<string, string>();

const listeners = listenerSet();

function textKey(view: WorkbenchViewKey, path: string): string {
  return `${view}\n${path}`;
}

/**
 * The open text files' contents once typing pauses, for what the Editor shows beside a file: its
 * outline and the palette's symbols and lines. The old app read them from its document queries;
 * here each text editor hands its buffer in while it holds the file.
 */
export const editorTexts = {
  attach(view: WorkbenchViewKey, path: string, buffer: FileBuffer): () => void {
    const key = textKey(view, path);
    let timer: ReturnType<typeof setTimeout> | undefined;

    const publish = (): void => {
      timer = undefined;
      const text = buffer.text();

      if (texts.get(key) === text) return;
      texts.set(key, text);
      listeners.notify();
    };

    publish();

    const unsubscribe = buffer.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(publish, SETTLE_MS);
    });

    return () => {
      unsubscribe();
      clearTimeout(timer);
      texts.delete(key);
      listeners.notify();
    };
  },
};

/** A file's contents as its text editor last settled them, undefined while no text editor holds it. */
export function useEditorText(
  view: WorkbenchViewKey,
  path: string | undefined,
): string | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    path === undefined ? undefined : texts.get(textKey(view, path)),
  );
}
