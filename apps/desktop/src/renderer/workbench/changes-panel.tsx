import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat, Result } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { createDiffFilesLoader } from "./diff-expansion.ts";
import type { DiffFilesLoader } from "./diff-expansion.ts";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { showGitResult, unlistedNote } from "../shared/git-actions.ts";
import {
  readGitPatches,
  refreshVcs,
  useChatChanges,
  useVcsChanges,
  useVcsSnapshot,
} from "./git.ts";
import type { ChatChanges } from "./git.ts";
import {
  discardFile,
  revertConfirmation,
  revertPaths,
  revertTarget as revertTargetOf,
  stagedState,
} from "@nyte-ai/sdk/view";
import type { GitComparison, RevertTarget } from "@nyte-ai/sdk/view";
import { WithheldNotice } from "./withheld-notice.tsx";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import {
  branchReadout,
  changesRepository,
  changesScopeLabel,
  sessionScopeOption,
  turnChangeOptions,
  vcsRequestForScope,
} from "./change-scopes.ts";
import type { TurnChangeOption } from "./change-scopes.ts";
import { ChangesSidebar } from "./changes-sidebar.tsx";
import { ChangesStack } from "./changes-stack.tsx";
import { createPatchLoader } from "./changes-patches.ts";
import type { PatchSource } from "./changes-patches.ts";
import type { ChangesStackHandle } from "./changes-stack.tsx";
import { ChangesToolbar, changesShortcutAction } from "./changes-toolbar.tsx";
import { setChangesViewOptions, useChangesViewOptions } from "./changes-view-options.ts";
import { changesViewed } from "./changes-viewed.ts";
import type { ViewedState } from "./changes-viewed.ts";
import type { WorkbenchChangesScope } from "./model.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { useAppearance } from "../theme/appearance-store.ts";
import { useWorkbenchWorkspace } from "./workbench-workspace.tsx";
import {
  changeRows,
  changeTotals,
  changesEmptyState,
  patchIdentity,
  preparationOrder,
  resolveChangesScope,
  sidebarFiles,
  stackSections,
  viewedDigest,
  viewedStates,
  workingRows,
} from "./changes-model.ts";
import type { ChangeRow, PatchSnapshot, VcsChangeRow } from "./changes-model.ts";
import type { ChangesStackItem } from "./changes-stack-code-view.ts";

type ChangeSet = Result<"git.changes">;

const NO_TURN_OPTIONS: readonly TurnChangeOption[] = [];

const NO_COLLAPSED_PATHS: readonly string[] = [];

const worktreeLoaders = new Map<string, DiffFilesLoader>();

function worktreeLoader(
  connection: Connection,
  folder: string,
  root: string,
  scope: GitComparison,
): DiffFilesLoader {
  const key = [folder, root, scope.old, scope.new].join("\u0000");
  const held = worktreeLoaders.get(key);

  if (held !== undefined) return held;

  const made = createDiffFilesLoader({
    readContents: (input) =>
      connection.call("git.file", {
        folder,
        old: input.scope.old,
        new: input.scope.new,
        path: input.path,
      }),
    root,
    scope,
  });

  worktreeLoaders.set(key, made);

  return made;
}

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  body: { display: "flex", flex: 1, minHeight: 0, minWidth: 0 },
  unmarked: {
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textWrap: "pretty",
  },
  empty: {
    display: "flex",
    flex: 1,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2,
    minHeight: 0,
    padding: space.s5,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textAlign: "center",
    textWrap: "pretty",
  },
  emptyDetail: { maxWidth: "48ch", color: role.contentTertiary, overflowWrap: "anywhere" },
});

