import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { control, row, space } from "@nyte-ai/ui/styles/schema.stylex";
import { type } from "@nyte-ai/ui/styles/vars.stylex";
import { FilesChangedCard } from "./files-changed-card.tsx";
import type { ChangesRowView } from "./transcript-row-views.ts";

const CHANGES_VISIBLE_FILES = 5;

const CHANGES_BORDER = 1;

const CHANGES_PADDING_BLOCK = space.s2;

const CHANGES_GAP = space.s0_5;

const CHANGES_LEADING = type.leadingBase;

const CHANGES_REVIEW_BLEED = space.s0_5;

const turnStyles = create({
  changesFooter: (files: number) => ({
    minHeight: `clamp(0px, 100cqb - 320px, calc(2 * ${String(CHANGES_BORDER)}px + 2 * ${CHANGES_PADDING_BLOCK} + max(${CHANGES_LEADING}, ${control.heightSm} - 2 * ${CHANGES_REVIEW_BLEED}) + ${String(files)} * (${CHANGES_GAP} + ${row.heightMd})))`,
  }),
});

export function ChangesFooter({
  view,
  onOpenChanges,
  loadPatch,
}: {
  readonly view: ChangesRowView;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly loadPatch?: (path: string) => Promise<string>;
}): ReactElement {
  return (
    <div {...props(turnStyles.changesFooter(CHANGES_VISIBLE_FILES))}>
      {view.kind === "card" && (
        <FilesChangedCard files={view.files} onOpenChanges={onOpenChanges} loadPatch={loadPatch} />
      )}
    </div>
  );
}
