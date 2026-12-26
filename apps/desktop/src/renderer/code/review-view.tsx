import { Button } from "@nyte-ai/ui/button";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { CommentBox } from "../shared/comment-box.tsx";
import { ReviewFeedContext, useReviewSnapshot } from "./review-feed.ts";
import type { ReviewFeed, ReviewJump } from "./review-feed.ts";
import { hunkAtLine, stepReview } from "./review-hunks.ts";
import type { ReviewSessionInput } from "./review-session.ts";
import { ReviewSession, UNDO_NEEDS_UPDATE } from "./review-session.ts";

const ReviewNavigatorContext = createContext<((path: string, at: ReviewJump) => void) | null>(null);

export function ReviewProvider({
  feed,
  openAt,
  children,
}: {
  readonly feed: ReviewFeed;
  readonly openAt: (path: string, at: ReviewJump) => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <ReviewFeedContext value={feed}>
      <ReviewNavigatorContext value={openAt}>{children}</ReviewNavigatorContext>
    </ReviewFeedContext>
  );
}

export function useReviewSession(input: ReviewSessionInput): ReviewSession {
  const [session] = useState(() => new ReviewSession(input));

  return session;
}

export function reviewPointerHandlers(session: ReviewSession) {
  return {
    onPointerMove: (event: { readonly nativeEvent: Event }): void => {
      const hunks = session.get().hunks;
      let found: number | undefined = -1;

      for (const node of event.nativeEvent.composedPath()) {
        if (!(node instanceof HTMLElement)) continue;
        const marked = node.getAttribute("data-review-hunk");

        if (marked !== null) {
          found = Number(marked);
          break;
        }
        const line = node.getAttribute("data-line") ?? node.getAttribute("data-column-number");

        if (line !== null) {
          found = hunkAtLine(hunks, Number(line) - 1);
          break;
        }
        if (node.hasAttribute("data-review-ui") || node.hasAttribute("data-line-annotation")) {
          found = undefined;
          break;
        }
      }

      if (found !== undefined) session.pointerAt(found);
    },
    onPointerLeave: (): void => session.pointerAt(-1),
  };
}

export function fromReviewUi(event: { readonly nativeEvent: Event }): boolean {
  return event.nativeEvent
    .composedPath()
    .some((node) => node instanceof HTMLElement && node.hasAttribute("data-review-ui"));
}

