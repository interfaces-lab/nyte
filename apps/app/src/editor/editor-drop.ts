import { useState } from "react";
import type { DragEvent } from "react";
import {
  carriesWorkbenchFiles,
  droppedWorkbenchFiles,
  setWorkbenchDrag,
} from "../references/composer-file-drop.ts";
import type { EditorDrop, EditorTarget, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { fileActions } from "./file-store.ts";
import type { FileGroup } from "./file-store.ts";

export const FILE_TAB_DRAG = "application/x-nyte-file-tab";

export function focusFileTab(viewKey: WorkbenchViewKey, id: string): void {
  requestAnimationFrame(() => document.getElementById(`${viewKey}-file-tab-${id}`)?.focus());
}

function readEditorDrop(event: DragEvent<HTMLElement>): EditorDrop | undefined {
  const id = event.dataTransfer.getData(FILE_TAB_DRAG);

  if (id !== "") return { kind: "tab", id };
  const file = droppedWorkbenchFiles(event).find((entry) => entry.kind === "file");

  return file === undefined ? undefined : { kind: "file", path: file.path };
}

export function useEditorDrop<Hover>(input: {
  readonly viewKey: WorkbenchViewKey;
  readonly group: FileGroup;
  readonly focused: boolean;
  readonly hover: (event: DragEvent<HTMLElement>) => Hover;
  readonly target: (event: DragEvent<HTMLElement>) => EditorTarget;
}) {
  const [hover, setHover] = useState<Hover>();

  const focusGroup = (): void => {
    if (!input.focused) fileActions.focusGroup(input.viewKey, input.group.id);
  };

  const handlers = {
    onPointerDownCapture: focusGroup,
    onFocusCapture: focusGroup,
    onDragOver: (event: DragEvent<HTMLElement>): void => {
      if (!event.dataTransfer.types.includes(FILE_TAB_DRAG) && !carriesWorkbenchFiles(event)) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setHover(input.hover(event));
    },
    onDragLeave: (event: DragEvent<HTMLElement>): void => {
      if (
        !event.currentTarget.contains(
          event.relatedTarget instanceof Node ? event.relatedTarget : null,
        )
      ) {
        setHover(undefined);
      }
    },
    onDrop: (event: DragEvent<HTMLElement>): void => {
      setHover(undefined);
      const source = readEditorDrop(event);

      if (source === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      setWorkbenchDrag([]);
      fileActions.place(input.viewKey, source, input.target(event));
      const active = workbench.getView(input.viewKey).active;

      if (active !== null) focusFileTab(input.viewKey, active);
    },
  };

  return { hover, clear: () => setHover(undefined), handlers };
}
