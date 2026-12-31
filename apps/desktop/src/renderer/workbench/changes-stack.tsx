import { DEFAULT_CODE_VIEW_LAYOUT } from "@nyte-ai/ui/diffs";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type {
  CodeViewAnnotationArgs,
  CodeViewHandle,
  CodeViewItem,
  CodeViewReactOptions,
} from "@nyte-ai/ui/diffs/react";
import { create, props } from "@stylexjs/stylex";
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, Ref } from "react";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Button } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import { namesRepository } from "@nyte-ai/sdk/view";
import type { StagedState } from "@nyte-ai/sdk/view";
import type { DiffFilesLoader } from "./diff-expansion.ts";
import {
  DIFF_SEPARATOR_CSS,
  EXPANSION_LINE_COUNT,
  adaptDiffExpanders,
  applyDiffScopes,
  diffMetrics,
} from "../shared/diff-view.tsx";
import { useAppearance } from "../theme/appearance-store.ts";
import { diffStyles } from "./diff.stylex.ts";
import {
  PIERRE_HIGHLIGHTER_OPTIONS,
  PIERRE_TOKEN_CSS,
  PierreWorkerProvider,
} from "@nyte-ai/ui/worker-pool";
import { workbench } from "./tokens.stylex.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { ReviewCheckbox } from "./changes-sidebar.tsx";
import { changesShortcutAction } from "./changes-toolbar.tsx";
import { useCodeViewFind } from "./code-view-find.ts";
import type { CodeViewFind } from "./code-view-find.ts";
import { FindWidget } from "./find-widget.tsx";
import type { FindWidgetHandle } from "./find-widget.tsx";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { createChangesCodeViewItems } from "./changes-stack-code-view.ts";
import type { ChangesStackItem, StackNote } from "./changes-stack-code-view.ts";
import { commentAt, commentOnFirstChange } from "./diff-comment.ts";
import type { DiffComment } from "./diff-comment.ts";
import { addCommentToChat, CommentBox } from "../shared/comment-box.tsx";
import type { ChangesLayout } from "./changes-view-options.ts";
import type { ViewedState } from "./changes-viewed.ts";
import { ChangeStats } from "../shared/change-stats.tsx";
import { listenerSet } from "../lib/listener-set.ts";

const styles = create({
  stack: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
  },
  findPlacement: { insetBlockStart: `calc(${workbench.headerHeight} + ${space.s2})` },
  preview: {
    flex: 1,
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    overflow: "auto",
  },
  headerRow: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    boxSizing: "border-box",
    width: "100%",
    minHeight: workbench.headerHeight,
    paddingBlock: workbench.headerPaddingBlock,
    paddingInlineEnd: space.s2,
    backgroundColor: role.bgBase,
  },
  headerRowStaging: { paddingInlineStart: space.s2 },
  headerButton: {
    position: "static",
    width: "auto",
    flex: 1,
    minWidth: 0,
    alignSelf: "stretch",
    minHeight: 0,
    paddingInlineEnd: 0,
    borderBottomWidth: 0,
    backgroundColor: "transparent",
  },
  path: {
    textOverflow: "ellipsis",
    direction: "rtl",
    // oxlint-disable-next-line nyte-design/logical-properties -- direction: rtl only moves the ellipsis to the path's start; the path itself still reads from the left
    textAlign: "left",
  },
  notice: {
    padding: space.s2_5,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
    textWrap: "pretty",
  },
});

const NOTICE_CSS = `
:host {
  color-scheme: inherit;
}
[data-code]:has([data-line-annotation="-1,-1"]) :is([data-column-number], [data-line]) {
  display: none;
}
`;

const STACK_CSS = `${PIERRE_TOKEN_CSS}${DIFF_SEPARATOR_CSS}${NOTICE_CSS}`;

const SCROLL_SETTLE_MS = 150;

const STACK_LAYOUT = { ...DEFAULT_CODE_VIEW_LAYOUT, paddingTop: 0 };

const onPostRender: CodeViewReactOptions<StackNote, undefined>["onPostRender"] = (
  node,
  _instance,
  phase,
) => {
  if (phase !== "unmount") adaptDiffExpanders(node);
};

