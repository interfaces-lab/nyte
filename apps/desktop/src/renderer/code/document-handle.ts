import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { useState } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import type { CodeFolding } from "../editing/code-folding.ts";
import type { DocumentSession } from "../editing/document-session.ts";
import type { IntellisenseController } from "../language/intellisense.ts";
import { placeSelection } from "./document-dom.ts";
import { documentSaves } from "./document-saves.ts";
import type { DocumentDebug } from "./document-debug.ts";
import { baseName } from "./format.ts";
import type { DocumentReview } from "./review-session.ts";

export type DocumentHandle = ReturnType<typeof documentHandle>;

export type MarkdownView = "document" | "source";

/**
 * What the user asks of a document, and its auto save. Each says why when it fails, with a way to ask
 * again; auto save says it once until a save goes through.
 */
export function documentRequests(input: {
  readonly connection: Pick<Connection, "state">;
  readonly path: string;
  readonly session: Pick<DocumentSession, "discard" | "mergeFile">;
  readonly save: (overwrite: boolean) => Promise<void>;
}) {
  const id = `document:${input.path}`;
  const name = baseName(input.path);
  const saveTitle = `Couldn’t save ${name}`;
  let failing = false;

  const attempt = async (title: string, work: () => Promise<void>): Promise<void> => {
    failing = false;
    if (input.connection.state.get().kind === "open") toast.close(id);
    else {
      toast.add({ id, type: "loading", title: "Waiting for the Nyte server", timeout: 0 });
    }
    try {
      await work();
      toast.close(id);
    } catch (cause: unknown) {
      if (cause instanceof ServerError && cause.code === "conflict") {
        toast.close(id);

        return;
      }
      tell(title, work, cause);
    }
  };

  const tell = (title: string, work: () => Promise<void>, cause: unknown): void => {
    toast.add({
      id,
      type: "error",
      title,
      description: errorMessage(cause),
      actionProps: { children: "Try Again", onClick: () => void attempt(title, work) },
    });
  };

  return {
    save: (overwrite = false) => attempt(saveTitle, () => input.save(overwrite)),
    autoSave: async (): Promise<void> => {
      try {
        await input.save(false);
        failing = false;
        toast.close(id);
      } catch (cause: unknown) {
        if (failing || (cause instanceof ServerError && cause.code === "conflict")) return;
        failing = true;
        tell(saveTitle, () => input.save(false), cause);
      }
    },
    merge: () => attempt(`Couldn’t merge ${name}`, input.session.mergeFile),
    takeFile: () => attempt(`Couldn’t reload ${name}`, input.session.discard),
  };
}

function documentHandle(input: {
  readonly connection: Pick<Connection, "state">;
  readonly path: string;
  readonly session: DocumentSession;
  readonly editor: () => Editor<"file"> | undefined;
  readonly viewer: () => CodeViewHandle<undefined, undefined> | null;
  readonly actions: () => IntellisenseController["actions"];
  readonly onFocusRequest: () => void;
  readonly onSaved: () => void;
  readonly review: () => DocumentReview | undefined;
  readonly debug: () => DocumentDebug | null;
  readonly folding: CodeFolding;
  readonly reveal: (line: number) => boolean;
}) {
  const { session } = input;

  const save = async (overwrite: boolean): Promise<void> => {
    if (input.path.startsWith("/")) return;
    await session.save(overwrite);
    input.onSaved();
    documentSaves.notify();
  };

  const atVersion: DocumentSession["atVersion"] = async (work) => {
    const answer = await session.atVersion(work);

    input.onSaved();
    documentSaves.notify();

    return answer;
  };

  return {
    ask: documentRequests({ connection: input.connection, path: input.path, session, save }),
    edited: session.edited,
    flush: session.flush,
    actions: input.actions,
    save,
    atVersion,
    unsaved: session.unsaved,
    deleted: session.deleted,
    editor: input.editor,
    lineCount: (): number =>
      input.editor()?.getEditState()?.document?.lineCount ?? session.text().split("\n").length,
    focus: input.onFocusRequest,
    scrollToLine: (line: number, column?: number, length?: number): void => {
      const targetLine = Math.max(1, line);
      const current = input.editor();
      const attached = current?.getFile() !== undefined ? current : undefined;

      if (attached === undefined && input.reveal(targetLine)) return;

      if (attached !== undefined) {
        const place = {
          line: targetLine,
          ...(column === undefined ? {} : { column }),
          ...(length === undefined ? {} : { length }),
        };

        attached.setViewState({
          selections: [placeSelection(attached.getEditState()?.document, place)],
        });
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
    folding: input.folding,
  };
}

export function useDocumentHandle(input: Parameters<typeof documentHandle>[0]): DocumentHandle {
  const [handle] = useState(() => documentHandle(input));

  return handle;
}