function usePatchLoader(
  source: PatchSource | undefined,
  preparedPaths: readonly string[],
): ReturnType<typeof createPatchLoader> {
  const [patches] = useState(createPatchLoader);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- points the patch loader cache at the source before children read it
  useLayoutEffect(() => {
    if (source !== undefined) patches.setSource(source);
  }, [patches, source]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells the patch loader cache which paths to prefetch
  useLayoutEffect(() => {
    patches.prepare(preparedPaths);
  }, [patches, preparedPaths]);

  useMountEffect(() => () => patches.release());

  return patches;
}

function useChangeRows(
  source: ChangeRow["source"],
  working: readonly VcsChangeRow[],
  manifest: ChangeSet | undefined,
  recorded: ChangeSet | undefined,
): readonly ChangeRow[] {
  "use memo";

  return changeRows(source, working, manifest, recorded);
}

function useStackSections(
  rows: readonly ChangeRow[],
  manifest: ChangeSet | undefined,
  snapshot: PatchSnapshot,
  source: PatchSource | undefined,
): readonly ChangesStackItem[] {
  "use memo";

  return stackSections(rows, manifest, snapshot, source);
}

interface ChangesPanelProps {
  readonly visible?: boolean;
  readonly scope: WorkbenchChangesScope;
  readonly selectedPath: string | undefined;
  readonly revealPathRevision: number;
  readonly scrollTop: number;
  readonly fileTreeVisible: boolean;
  readonly onScopeChange: (scope: WorkbenchChangesScope) => void;
  readonly onToggleFileTree: () => void;
  readonly onScrollTop: (scrollTop: number, selectedPath: string | undefined) => void;
  readonly onOpenLink?: (url: string) => void;
}

interface ChangesPanelViewProps extends ChangesPanelProps {
  readonly turnOptions: readonly TurnChangeOption[];
  readonly chatChanges: ChatChanges;
  readonly connection: Connection;
  readonly folder: string;
}

function ChangesPanelView({
  visible = true,
  scope,
  selectedPath,
  revealPathRevision,
  scrollTop,
  fileTreeVisible,
  onScopeChange,
  onToggleFileTree,
  onScrollTop,
  onOpenLink,
  turnOptions,
  chatChanges,
  connection,
  folder,
}: ChangesPanelViewProps): ReactElement {
  const { uiFontSize } = useAppearance();
  const thread = chatChanges.comparison;
  const sessionOption = thread === undefined ? undefined : sessionScopeOption();
  const snapshot = useVcsSnapshot(connection, folder, visible);
  const filterInput = useRef<HTMLInputElement>(null);
  const stack = useRef<ChangesStackHandle>(null);
  const revertReturnRef = useRef<HTMLButtonElement | null>(null);
  const [revertTarget, setRevertTarget] = useState<RevertTarget | undefined>(undefined);
  const [reverting, setReverting] = useState(false);
  const [revertError, setRevertError] = useState<string | undefined>(undefined);
  const [appliedReveal, setAppliedReveal] = useState({ scope: "", revision: 0 });

  const [collapsedSections, setCollapsedSections] = useState<{
    readonly scope: string;
    readonly paths: readonly string[];
  }>({ scope: "", paths: NO_COLLAPSED_PATHS });

  const [markNotice, setMarkNotice] = useState({ scope: "", text: "" });

  const [scrolled, setScrolled] = useState<{
    readonly scope: string;
    readonly revision: number;
    readonly path: string | undefined;
  }>({ scope: "", revision: 0, path: undefined });

  const resolved = resolveChangesScope(
    scope,
    turnOptions,
    thread,
    chatChanges.isLoading || chatChanges.error !== null,
  );
  const activeScope = resolved.scope;
  const activeScopeValue = resolved.value;
  const recordedSource = resolved.recorded;
  const repository = changesRepository(snapshot.data);
  const root = repository?.root;
  const revision = repository?.revision;
  const statusByPath = new Map((snapshot.data?.files ?? []).map((file) => [file.path, file]));

  const viewedSnapshot = useSyncExternalStore(
    changesViewed.subscribe,
    changesViewed.getSnapshot,
    changesViewed.getSnapshot,
  );

  const optionsScopeId = root ?? "workspace";
  const options = useChangesViewOptions(optionsScopeId);
  const ignoreWhitespace = options.ignoreWhitespace;
  const working = workingRows(snapshot.data, activeScope);
  const vcsRequest = vcsRequestForScope(activeScope, snapshot.data);

  const manifest = useVcsChanges(
    connection,
    folder,
    repository === undefined ? undefined : vcsRequest,
    ignoreWhitespace,
    revision,
    visible && resolved.rows !== "recorded" && (resolved.rows !== "working" || working.length > 0),
  );

  const recorded = useVcsChanges(connection, folder, recordedSource, false, undefined, visible);

  const rows = useChangeRows(resolved.rows, working, manifest.data, recorded.data);
  const stackOrder = rows.map((row) => row.path);

  const collapsedPaths =
    collapsedSections.scope === activeScopeValue ? collapsedSections.paths : NO_COLLAPSED_PATHS;

  const allCollapsed = rows.length > 0 && rows.every((row) => collapsedPaths.includes(row.path));

  const shownPath =
    scrolled.scope === activeScopeValue && scrolled.revision === revealPathRevision
      ? scrolled.path
      : selectedPath;

  const activePath = rows.some((row) => row.path === shownPath) ? shownPath : rows[0]?.path;
  const preparedPaths = visible ? preparationOrder(rows, activePath, collapsedPaths) : [];

  const comparison = resolved.rows === "recorded" ? recordedSource : vcsRequest;

  const readPatches: PatchSource["read"] | undefined =
    comparison === undefined
      ? undefined
      : (paths) => readGitPatches(connection, folder, comparison, paths, ignoreWhitespace);

  const identity = patchIdentity({ resolved, repository, ignoreWhitespace, rows });

  const patchSource: PatchSource | undefined =
    identity === undefined || readPatches === undefined
      ? undefined
      : { ...identity, paths: stackOrder, read: readPatches };

  const patches = usePatchLoader(patchSource, preparedPaths);
  const refresh = useMutation({
    mutationFn: async () => {
      patches.retry();
      refreshVcs(folder);
    },
  });

  const patchSnapshot = useSyncExternalStore(
    patches.subscribe,
    patches.getSnapshot,
    patches.getSnapshot,
  );

  const sections = useStackSections(rows, manifest.data, patchSnapshot, patchSource);
  const unlisted = activeScope.kind === "uncommitted" ? (snapshot.data?.more ?? 0) : 0;
  const totals = changeTotals(rows, manifest.data, unlisted);

  const emptyState = changesEmptyState({
    resolved,
    snapshot: snapshot.data,
    snapshotError: snapshot.error,
    manifest,
    recorded:
      activeScope.kind === "thread" && thread === undefined
        ? {
            isLoading: chatChanges.isLoading,
            isError: chatChanges.error !== null,
            error: chatChanges.error,
          }
        : recorded,
  });
  const viewedScopeId = `${optionsScopeId}\u0000${activeScopeValue}`;

  const viewed = viewedStates(
    rows,
    viewedSnapshot[viewedScopeId]?.files,
    patchSnapshot,
    patchSource,
  );

  const viewedState = (path: string): ViewedState => viewed.get(path) ?? "unviewed";
  const rowByPath = new Map(rows.map((row) => [row.path, row]));

  const setViewed = (paths: readonly string[], viewed: boolean): void => {
    if (!viewed) {
      changesViewed.clearAllViewed(viewedScopeId, paths);

      return;
    }

    const scopeValue = activeScopeValue;

    void patches.ensure(paths).then((answer) => {
      if (answer.kind === "superseded") {
        setMarkNotice({
          scope: scopeValue,
          text: "The changes moved before every file was read, so nothing was marked viewed.",
        });

        return;
      }

      const marks = paths.flatMap((path) => {
        const entry = answer.entries.get(path);
        const digest = entry === undefined ? undefined : viewedDigest(entry);

        return digest === undefined ? [] : [{ path, digest }];
      });

      changesViewed.markAllViewed(viewedScopeId, marks);
      const unread = paths.length - marks.length;

      setMarkNotice({
        scope: scopeValue,
        text:
          unread === 0
            ? ""
            : unread === 1
              ? "1 file wasn’t marked viewed because its diff couldn’t be read."
              : `${String(unread)} files weren’t marked viewed because their diffs couldn’t be read.`,
      });
    });
  };

  const workingScope = resolved.rows === "working";
  const expandable = repository !== undefined && workingScope;

  const loadDiffFiles =
    expandable && root !== undefined && vcsRequest !== undefined
      ? worktreeLoader(connection, folder, root, vcsRequest)
      : undefined;

  const filterFiles = (): void => {
    if (!fileTreeVisible) onToggleFileTree();
    requestAnimationFrame(() => {
      filterInput.current?.focus();
      filterInput.current?.select();
    });
  };

  const askToRevert = (path: string): void => {
    const row = rowByPath.get(path);

    if (row === undefined || row.source !== "working") return;
    const opener = document.activeElement;
    revertReturnRef.current = opener instanceof HTMLButtonElement ? opener : null;
    setRevertError(undefined);
    const file = statusByPath.get(path);

    if (file === undefined) return;
    setRevertTarget(
      revertTargetOf(file, activeScope.kind === "unstaged" ? "unstaged" : "uncommitted"),
    );
  };

  const stageFile = (path: string, staged: boolean): void => {
    const paths = staged ? [path] : revertPaths({ path, from: statusByPath.get(path)?.from });

    void connection
      .call(staged ? "git.stage" : "git.unstage", { folder, paths: [...paths] })
      .catch((cause: unknown) =>
        showGitResult(folder, {
          tone: "error",
          text: staged ? `Couldn’t stage ${path}.` : `Couldn’t unstage ${path}.`,
          detail: cause instanceof Error ? cause.message : String(cause),
        }),
      );
  };

  const confirmRevert = async (target: RevertTarget): Promise<void> => {
    setReverting(true);
    setRevertError(undefined);
    const failure = await discardFile(connection, folder, revertPaths(target), target.staged);
    setReverting(false);

    if (failure !== undefined) {
      setRevertError(failure);

      return;
    }

    changesViewed.clearViewed(viewedScopeId, target.path);
    refreshVcs(folder);
    setRevertTarget(undefined);
  };

  const toggleCollapseAll = (): void => {
    setCollapsedSections({
      scope: activeScopeValue,
      paths: allCollapsed ? NO_COLLAPSED_PATHS : stackOrder,
    });
  };

  const toggleCollapsedPath = (path: string): void => {
    setCollapsedSections((current) => {
      const paths = current.scope === activeScopeValue ? current.paths : NO_COLLAPSED_PATHS;

      return {
        scope: activeScopeValue,
        paths: paths.includes(path) ? paths.filter((entry) => entry !== path) : [...paths, path],
      };
    });
  };

  return (
    <section
      {...props(styles.panel)}
      data-slot="changes-panel"
      aria-label="Workspace changes"
      onKeyDown={(event) => {
        const action = changesShortcutAction(
          event.nativeEvent,
          getShellBridge().platform === "darwin",
        );

        if (action === undefined) return;
        event.preventDefault();

        if (action === "filter-files") filterFiles();
        else if (action === "refresh") refresh.mutate();
        else setChangesViewOptions(optionsScopeId, { ignoreWhitespace: !ignoreWhitespace });
      }}
    >
      <FileTypeIconSprite />
      <ChangesToolbar
        scope={activeScope}
        scopeLabel={changesScopeLabel(activeScope, turnOptions)}
        scopeStats={totals.stats}
        scopeFileCount={
          snapshot.data?.repository === undefined && resolved.rows === "working"
            ? undefined
            : totals.fileCount
        }
        snapshot={snapshot.data}
        repository={repository}
        branch={branchReadout(snapshot.data)}
        sessionOption={sessionOption}
        threadComparison={thread}
        turnOptions={turnOptions}
        viewOptions={options}
        fileTreeVisible={fileTreeVisible}
        onScopeChange={onScopeChange}
        onViewOptionsChange={(changes) => setChangesViewOptions(optionsScopeId, changes)}
        onToggleFileTree={onToggleFileTree}
        onRefresh={() => refresh.mutate()}
        refreshing={refresh.isPending}
        onFilterFiles={filterFiles}
        allFilesCollapsed={allCollapsed}
        onToggleCollapseAll={toggleCollapseAll}
        onOpenLink={onOpenLink}
      />
      {rows.length === 0 ? (
        <div role={emptyState.detail === undefined ? "status" : "alert"} {...props(styles.empty)}>
          {emptyState.icon !== undefined && <Icon name={emptyState.icon} size="lg" />}
          {emptyState.text}
          {emptyState.detail !== undefined && (
            <>
              <span {...props(styles.emptyDetail)}>{emptyState.detail}</span>
              <Button size="sm" onClick={() => refresh.mutate()}>
                Try Again
              </Button>
            </>
          )}
        </div>
      ) : (
        <div key={`${optionsScopeId}\u0000${activeScopeValue}`} {...props(styles.body)}>
          {fileTreeVisible && (
            <ChangesSidebar
              key={uiFontSize}
              files={sidebarFiles(sections, rows, viewed)}
              activePath={activePath}
              filterInputRef={filterInput}
              onRevealPath={(path) => stack.current?.reveal(path)}
              onAllViewedChange={setViewed}
            />
          )}
          <ChangesStack
            ref={stack}
            root={root ?? folder}
            visible={visible}
            items={sections}
            collapsedPaths={collapsedPaths}
            onToggleCollapsed={toggleCollapsedPath}
            onExpand={(path) =>
              setCollapsedSections((current) => ({
                ...current,
                paths: current.paths.filter((entry) => entry !== path),
              }))
            }
            scrollTop={scrollTop}
            focusPath={activePath}
            focusRevision={
              appliedReveal.scope === activeScopeValue &&
              appliedReveal.revision === revealPathRevision
                ? 0
                : revealPathRevision
            }
            onFocusApplied={(revision) => setAppliedReveal({ scope: activeScopeValue, revision })}
            layout={options.layout}
            wordWrap={options.wordWrap}
            loadDiffFiles={loadDiffFiles}
            viewedState={viewedState}
            onViewedChange={(path, viewed) => setViewed([path], viewed)}
            onRevertPath={workingScope ? askToRevert : undefined}
            staging={
              workingScope
                ? {
                    state: (path) => {
                      const file = statusByPath.get(path);

                      return file === undefined ? undefined : stagedState(file);
                    },
                    onChange: stageFile,
                  }
                : undefined
            }
            commentKey={`${optionsScopeId}\u0000${activeScopeValue}`}
            onScrollTop={onScrollTop}
            onActivePath={(path) =>
              setScrolled({ scope: activeScopeValue, revision: revealPathRevision, path })
            }
            onDemandPatch={patches.mount}
          />
        </div>
      )}
      {root !== undefined && (snapshot.data?.repository?.withheld?.length ?? 0) > 0 && (
        <WithheldNotice
          connection={connection}
          root={root}
          withheld={snapshot.data?.repository?.withheld ?? []}
        />
      )}
      {workingScope && (snapshot.data?.more ?? 0) > 0 && (
        <div role="status" {...props(styles.unmarked)}>
          {unlistedNote(snapshot.data?.more ?? 0, snapshot.data?.more_staged ?? 0)}
        </div>
      )}
      {markNotice.scope === activeScopeValue && markNotice.text !== "" && (
        <div role="status" {...props(styles.unmarked)}>
          {markNotice.text}
        </div>
      )}
      <ConfirmDialog
        open={revertTarget !== undefined}
        pending={reverting}
        error={revertError}
        finalFocus={revertReturnRef}
        {...revertConfirmation(revertTarget ?? { path: "", untracked: false, staged: false })}
        onClose={() => setRevertTarget(undefined)}
        onConfirm={() => {
          if (revertTarget !== undefined) void confirmRevert(revertTarget);
        }}
      />
    </section>
  );
}

export function ChangesPanel(props: ChangesPanelProps & ChatOfChanges): ReactElement | null {
  const browsed = useWorkbenchWorkspace();

  if (browsed.kind !== "ready") return null;

  return (
    <ChatChangesPanel {...props} connection={browsed.connection} folder={browsed.workspace.path} />
  );
}

interface ChatOfChanges {
  readonly chat: IdChat | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
}

function ChatChangesPanel({
  chat,
  runs,
  ...rest
}: ChangesPanelProps &
  ChatOfChanges & {
    readonly connection: Connection;
    readonly folder: string;
  }): ReactElement {
  const chatChanges = useChatChanges(rest.connection, chat, runs, rest.visible !== false);

  return (
    <ChangesPanelView
      {...rest}
      chatChanges={chatChanges}
      turnOptions={runs === undefined ? NO_TURN_OPTIONS : turnChangeOptions(runs, chatChanges.runs)}
    />
  );
}
