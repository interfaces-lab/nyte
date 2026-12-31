import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { WorkspaceFile } from "@nyte-ai/sdk/server";
import { hasStagedChanges, revertConfirmation } from "@nyte-ai/sdk/view";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import { parsePatchFiles } from "@nyte-ai/ui/diffs";
import type { CodeViewLineSelection, FileDiffMetadata } from "@nyte-ai/ui/diffs";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type { CodeViewReactOptions } from "@nyte-ai/ui/diffs/react";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, gap, inset, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, Ref } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { diffMetrics } from "../shared/diff-view.tsx";
import { hunkPlace, patchHunks, selectedLines } from "./patch-hunks.ts";
import type { DiffScope } from "./split-layout.ts";

type HunkCall = "git.stage" | "git.unstage" | "git.discard";

interface Hunk {
  readonly id: string;
  readonly text: string;
  readonly diff: FileDiffMetadata;
}

interface Discard {
  readonly hunk: Hunk;
  readonly lines: readonly number[];
}

const DONE: Readonly<Record<HunkCall, string>> = {
  "git.stage": "staged",
  "git.unstage": "unstaged",
  "git.discard": "discarded",
};

const HEADER_HEIGHT = `calc(${control.heightSm} + ${space.s2})`;

function lineCount(lines: readonly number[]): string {
  return lines.length === 1 ? "1 Line" : `${String(lines.length)} Lines`;
}

/**
 * A staged or unstaged diff drawn one hunk at a time, git's own hunks of `patch`, each under a
 * header that stages, unstages or discards it, or the lines of it selected by their numbers.
 */
