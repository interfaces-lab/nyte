import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events } from "@nyte-ai/sdk/server";
import { Editor } from "@nyte-ai/ui/diffs/edit";
import type { EditorChange, EditorOptions, EditorType } from "@nyte-ai/ui/diffs/edit";
import { CodeView, EditProvider } from "@nyte-ai/ui/diffs/react";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { EDITOR_KEYMAP } from "../editor/editor-keymap.ts";
import { editorViewOptions } from "../editor/editor-view-options.ts";
import { indentUnit } from "../editor/indentation.ts";
import { replaceContents } from "../editor/outside-edits.ts";
import { diffStyles } from "../diff/diff.stylex.ts";
import { useDisplayMode } from "./appearance.ts";
import { useDeviceSetting } from "./settings/device.ts";
import type { CodeSettings } from "./settings/device.ts";

const ORIGIN = `code-${crypto.randomUUID()}`;

/** What a tab shows of its document. */
export interface DocumentState {
  readonly dirty: boolean;
  /** The file is gone from disk; the text stays, and saving writes it again. */
  readonly deleted: boolean;
  /** The file changed on disk under unsaved text. */
  readonly conflict: boolean;
}

export interface Opened {
  /** Sends the editor's changes, made against the text before them all. */
  edited(changes: readonly EditorChange[]): void;
  save(overwrite: boolean): Promise<void>;
  stop(): void;
}

function openDocument(
  connection: Connection,
  folder: string,
  path: string,
  editor: () => Editor<"file"> | undefined,
  shown: (text: string) => void,
  report: (state: DocumentState) => void,
): Opened {
  const stop = new AbortController();
  let version = 0;
  let applying = false;
  let sending = Promise.resolve();
  let first = true;

  const take = (text: string): void => {
    const current = editor();

    if (current === undefined) return;
    applying = true;
    replaceContents(current, text);
    applying = false;
  };

  const follow = (event: Events<"documents.open">): void => {
    report({
      dirty: event.dirty === true,
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
    });

    if (event.snapshot === true) {
      version = event.version;

      if (first) shown(event.text ?? "");
      else take(event.text ?? "");
      first = false;

      return;
    }

    if (event.origin === ORIGIN || event.changes === undefined) {
      version = Math.max(version, event.version);

      return;
    }

    const current = editor();

    applying = true;

    for (const change of event.changes) {
      if (current === undefined) break;

      if (change.range === undefined) replaceContents(current, change.text);
      else current.applyEdits([{ range: change.range, newText: change.text }]);
    }

    applying = false;
    version = event.version;
  };

  const resync = async (): Promise<void> => {
    const latest = await connection.call("documents.read", { folder, path });

    version = latest.version;
    take(latest.text ?? "");
  };

  void (async () => {
    for await (const event of connection.watch(
      "documents.open",
      { folder, path },
      { signal: stop.signal },
    )) {
      follow(event);
    }
  })().catch(() => undefined);

  return {
    edited(changes) {
      if (applying) return;
      const base = version;
      version += 1;

      sending = sending
        .then(() =>
          connection.call("documents.change", {
            folder,
            path,
            version: base,
            origin: ORIGIN,
            changes: changes
              .toSorted((first, second) => second.start - first.start)
              .map((change) => ({ range: change.range, text: change.text })),
          }),
        )
        .then(
          () => undefined,
          (cause: unknown) => {
            if (cause instanceof ServerError && cause.code === "conflict") return resync();

            throw cause;
          },
        );
    },
    async save(overwrite) {
      await sending;
      await connection.call("documents.save", {
        folder,
        path,
        ...(overwrite ? { overwrite } : {}),
      });
    },
    stop: () => stop.abort(),
  };
}

/** One open file: the code editor, kept in step with the server's copy of the file through `documents.*`. */
export function DocumentView({
  connection,
  folder,
  path,
  settings,
  onState,
  onOpened,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly settings: CodeSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onOpened: (opened: Opened) => void;
}): ReactElement | null {
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const [text, setText] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const mode = useDisplayMode(settings);
  const codeFontSize = useDeviceSetting(settings.codeFontSize);
  const lineNumbers = useDeviceSetting(settings.fileLineNumbers);
  const wordWrap = useDeviceSetting(settings.fileWordWrap);

  useMountEffect(() => {
    const document = openDocument(
      connection,
      folder,
      path,
      () => {
        const found = viewer.current?.getEditor(path);

        return found instanceof Editor && found.type === "file" ? found : undefined;
      },
      setText,
      onState,
    );

    setOpened(document);
    onOpened(document);

    return () => document.stop();
  });

  if (text === null || opened === null) return null;

  const editorOptions: Omit<EditorOptions<EditorType, undefined, undefined>, "onChange"> = {
    historyMaxEntries: 200,
    addCaretGesture: "alt-shift-click",
    indentUnit: indentUnit(path, text),
    autoClosePairs: true,
    keymap: EDITOR_KEYMAP,
  };

  return (
    <div {...props(styles.document)}>
      <EditProvider createEditor={(type, options, key) => new Editor(type, options, key)}>
        <CodeView
          ref={viewer}
          className={props(diffStyles.patch, styles.code).className}
          initialItems={[
            {
              id: path,
              type: "file",
              edit: true,
              file: { name: path, contents: text, cacheKey: `${path}@open` },
            },
          ]}
          editorOptions={editorOptions}
          options={editorViewOptions({
            theme: mode,
            lineNumbers,
            wordWrap,
            codeFontSize,
          })}
          onItemEditChange={(event) => opened.edited(event.changes)}
          onItemEditComplete={() => "accept"}
        />
      </EditProvider>
    </div>
  );
}

const styles = create({
  document: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
  code: {
    "--diffs-min-number-column-width": "initial",
    "--diffs-fg-number-override": "initial",
    overflow: "auto",
    flex: 1,
    height: "100%",
    minWidth: 0,
    minHeight: 0,
  },
});
