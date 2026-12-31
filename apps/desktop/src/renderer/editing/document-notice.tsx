import { Button } from "@nyte-ai/ui/button";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { DocumentState } from "./document-session.ts";

function said(state: DocumentState): string | undefined {
  if (state.conflict) return "The file changed on disk under your unsaved changes.";
  if (state.unreadable !== undefined) {
    return `${state.unreadable}. This is the last text that could be read.`;
  }

  return state.deleted && state.dirty
    ? "The file was deleted. Saving your changes makes it again."
    : undefined;
}

/** What the file on disk has become under an open document, with the ways to settle a conflict. */
export function DocumentNotice({
  state,
  onKeepMine,
  onMerge,
  onTakeFile,
}: {
  readonly state: DocumentState;
  readonly onKeepMine: () => void;
  readonly onMerge: () => void;
  readonly onTakeFile: () => void;
}): ReactElement | null {
  const message = said(state);

  if (message === undefined) return null;

  return (
    <div role="alert" {...props(text.sm, styles.notice, hairline.blockEnd)}>
      <span {...props(styles.message)}>{message}</span>
      {state.conflict && (
        <span {...props(styles.actions)}>
          <Button size="sm" variant="outline" onClick={onKeepMine}>
            Keep Mine
          </Button>
          <Button size="sm" variant="outline" onClick={onMerge}>
            Merge
          </Button>
          <Button size="sm" variant="ghost" onClick={onTakeFile}>
            Take the File’s
          </Button>
        </span>
      )}
    </div>
  );
}

const styles = create({
  notice: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s2,
    rowGap: space.s1,
    paddingBlock: space.s1,
    paddingInline: space.s3,
    color: role.contentSecondary,
    flexShrink: 0,
  },
  message: { minWidth: 0, overflowWrap: "anywhere" },
  actions: { display: "flex", alignItems: "center", gap: gap.controls },
});
