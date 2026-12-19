import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { CodeViewFind } from "./code-view-find.ts";
import { FindWidget } from "../workbench/find-widget.tsx";
import type { FindWidgetHandle } from "../workbench/find-widget.tsx";

/**
 * Nyte's find widget for the file editor, shown while the editor's find session is open. Takes
 * focus again each time the editor asks, as when the user presses ⌘F with find already open.
 */
export function EditorFind({
  search,
  onClose,
}: {
  readonly search: CodeViewFind | undefined;
  readonly onClose: () => void;
}): ReactElement | null {
  const open = useSyncExternalStore(
    search?.subscribe ?? subscribeNothing,
    () => search?.getSnapshot().open ?? false,
  );

  return search !== undefined && open ? <OpenFind search={search} onClose={onClose} /> : null;
}

function subscribeNothing(): () => void {
  return () => {};
}

function OpenFind({
  search,
  onClose,
}: {
  readonly search: CodeViewFind;
  readonly onClose: () => void;
}): ReactElement {
  const snapshot = useSyncExternalStore(search.subscribe, search.getSnapshot);
  const widget = useRef<FindWidgetHandle>(null);

  useMountEffect(() => {
    let revision = search.getSnapshot().focusRevision;

    return search.subscribe(() => {
      const next = search.getSnapshot().focusRevision;

      if (next === revision) return;
      revision = next;
      widget.current?.focus();
    });
  });

  return (
    <FindWidget
      ref={widget}
      label="Find in file"
      target={search}
      initialText={snapshot.defaultQuery}
      replace={{
        target: search,
        open: snapshot.mode === "replace",
        onOpenChange: (next) => search.setMode(next ? "replace" : "find"),
      }}
      onClose={onClose}
    />
  );
}
