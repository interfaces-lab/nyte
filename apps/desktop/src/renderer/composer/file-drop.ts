import type { MentionFile } from "../feeds/use-folder-files.ts";

export interface ComposerFile {
  readonly file: File;
  readonly kind: MentionFile["kind"];
}

interface TransferEvent {
  readonly dataTransfer: DataTransfer | null;
}

export function transferredFiles(transfer: Pick<DataTransfer, "items">): readonly ComposerFile[] {
  return Array.from(transfer.items).flatMap((item) => {
    const file = item.getAsFile();

    if (file === null) return [];

    return [{ file, kind: item.webkitGetAsEntry()?.isDirectory === true ? "folder" : "file" }];
  });
}

export function carriesFiles(event: TransferEvent): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

export function bindComposerFileDrop(args: {
  readonly element: HTMLElement;
  readonly onFiles: (files: readonly ComposerFile[]) => void;
  readonly disabled?: boolean;
}): () => void {
  const accepted = (event: DragEvent): DataTransfer | null =>
    args.disabled !== true && carriesFiles(event) ? event.dataTransfer : null;

  const onDragEnter = (event: DragEvent) => event.preventDefault();

  const onDragOver = (event: DragEvent) => {
    event.preventDefault();

    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = accepted(event) === null ? "none" : "copy";
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const transfer = accepted(event);

    if (transfer !== null) args.onFiles(transferredFiles(transfer));
  };

  args.element.addEventListener("dragenter", onDragEnter);
  args.element.addEventListener("dragover", onDragOver);
  args.element.addEventListener("drop", onDrop);

  return () => {
    args.element.removeEventListener("dragenter", onDragEnter);
    args.element.removeEventListener("dragover", onDragOver);
    args.element.removeEventListener("drop", onDrop);
  };
}
