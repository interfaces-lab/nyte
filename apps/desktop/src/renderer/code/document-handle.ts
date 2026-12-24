import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { useState } from "react";
import type { DocumentSession } from "../editing/document-session.ts";
import type { IntellisenseController } from "../language/intellisense.ts";
import type { DocumentDebug } from "./document-debug.ts";
import type { DocumentReview } from "./review-session.ts";

export type DocumentHandle = ReturnType<typeof documentHandle>;

export type MarkdownView = "document" | "source";

function documentHandle(input: {
  readonly path: string;
  readonly session: DocumentSession;
  readonly editor: () => Editor<"file"> | undefined;
  readonly viewer: () => CodeViewHandle<undefined, undefined> | null;
  readonly actions: () => IntellisenseController["actions"];
  readonly onFocusRequest: () => void;
  readonly onSaved: () => void;
  readonly review: () => DocumentReview | undefined;
  readonly debug: () => DocumentDebug | null;
  readonly reveal: (line: number) => boolean;
}) {
  const { session } = input;

  return {
    edited: session.edited,
    flush: session.flush,
    actions: input.actions,
    save: async (overwrite: boolean): Promise<void> => {
      await session.save(overwrite);
      input.onSaved();
    },
    editor: input.editor,
    lineCount: (): number =>
      input.editor()?.getEditState()?.document?.lineCount ?? session.text().split("\n").length,
    focus: input.onFocusRequest,
    scrollToLine: (line: number, column?: number): void => {
      const targetLine = Math.max(1, line);
      const current = input.editor();
      const attached = current?.getFile() !== undefined ? current : undefined;

      if (attached === undefined && input.reveal(targetLine)) return;

      if (attached !== undefined) {
        const doc = attached.getEditState()?.document;
        const maxLine = doc === undefined ? targetLine - 1 : Math.max(0, doc.lineCount - 1);
        const zeroLine = Math.min(maxLine, targetLine - 1);
        const lineLength = doc?.getLineLength(zeroLine) ?? 0;
        const zeroColumn = column === undefined ? 0 : Math.max(0, Math.min(lineLength, column - 1));
        const at = { line: zeroLine, character: zeroColumn };

        attached.setViewState({ selections: [{ start: at, end: at, direction: 0 }] });
      }

      input.viewer()?.scrollTo({
        type: "line",
        id: input.path,
        lineNumber: targetLine,
        align: "center",
      });

      if (attached !== undefined) attached.focus({ preventScroll: true });
      else input.onFocusRequest();
    },
    showLine: (line: number): void => {
      if (input.editor()?.getFile() === undefined && input.reveal(line)) return;
      input.viewer()?.scrollTo({
        type: "line",
        id: input.path,
        lineNumber: line,
        align: "nearest",
        offset: 60,
      });
    },
    review: input.review,
    debug: input.debug,
  };
}

export function useDocumentHandle(input: Parameters<typeof documentHandle>[0]): DocumentHandle {
  const [handle] = useState(() => documentHandle(input));

  return handle;
}