export function HunkDiff({
  connection,
  folder,
  path,
  repoPath,
  scope,
  id,
  patch,
  file,
  codeFontSize,
  options,
  className,
  containerRef,
  onConflict,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly repoPath: string;
  readonly scope: DiffScope;
  /** The file's id that git.patches answered with `patch`. */
  readonly id: string;
  readonly patch: string;
  /** The file as git.status lists it, while it has changes. */
  readonly file: WorkspaceFile | undefined;
  readonly codeFontSize: number;
  readonly options: CodeViewReactOptions<undefined, undefined>;
  readonly className: string | undefined;
  readonly containerRef: Ref<HTMLDivElement>;
  /** Called when the server refused a call because the file changed since `patch` was read. */
  readonly onConflict: () => void;
}): ReactElement {
  const [selected, setSelected] = useState<CodeViewLineSelection | null>(null);
  const [failure, setFailure] = useState<string>();
  const [discardDialog] = useState(() => createConfirmHandle<Discard>());
  const { header, hunks: texts } = patchHunks(patch);
  const hunks = texts.flatMap((hunkText, at) =>
    parsePatchFiles(header + hunkText, {
      cacheKeyPrefix: `${scope}\u0000${id}\u0000${String(at)}`,
      throwOnError: true,
    })
      .flatMap((parsed) => parsed.files)
      .map((diff): Hunk => ({ id: `${id}:${String(at)}`, text: hunkText, diff })),
  );
  const staged = scope === "staged";

  const run = async (method: HunkCall, hunk: Hunk, lines: readonly number[]): Promise<void> => {
    setSelected(null);
    try {
      await connection.call(method, {
        folder,
        paths: [repoPath],
        hunk: { id, text: hunk.text, ...(lines.length === 0 ? {} : { lines: [...lines] }) },
      });
      setFailure(undefined);
    } catch (cause) {
      if (cause instanceof ServerError && cause.code === "conflict") {
        setFailure(`${path} changed after its diff was shown, so nothing was ${DONE[method]}.`);
        onConflict();
      } else {
        setFailure(errorMessage(cause));
      }
    }
  };

  const renderHeader = (item: { readonly id: string }): ReactElement | null => {
    const hunk = hunks.find((candidate) => candidate.id === item.id);

    if (hunk === undefined) return null;
    const place = hunkPlace(hunk.text);
    const taken = selected?.id === hunk.id ? selectedLines(hunk.text, selected.range) : [];

    return (
      <div {...props(text.sm, styles.header, hairline.blockEnd)}>
        <Checkbox
          checked={staged}
          aria-label={`${staged ? "Unstage" : "Stage"} ${place.lines.toLowerCase()}`}
          onCheckedChange={() => void run(staged ? "git.unstage" : "git.stage", hunk, [])}
        />
        <span {...props(styles.range)}>{place.lines}</span>
        {place.context !== "" && <span {...props(styles.context)}>{place.context}</span>}
        <span {...props(styles.actions)}>
          {taken.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => void run(staged ? "git.unstage" : "git.stage", hunk, taken)}
            >
              {`${staged ? "Unstage" : "Stage"} ${lineCount(taken)}`}
            </Button>
          )}
          {!staged && taken.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => discardDialog.openWithPayload({ hunk, lines: taken })}
            >
              {`Discard ${lineCount(taken)}`}
            </Button>
          )}
          {!staged && taken.length === 0 && (
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              icon="eraser"
              aria-label={`Discard ${place.lines.toLowerCase()}`}
              onClick={() => discardDialog.openWithPayload({ hunk, lines: [] })}
            />
          )}
          {taken.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              icon="x"
              aria-label="Clear Selection"
              onClick={() => setSelected(null)}
            />
          )}
        </span>
      </div>
    );
  };

  return (
    <div
      {...props(styles.root)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && selected !== null) setSelected(null);
      }}
    >
      {failure !== undefined && (
        <Banner tone="warning" icon="warning" onDismiss={() => setFailure(undefined)}>
          {failure}
        </Banner>
      )}
      <CodeView
        disableWorkerPool
        items={hunks.map((hunk) => ({ id: hunk.id, type: "diff", fileDiff: hunk.diff }))}
        selectedLines={selected}
        onSelectedLinesChange={setSelected}
        className={className}
        containerRef={containerRef}
        renderCustomHeader={renderHeader}
        options={{
          ...options,
          disableFileHeader: false,
          enableLineSelection: true,
          hunkSeparators: "simple",
          itemMetrics: diffMetrics(codeFontSize, HEADER_HEIGHT),
        }}
      />
      <ConfirmDialog handle={discardDialog}>
        {({ hunk, lines }) => {
          const untracked = file?.worktree === "untracked";
          const changed = hunk.text.split("\n").filter((row) => /^[+-]/u.test(row)).length;
          const label = lines.length === 0 ? "Discard Hunk" : `Discard ${lineCount(lines)}`;
          const what =
            lines.length === 0 ? hunkPlace(hunk.text).lines.toLowerCase() : "the selected lines";
          const onConfirm = (): void => {
            discardDialog.close();
            void run("git.discard", hunk, lines);
          };

          if (untracked && (lines.length === 0 || lines.length === changed)) {
            return { ...revertConfirmation({ path, untracked, staged: false }), onConfirm };
          }

          return {
            title: label,
            description: untracked
              ? `${path} is untracked, so the selected lines are deleted for good. They don’t go to the Trash.`
              : `The changes in ${what} of ${path} go back to ${file !== undefined && hasStagedChanges(file) ? "what is staged" : "the last commit"} and are lost. This can’t be undone.`,
            confirmLabel: label,
            pendingLabel: "Discarding…",
            onConfirm,
          };
        }}
      </ConfirmDialog>
    </div>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    boxSizing: "border-box",
    width: "100%",
    height: HEADER_HEIGHT,
    paddingInline: inset.rowInline,
    backgroundColor: role.bgBase,
    color: role.contentSecondary,
  },
  range: {
    flexShrink: 0,
    fontWeight: type.weightMedium,
    color: role.contentPrimary,
    fontVariantNumeric: "tabular-nums",
  },
  context: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: role.contentTertiary,
    fontFamily: type.fontMono,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    marginInlineStart: "auto",
    flexShrink: 0,
  },
});