interface ScrollReport {
  top: number;
  timer: number | undefined;
  path: string | undefined;
  revealing: boolean;
}

export interface ChangesStackHandle {
  readonly reveal: (path: string) => void;
}

export interface ChangesStaging {
  readonly state: (path: string) => StagedState | undefined;
  readonly onChange: (path: string, staged: boolean) => void;
}

interface HeaderInputs {
  readonly sources: ReadonlyMap<string, ChangesStackItem>;
  readonly collapsed: ReadonlySet<string>;
  readonly viewedState: (path: string) => ViewedState;
  readonly demand: ((path: string) => () => void) | undefined;
  readonly onToggleCollapsed: (path: string) => void;
  readonly onViewedChange: (path: string, viewed: boolean) => void;
  readonly onRevertPath: ((path: string) => void) | undefined;
  readonly staging: ChangesStaging | undefined;
  readonly onExpand: (path: string) => void;
  readonly onComment: (id: string) => void;
}

interface HeaderView {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly collapsed: boolean;
  readonly viewed: ViewedState;
  readonly demand: ((path: string) => () => void) | undefined;
  readonly revertable: boolean;
  readonly staged: StagedState | undefined;
  readonly commentable: boolean;
}

function createHeaderStore() {
  let inputs: HeaderInputs | undefined;
  const listeners = listenerSet();
  const views = new Map<string, HeaderView | undefined>();

  return {
    get: (): HeaderInputs | undefined => inputs,

    view: (id: string): HeaderView | undefined => {
      const held = views.get(id);
      const next = headerView(inputs, id);

      if (sameHeaderView(held, next)) return held;
      views.set(id, next);

      return next;
    },

    set: (next: HeaderInputs): void => {
      if (next === inputs) return;
      inputs = next;

      listeners.notify();
    },

    subscribe: listeners.subscribe,
  };
}

type HeaderStore = ReturnType<typeof createHeaderStore>;

const keptComments = new Map<string, { readonly comment: DiffComment; readonly words: string }>();

/**
 * Pierre's `CodeView` drops a scroll request on a root with no layout, so one made while the panel
 * is hidden would be lost.
 */
