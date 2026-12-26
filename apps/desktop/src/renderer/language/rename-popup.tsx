import { Button } from "@nyte-ai/ui/button";
import type { EditorPopupAnchor } from "@nyte-ai/ui/editor/popup";
import { Input } from "@nyte-ai/ui/input";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement } from "react";

/** A rename the code engine planned and left unapplied, since it could not check every use. */
export interface PartialRename {
  readonly newName: string;
  readonly id: string;
  readonly places: number;
  readonly files: number;
  /** The files that have the name and could not be checked for this one. */
  readonly unchecked: readonly string[];
  /** What was not checked, where that is no list of files. */
  readonly note: string;
}

function renameCount(partial: PartialRename): string {
  const places = `${String(partial.places)} ${partial.places === 1 ? "place" : "places"}`;
  const files = `${String(partial.files)} ${partial.files === 1 ? "file" : "files"}`;

  return `Renames ${places} in ${files}.`;
}

const UNCHECKED_LISTED = 5;

function PartialRenameNote({
  name,
  partial,
  onOpenFile,
}: {
  readonly name: string;
  readonly partial: PartialRename;
  readonly onOpenFile: (path: string) => void;
}): ReactElement {
  const { unchecked } = partial;
  const listed = unchecked.slice(0, UNCHECKED_LISTED);
  const more = unchecked.length - listed.length;

  return (
    <div role="note" {...props(text.sm, styles.checkedNote, styles.renameNote)}>
      <p {...props(styles.renameNoteText)}>
        {[
          renameCount(partial),
          ...(partial.note === "" ? [] : [partial.note, "Uses there keep the old name."]),
          ...(listed.length === 0
            ? []
            : [
                `${unchecked.length === 1 ? "This file" : "These files"} may also use ${name}, and will keep the old name:`,
              ]),
        ].join(" ")}
      </p>
      {listed.map((path) => (
        <Row key={path} interactive title={path}>
          <Row.Primary onClick={() => onOpenFile(path)}>
            <Row.Label>{path}</Row.Label>
          </Row.Primary>
        </Row>
      ))}
      {more > 0 && <p {...props(styles.renameNoteText)}>{`and ${String(more)} more`}</p>}
    </div>
  );
}

export function RenamePopoverCard({
  anchor,
  name,
  busy,
  problem,
  partial,
  onOpenFile,
  onSubmit,
  onCancel,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly name: string;
  readonly busy: boolean;
  readonly problem: string | undefined;
  readonly partial: PartialRename | undefined;
  readonly onOpenFile: (path: string) => void;
  readonly onSubmit: (name: string) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const fieldRef = useRef<HTMLInputElement>(null);

  const commit = (): void => {
    if (busy) return;
    const value = fieldRef.current?.value.trim() ?? "";
    onSubmit(value);
  };

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4}>
          <Popover.Popup
            initialFocus={fieldRef}
            aria-label="Rename symbol"
            xstyle={styles.renamePopup}
          >
            <Input
              ref={fieldRef}
              variant="code"
              aria-label="New symbol name"
              aria-busy={busy}
              aria-invalid={problem !== undefined}
              readOnly={busy || partial !== undefined}
              defaultValue={name}
              spellCheck={false}
              autoComplete="off"
              xstyle={styles.renameInput}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                event.stopPropagation();

                if (event.nativeEvent.isComposing) return;

                if (event.key === "Escape") {
                  event.preventDefault();
                  onCancel();
                }

                if (event.key === "Enter") {
                  event.preventDefault();
                  commit();
                }
              }}
            />
            {partial !== undefined && (
              <PartialRenameNote name={name} partial={partial} onOpenFile={onOpenFile} />
            )}
            {problem !== undefined && (
              <p role="alert" {...props(text.sm, intent.danger, styles.renameProblem)}>
                {problem}
              </p>
            )}
            <div {...props(styles.renameActions)}>
              <Button size="sm" variant="solid" disabled={busy} onClick={commit}>
                {busy ? "Renaming…" : partial === undefined ? "Rename" : "Rename Anyway"}
              </Button>
              <Button size="sm" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = create({
  checkedNote: { margin: 0, color: role.contentSecondary, textWrap: "pretty" },
  renamePopup: { display: "flex", flexDirection: "column", gap: space.s1_5, padding: space.s1_5 },
  renameNote: { maxWidth: menu.width },
  renameNoteText: { margin: 0, paddingInline: space.s1 },
  renameProblem: {
    margin: 0,
    maxWidth: menu.width,
    paddingInline: space.s1,
    color: role.contentAccent,
    textWrap: "pretty",
  },
  renameInput: { width: menu.width, maxWidth: "var(--available-width)" },
  renameActions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
  },
});