export function ReviewAnnotation({
  session,
  line,
}: {
  readonly session: ReviewSession;
  readonly line: number;
}): ReactElement | null {
  const state = useSyncExternalStore(session.subscribe, session.get);
  const slot = state.slots.get(line);

  if (slot === undefined) return null;
  const hunkIndex = slot.hunk;
  const hunk = hunkIndex === null ? undefined : state.hunks[hunkIndex];
  const comment =
    state.comment === null ? null : (
      <CommentBox
        key={`${String(state.comment.anchor)}:${state.comment.place}`}
        lines={state.comment.lines}
        initialWords={session.commentWords}
        onWords={(words) => session.setCommentWords(words)}
        onCancel={() => session.closeComment()}
        onSend={(words) => session.sendComment(words)}
      />
    );

  return (
    <div data-review-ui="" {...props(styles.annotation)}>
      {slot.comment === "before" && comment}
      {hunk !== undefined && hunkIndex !== null && (
        <div data-review-hunk={String(hunkIndex)} {...props(styles.hunk)}>
          {state.active === hunkIndex && state.comment === null && !state.busy && (
            <div
              role="toolbar"
              aria-label="Review this edit"
              {...props(floatingSurfaceStyles.popup, styles.hunkActions)}
            >
              <Button
                size="xs"
                iconOnly
                icon="pencil"
                aria-label="Comment"
                onClick={() => session.openComment(hunkIndex)}
              />
              <Button
                size="xs"
                disabled={!state.undoes}
                disabledReason={state.undoes ? undefined : UNDO_NEEDS_UPDATE}
                onClick={() => session.undo(hunkIndex)}
              >
                Undo
              </Button>
              <Button size="xs" variant="outline" onClick={() => session.keep(hunkIndex)}>
                Keep
              </Button>
            </div>
          )}
          {hunk.removed.length > 0 && (
            <div
              aria-label={`${String(hunk.removed.length)} removed`}
              role="group"
              {...props(styles.removed)}
            >
              {hunk.removed.map((removed, offset) => (
                // oxlint-disable-next-line react/no-array-index-key -- a hunk's removed lines are fixed, and a line's place in it is its identity
                <div key={offset} {...props(styles.removedLine)}>
                  {removed.replace(/\r?\n$/u, "") || "\n"}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {slot.comment === "after" && comment}
    </div>
  );
}

export function FileReviewBar({
  session,
  path,
  inSource,
}: {
  readonly session: ReviewSession;
  readonly path: string;
  /** Whether the source shows, which is where edits are marked. */
  readonly inSource: boolean;
}): ReactElement | null {
  const state = useSyncExternalStore(session.subscribe, session.get);
  const snapshot = useReviewSnapshot();
  const openAt = use(ReviewNavigatorContext);
  const { entry, hunks } = state;

  if (entry === undefined) return null;
  const caret = state.caret ?? 0;
  const at = state.active >= 0 ? state.active : hunks.findIndex((hunk) => hunk.start >= caret);
  const label =
    entry.too_large === true
      ? "Too large to show its edits"
      : state.conflict
        ? "In conflict with your changes"
        : !inSource
          ? `${String(hunks.length)} ${hunks.length === 1 ? "edit" : "edits"} to review`
          : hunks.length === 0
            ? "No edits left"
            : `Edit ${String((at < 0 ? hunks.length - 1 : at) + 1)} of ${String(hunks.length)}`;

  const step = (direction: 1 | -1): void => {
    const next = stepReview({
      files: snapshot.files.map((file) => file.path),
      path,
      hunks,
      line: state.caret,
      direction,
    });

    if (next?.kind === "hunk") session.jumpTo(next.index);
    else if (next?.kind === "file") openAt?.(next.path, next.at);
  };

  const moves = snapshot.files.length > 1 || hunks.length > 1;

  return (
    <div
      role="toolbar"
      aria-label="Review edits in this file"
      data-review-ui=""
      {...props(floatingSurfaceStyles.popup, styles.bar)}
    >
      <div {...props(styles.position)}>
        <span aria-live="polite" {...props(text.sm, styles.count)}>
          {label}
        </span>
        {inSource && (
          <>
            <Button
              size="sm"
              iconOnly
              icon="arrow-up"
              aria-label="Previous Edit"
              disabled={!moves}
              onClick={() => step(-1)}
            />
            <Button
              size="sm"
              iconOnly
              icon="arrow-down"
              aria-label="Next Edit"
              disabled={!moves}
              onClick={() => step(1)}
            />
          </>
        )}
      </div>
      {!state.conflict && (
        <div {...props(styles.fileActions)}>
          {!inSource && (
            <Button size="sm" onClick={() => session.showSource()}>
              Show Edits
            </Button>
          )}
          {inSource && entry.too_large !== true && (
            <Button
              size="sm"
              disabled={state.busy || !state.undoes}
              disabledReason={state.undoes ? undefined : UNDO_NEEDS_UPDATE}
              onClick={() => session.undoFile()}
            >
              Undo File
            </Button>
          )}
          <Button
            size="sm"
            variant="solid"
            tone="primary"
            disabled={state.busy}
            onClick={() => session.keepFile()}
          >
            Keep File
          </Button>
        </div>
      )}
    </div>
  );
}

const styles = create({
  annotation: {
    position: "relative",
    fontFamily: type.fontSans,
    whiteSpace: "normal",
  },
  hunk: {
    position: "relative",
  },
  hunkActions: {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineEnd: space.s4,
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    gap: space.px,
    padding: space.s0_5,
    borderRadius: radius.control,
  },
  removed: {
    backgroundColor: "var(--nyte-review-removed-bg)",
    color: role.contentSecondary,
    fontFamily: "var(--diffs-font-family, inherit)",
    fontSize: "var(--diffs-font-size, inherit)",
    lineHeight: "var(--diffs-line-height, inherit)",
    tabSize: "var(--diffs-tab-size, 4)",
  },
  removedLine: {
    paddingInline: "1ch",
    whiteSpace: "pre",
    overflow: "hidden",
  },
  bar: {
    position: "absolute",
    insetBlockEnd: space.s4,
    insetInline: space.s2,
    width: "fit-content",
    maxWidth: `calc(100% - 2 * ${space.s2})`,
    marginInline: "auto",
    zIndex: 2,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.s4,
    rowGap: space.s1,
    paddingBlock: space.s1,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1,
    borderRadius: radius.card,
    whiteSpace: "nowrap",
  },
  position: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    minWidth: 0,
  },
  count: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
    fontVariantNumeric: "tabular-nums",
    paddingInlineEnd: space.s1,
  },
  fileActions: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    gap: space.s1,
  },
});
