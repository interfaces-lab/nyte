import { useImperativeHandle, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { Ref } from "react";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { bufferState, createFileDocument, sameBufferState } from "./file-document.ts";
import type { BufferState, FileBuffer, TextFile, WriteOutcome } from "./file-document.ts";
import type { FileEditorHandle } from "./file-editor.tsx";
import { fileActions, holdDocument } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";

function useBufferState(buffer: FileBuffer): BufferState {
  const [read] = useState(() => {
    let held = bufferState(buffer.getSnapshot());

    return (): BufferState => {
      const next = bufferState(buffer.getSnapshot());

      if (!sameBufferState(held, next)) held = next;

      return held;
    };
  });

  return useSyncExternalStore(buffer.subscribe, read, read);
}

/**
 * The tab's hold on its file's buffer: the buffer and its state, kept in step with the disk and the
 * file store, and the commands that save and discard it, which `ref` also gets.
 */
export function useFileBuffer(input: {
  readonly ref: Ref<FileEditorHandle> | undefined;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly document: TextFile;
  readonly write: (input: {
    readonly path: string;
    readonly contents: string;
    readonly version: string;
  }) => Promise<WriteOutcome>;
  readonly reload: () => Promise<TextFile>;
}) {
  const { viewKey, file, document, write, reload } = input;

  const [buffer] = useState(() => {
    const create = (): FileBuffer => createFileDocument(document);

    return holdDocument({ view: viewKey, path: file.path, holder: `tab:${file.id}`, create })
      .buffer;
  });

  const snapshot = useBufferState(buffer);

  const save = (): Promise<void> => buffer.save({ write });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells the file store whether the tab has unsaved changes or a save going, so closing it can ask first
  useLayoutEffect(() => {
    const mirror = (): void => {
      const now = buffer.getSnapshot();

      fileActions.setSaving(viewKey, file.path, now.status.kind === "saving");
      fileActions.setDirty(viewKey, file.path, now.dirty);
    };

    mirror();

    return buffer.subscribe(mirror);
  }, [buffer, file.path, viewKey]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- hands the disk document to the buffer to detect outside edits
  useLayoutEffect(() => {
    buffer.observeDisk(document);
  }, [buffer, document]);

  const discard = async (): Promise<void> => {
    if (buffer.getSnapshot().status.kind === "saving") {
      throw new Error("Wait for the current save to finish.");
    }
    buffer.discard(await reload());
  };

  const commands: FileEditorHandle = { save, discard };

  useImperativeHandle(input.ref, () => commands);

  return { buffer, snapshot, commands };
}