export function ChangesStack({
  ref,
  root: repositoryRoot,
  visible,
  items,
  collapsedPaths,
  onToggleCollapsed,
  onExpand,
  scrollTop,
  focusPath,
  focusRevision,
  onFocusApplied,
  layout,
  wordWrap,
  loadDiffFiles,
  viewedState,
  onViewedChange,
  onRevertPath,
  staging,
  commentKey,
  onScrollTop,
  onActivePath,
  onDemandPatch,
}: {
  readonly ref?: Ref<ChangesStackHandle>;
  readonly root: string;
  readonly visible: boolean;
  readonly items: readonly ChangesStackItem[];
  readonly collapsedPaths: readonly string[];
  readonly onToggleCollapsed: (path: string) => void;
  readonly onExpand: (path: string) => void;
  readonly scrollTop: number;
  readonly focusPath: string | undefined;
  readonly focusRevision: number;
  readonly onFocusApplied?: (revision: number) => void;
  readonly layout: ChangesLayout;
  readonly wordWrap: boolean;
  readonly loadDiffFiles?: DiffFilesLoader;
  readonly viewedState: (path: string) => ViewedState;
  readonly onViewedChange: (path: string, viewed: boolean) => void;
  readonly onRevertPath?: (path: string) => void;
  readonly staging?: ChangesStaging;
  /** Names the changes a comment being written belongs to, which outlives this list of them. */
  readonly commentKey: string;
  readonly onScrollTop: (scrollTop: number, activePath: string | undefined) => void;
  readonly onActivePath: (path: string) => void;
  readonly onDemandPatch?: (path: string) => () => void;
}): ReactElement {
  const shown = useAppearance();
  const root = useRef<HTMLDivElement>(null);
  const viewer = useRef<CodeViewHandle<StackNote, undefined>>(null);
  const restore = useRef<number | undefined>(scrollTop);
  const appliedFocusRevision = useRef(0);
  const [codeItems] = useState(createChangesCodeViewItems);
  const [comment, showComment] = useState(() => keptComments.get(commentKey)?.comment);
  const commentWords = useRef(keptComments.get(commentKey)?.words ?? "");

  const setComment = (next: DiffComment | undefined): void => {
    if (next === undefined) keptComments.delete(commentKey);
    else keptComments.set(commentKey, { comment: next, words: commentWords.current });
    showComment(next);
  };

  const model = codeItems(items, collapsedPaths, comment);
  const collapsed = new Set(collapsedPaths);

  const scrollReport = useRef<ScrollReport>({
    top: scrollTop,
    timer: undefined,
    path: undefined,
    revealing: false,
  });

  const mac = getShellBridge().platform === "darwin";

  const { find, renderSearchPanel } = useCodeViewFind();
  const findWidget = useRef<FindWidgetHandle>(null);
  const [headers] = useState(createHeaderStore);

  const options = {
    ...PIERRE_HIGHLIGHTER_OPTIONS,
    themeType: shown.theme,
    diffStyle: layout,
    overflow: wordWrap ? "wrap" : "scroll",
    loadDiffFiles,
    expansionLineCount: EXPANSION_LINE_COUNT,
    stickyHeaders: true,
    layout: STACK_LAYOUT,
    itemMetrics: diffMetrics(shown.codeFontSize, workbench.headerHeight),
    unsafeCSS: STACK_CSS,
    onPostRender,
    searchOptions: { disableShortcuts: true, renderSearchPanel },
    enableGutterUtility: true,
    onGutterUtilityClick: (range, { item, instance }) => {
      const path = model.sourceById.get(item.id)?.path;

      if (item.type !== "diff" || path === undefined) return;
      const diff = "fileDiff" in instance ? (instance.fileDiff ?? item.fileDiff) : item.fileDiff;
      const picked = commentAt(diff, range);

      if (picked !== undefined) setComment({ id: item.id, path, ...picked });
    },
    onItemCollapsedChange: (item, next) => {
      const latest = headers.get();
      const source = latest?.sources.get(item.id);

      if (source !== undefined && next.collapsed !== true) latest?.onExpand(source.path);
    },
  } satisfies CodeViewReactOptions<StackNote, undefined>;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- restores the imperative viewer's scroll before paint
  useLayoutEffect(() => {
    const pending = restore.current;

    if (!visible || pending === undefined || viewer.current?.getInstance() === undefined) return;
    viewer.current.scrollTo({ type: "position", position: pending, behavior: "instant" });
    restore.current = undefined;
  }, [model.items, visible]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- scrolls the imperative viewer to the focused file before paint
  useLayoutEffect(() => {
    if (
      !visible ||
      focusRevision === 0 ||
      appliedFocusRevision.current === focusRevision ||
      focusPath === undefined ||
      viewer.current?.getItem(focusPath) === undefined
    ) {
      return;
    }

    appliedFocusRevision.current = focusRevision;
    viewer.current.scrollTo({
      type: "item",
      id: focusPath,
      align: "start",
      behavior: "instant",
    });
    onFocusApplied?.(focusRevision);
  }, [focusPath, focusRevision, model.items, onFocusApplied, visible]);

  const inputs: HeaderInputs = {
    sources: model.sourceById,
    collapsed,
    viewedState,
    demand: onDemandPatch,
    onToggleCollapsed,
    onViewedChange,
    onRevertPath,
    staging,
    onExpand,
    onComment: (id) => {
      const path = model.sourceById.get(id)?.path;
      const item = viewer.current?.getItem(id);

      if (item?.type !== "diff" || path === undefined) return;
      const picked = commentOnFirstChange(item.fileDiff);

      if (picked !== undefined) setComment({ id, path, ...picked });
    },
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- hands the latest inputs to the headers Pierre renders, which subscribe to their own slice
  useLayoutEffect(() => headers.set(inputs));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- gives the diffs their change colours once per appearance on the root they inherit from, instead of on every render
  useLayoutEffect(() => {
    if (root.current !== null) applyDiffScopes(root.current);
  }, [shown]);

  const renderHeader = (codeItem: CodeViewItem<StackNote>): ReactElement => (
    <StackHeader id={codeItem.id} headers={headers} />
  );

  const closeComment = (): void => {
    commentWords.current = "";
    setComment(undefined);
    viewer.current?.clearSelectedLines();
  };

  const renderNote = (...[{ metadata }]: CodeViewAnnotationArgs<StackNote>): ReactElement => {
    if (metadata.kind === "notice") {
      return <div {...props(text.sm, styles.notice)}>{metadata.text}</div>;
    }
    const { path, lines, code } = metadata.comment;

    return (
      <CommentBox
        lines={lines}
        initialWords={commentWords.current}
        onWords={(words) => {
          commentWords.current = words;
          keptComments.set(commentKey, { comment: metadata.comment, words });
        }}
        onCancel={closeComment}
        onSend={(words) => {
          const absolute = `${repositoryRoot.replace(/\/+$/u, "")}/${path}`;

          if (addCommentToChat({ path: absolute, lines, code, words })) closeComment();
        }}
      />
    );
  };

  const settleLater = (): void => {
    const report = scrollReport.current;
    window.clearTimeout(report.timer);
    report.timer = window.setTimeout(() => {
      report.timer = undefined;
      report.revealing = false;

      if (viewer.current !== null) onScrollTop(report.top, report.path);
    }, SCROLL_SETTLE_MS);
  };

  useImperativeHandle(ref, () => ({
    reveal: (path) => {
      if (viewer.current?.getItem(path) === undefined) return;
      const report = scrollReport.current;
      report.revealing = true;
      report.path = path;
      onActivePath(path);
      viewer.current.scrollTo({ type: "item", id: path, align: "start", behavior: "smooth-auto" });
      settleLater();
    },
  }));

  return (
    <div
      ref={root}
      {...props(styles.stack)}
      onKeyDown={(event) => {
        if (changesShortcutAction(event.nativeEvent, mac) !== "filter-files") return;

        const instance = viewer.current?.getInstance();

        if (instance === undefined) return;
        event.preventDefault();
        instance.openSearch({ scope: "all", mode: "find" });
        findWidget.current?.focus();
      }}
    >
      {find !== undefined && (
        <ChangesFind
          ref={findWidget}
          search={find}
          onClose={() => {
            find.close();
            viewer.current?.getInstance()?.getContainerElement()?.focus({ preventScroll: true });
          }}
        />
      )}
      <PierreWorkerProvider>
        <CodeView
          ref={viewer}
          items={model.items}
          options={options}
          className={props(styles.preview, diffStyles.patch).className}
          containerRef={(node: HTMLDivElement | null) => {
            if (node === null) return;
            node.dataset.nyteScrollport = "balanced";
            node.dataset.changesStack = "";
          }}
          renderCustomHeader={renderHeader}
          renderAnnotation={renderNote}
          onScroll={(top, instance) => {
            const report = scrollReport.current;
            report.top = top;
            settleLater();
            const last = items.at(-1);

            if (report.revealing || last === undefined) return;

            const atTop = instance.getRenderedItems().findLast((rendered) => {
              const itemTop = instance.getTopForItem(rendered.id);

              return itemTop !== undefined && itemTop <= top + 1;
            });

            const active =
              top + instance.getHeight() >= instance.getScrollHeight() - 2
                ? last.path
                : atTop === undefined
                  ? items[0]?.path
                  : model.sourceById.get(atTop.id)?.path;

            if (active === undefined || active === report.path) return;
            report.path = active;
            onActivePath(active);
          }}
        />
      </PierreWorkerProvider>
    </div>
  );
}

function ChangesFind({
  ref,
  search,
  onClose,
}: {
  readonly ref: Ref<FindWidgetHandle>;
  readonly search: CodeViewFind;
  readonly onClose: () => void;
}): ReactElement | null {
  const open = useSyncExternalStore(search.subscribe, () => search.getSnapshot().open);

  if (!open) return null;

  return (
    <FindWidget
      ref={ref}
      label="Find in changes"
      target={search}
      placement={styles.findPlacement}
      onClose={onClose}
    />
  );
}

function StackHeader({
  id,
  headers,
}: {
  readonly id: string;
  readonly headers: HeaderStore;
}): ReactElement | null {
  const view = useSelectedHeader(headers, id);

  if (view === undefined) return null;
  const { path, added, removed, collapsed, viewed, demand } = view;

  return (
    <Collapsible.Root
      open={!collapsed}
      onOpenChange={() => headers.get()?.onToggleCollapsed(path)}
      data-change-path={path}
      data-slot="change-header"
      xstyle={[
        styles.headerRow,
        view.staged !== undefined && styles.headerRowStaging,
        hairline.blockEnd,
      ]}
    >
      {view.staged !== undefined && (
        <Checkbox
          checked={view.staged === "staged"}
          indeterminate={view.staged === "partly"}
          aria-label={`Stage ${path}`}
          title={stageTitle(view.staged)}
          onCheckedChange={(next) => headers.get()?.staging?.onChange(path, next)}
        />
      )}
      <Collapsible.Trigger
        variant="plain"
        aria-label={collapsed ? `Expand ${path}` : `Collapse ${path}`}
        title={path}
        xstyle={[diffStyles.stackHeader, styles.headerButton]}
      >
        <span {...props(diffStyles.stackHeaderGlyph, diffStyles.stackHeaderIcon)}>
          <FileTypeIcon path={path} />
        </span>
        <Collapsible.Chevron size="xs" xstyle={diffStyles.stackHeaderChevron} />
        <span {...props(text.base, diffStyles.stackPath, styles.path)}>{path}</span>
        {(added > 0 || removed > 0) && (
          <span {...props(text.base, diffStyles.stackStats)}>
            <ChangeStats added={added} removed={removed} />
          </span>
        )}
      </Collapsible.Trigger>
      {view.commentable && !collapsed && (
        <Button
          iconOnly
          icon="bubble"
          aria-label={`Comment on ${path}`}
          onClick={() => headers.get()?.onComment(id)}
        />
      )}
      {view.revertable && (
        <Button
          iconOnly
          icon="refresh"
          aria-label={`Revert ${path}`}
          onClick={() => headers.get()?.onRevertPath?.(path)}
        />
      )}
      <ReviewCheckbox
        state={viewed}
        label={
          viewed === "viewed"
            ? `Mark ${path} not viewed`
            : viewed === "changed"
              ? `Mark ${path} viewed; changed since last view`
              : viewed === "unknown"
                ? `Mark ${path} viewed; its earlier mark is not checked against this diff yet`
                : `Mark ${path} viewed`
        }
        onChange={(next) => headers.get()?.onViewedChange(path, next)}
      />
      {!collapsed && demand !== undefined && <PatchDemand key={path} path={path} demand={demand} />}
    </Collapsible.Root>
  );
}

function stageTitle(state: StagedState): string {
  switch (state) {
    case "staged":
      return "Unstage File";
    case "partly":
      return "Partly staged. Stage the rest.";
    case "unstaged":
      return "Stage File";
    case "conflicted":
      return "Mark as Resolved";
  }
}

function headerView(inputs: HeaderInputs | undefined, id: string): HeaderView | undefined {
  const source = inputs?.sources.get(id);

  if (inputs === undefined || source === undefined) return undefined;

  return {
    path: source.path,
    added: source.stat.kind === "text" ? source.stat.added : 0,
    removed: source.stat.kind === "text" ? source.stat.removed : 0,
    collapsed: inputs.collapsed.has(source.path),
    viewed: inputs.viewedState(source.path),
    demand: inputs.demand,
    revertable: inputs.onRevertPath !== undefined && !namesRepository(source.path),
    staged: inputs.staging?.state(source.path),
    commentable: source.kind === "diff",
  };
}

function sameHeaderView(left: HeaderView | undefined, right: HeaderView | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;

  return (
    left.path === right.path &&
    left.added === right.added &&
    left.removed === right.removed &&
    left.collapsed === right.collapsed &&
    left.viewed === right.viewed &&
    left.demand === right.demand &&
    left.revertable === right.revertable &&
    left.staged === right.staged &&
    left.commentable === right.commentable
  );
}

function PatchDemand({
  path,
  demand,
}: {
  readonly path: string;
  readonly demand: (path: string) => () => void;
}): null {
  useMountEffect(() => demand(path));

  return null;
}

function useSelectedHeader(headers: HeaderStore, id: string): HeaderView | undefined {
  const read = (): HeaderView | undefined => headers.view(id);

  return useSyncExternalStore(headers.subscribe, read, read);
}
