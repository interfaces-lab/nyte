import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import { EditProvider } from "@nyte-ai/ui/diffs/react";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast, ToastStack } from "@nyte-ai/ui/toast";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { editorSettings, useEditorSetting } from "../lib/editor-settings.ts";
import { focusedElement } from "../lib/focus-owner.ts";
import { useMenuState } from "../lib/menu-state.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openSettings } from "../settings/open-settings.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";
import { titlebarStyles } from "../chrome/titlebar.stylex.ts";
import { cardSurface } from "../chrome/pane-chrome.tsx";
import { WindowHead } from "../chrome/titlebar.tsx";
import type { PaneLayoutHandle } from "../layout/pane-layout.tsx";
import type { Edge } from "../layout/tree.ts";
import { WindowShell } from "../chrome/window-shell.tsx";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import { Sidebar } from "./sidebar.tsx";
import {
  buildCommandSpecs,
  codeMenuState,
  runDocumentCommand,
  closeDeletedTabs,
} from "./app-commands.ts";
import { ChangesPanel } from "./changes-panel.tsx";
import { WindowSwitch } from "../chrome/window-switch.tsx";
import { ChatDock, DockedChatMark, useChatDock } from "./chat-dock.tsx";
import { CommandMenu } from "./command-menu.tsx";
import { ConnectionNotice } from "./connection-notice.tsx";
import { cursorStore, documentSlotKey } from "./cursors.ts";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { primeDocument, takePrimed } from "./document-prime.ts";
import { createEditor } from "../editing/pierre-editor.ts";
import { moveFileLanguages } from "../editing/file-languages.ts";
import { Explorer } from "./explorer.tsx";
import type { ExplorerCreateSignal } from "./explorer.tsx";
import { FolderRow } from "./folder-row.tsx";
import { useLanguagePicker } from "./language-picker.ts";
import { baseName } from "./format.ts";
import type { DefinitionTarget, DiagnosticItem } from "../language/lsp.ts";
import { useOutlineUnavailable } from "./outline-unavailable.ts";
import { movedFiles } from "./moved-files.ts";
import { OutlineSection } from "./outline.tsx";
import { useRecentFiles } from "./recent-files.ts";
import { PaneStage } from "./pane-stage.tsx";
import { usePlaces } from "./places.ts";
import type { Place } from "./places.ts";
import { ProblemsPanel } from "./problems-panel.tsx";
import { CodeProviders } from "./test-view.tsx";
import { countProblems, useRunProblems } from "./run-problems.ts";
import { RunsDock } from "./runs-dock.tsx";
import { saveAll } from "./save-all.ts";
import { showLine } from "./show-line.ts";
import { listenForWindowKeys } from "./window-listener.ts";
import { useWindowRuns } from "./window-runs.ts";
import { selectedQueryText } from "./find-bar.tsx";
import { SearchPanel } from "./search-panel.tsx";
import type { SearchHandle } from "./search-panel.tsx";
import type { DeviceSettings } from "./settings/device.ts";
import {
  MAX_PANES,
  activateTab,
  activeTab,
  applyLayoutAction,
  closePane,
  createLayout,
  dismissTab,
  dismissTabs,
  documentPane,
  fileTab,
  findPane,
  focusedPane,
  frontDocument,
  listPanes,
  openTab,
  pinTab,
  setTabDiffStyle,
  splitPane,
  stepTab,
  tabKey,
  toggleZoomPane,
  updateRenamedTabs,
} from "./split-layout.ts";
import type { DiffStyle, DocumentTab, SplitDirection, SplitLayout, Tab } from "./split-layout.ts";
import { useTerminals, windowTerminals, withKeptTerminals } from "./terminals.tsx";
import { StatusBar } from "./status-bar.tsx";
import type { DocumentSymbol } from "../language/symbols.ts";
import { pruneMapKey, useWindowTabDrag } from "./tab-drag.ts";
import type {
  AcceptTabEvent,
  CommitDropResult,
  DragHoverEvent,
  WindowDragBridge,
} from "./tab-drag.ts";
import { createWorkspaceFeed } from "./workspace-feed.ts";
import { WorkspaceSymbolSearch } from "./workspace-symbols.ts";
import { createReviewFeed } from "./review-feed.ts";
import type { ReviewJump } from "./review-feed.ts";
import { stepReview } from "./review-hunks.ts";
import { ReviewProvider } from "./review-view.tsx";
import { errorMessage } from "../../shared/error-message.ts";
import { DragGhost } from "./drag-ghost.tsx";

export type { AcceptTabEvent, CommitDropResult, DragHoverEvent, WindowDragBridge };

type SidebarSection = "files" | "search" | "changes";

const SIDEBAR_VIEWS: readonly {
  readonly value: SidebarSection;
  readonly icon: IconName;
  readonly label: string;
}[] = [
  { value: "files", icon: "folder", label: "Files" },
  { value: "search", icon: "search", label: "Search" },
  { value: "changes", icon: "git-branch", label: "Changes" },
];

export interface HostBridge {
  readonly openFolder: () => Promise<void>;
  readonly onCommand: (listener: (command: string) => void) => () => void;
  readonly onOpenFile?: (listener: (path: string, line?: number) => void) => () => void;
  readonly openNyte?: (chat?: IdChat) => void;
  readonly windows?: WindowDragBridge;
}

function nextNodeId(): string {
  return `node-${crypto.randomUUID()}`;
}

export function App({
  connection,
  folder,
  settings,
  host,
  initialTab,
  initialSidebarOpen,
  onTabShown,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly host?: HostBridge;
  readonly initialTab?: DocumentTab;
  readonly initialSidebarOpen?: boolean;
  readonly onTabShown?: (tab: DocumentTab | undefined) => void;
}): ReactElement {
  const [feed] = useState(() => createWorkspaceFeed(connection, folder));
  const workspace = useSyncExternalStore(feed.subscribe, feed.get);

  const [keptTerminals] = useState(() => windowTerminals(folder));
  const [layout, setLayout] = useState(() => {
    const base = createLayout(nextNodeId);

    return withKeptTerminals(
      initialTab === undefined ? base : openTab(base, initialTab),
      keptTerminals,
      nextNodeId,
    );
  });
  const mac = getShellBridge().platform === "darwin";
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen ?? true);
  const chatDock = useChatDock({ docks: settings.chatDocks, folder });
  const [section, setSection] = useState<SidebarSection>("files");
  const outlineOpen = useEditorSetting(editorSettings.outline);
  const [paletteQuery, setPaletteQuery] = useState<string | undefined>(undefined);
  const [paletteLineCount, setPaletteLineCount] = useState<number | undefined>(undefined);
  const [explorerCreate, setExplorerCreate] = useState<ExplorerCreateSignal | undefined>(undefined);
  const [explorerCollapse, setExplorerCollapse] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [findReplace, setFindReplace] = useState(false);
  const [diagnosticsByPath, setDiagnosticsByPath] = useState<
    ReadonlyMap<string, readonly DiagnosticItem[]>
  >(new Map());
  const runProblems = useRunProblems(connection, folder);
  const [symbolsByPath, setSymbolsByPath] = useState<
    ReadonlyMap<string, readonly DocumentSymbol[]>
  >(new Map());

  const openedDocs = useRef(new Map<string, DocumentHandle>());
  const stage = useRef<PaneLayoutHandle>(null);
  const searchPanel = useRef<SearchHandle>(null);
  const focusPane = (pane: string): void => stage.current?.dispatch("pane.focus", pane);
  const relayout = (change: (current: SplitLayout) => SplitLayout): void => {
    const next = change(layout);

    flushSync(() => setLayout(next));
    if (focusedElement() === null || focusedElement() === document.body) focusPane(next.focus[0]);
  };
  const terminals = useTerminals({
    connection,
    folder,
    layout,
    updateLayout: setLayout,
    relayout,
    newId: nextNodeId,
    kept: keptTerminals,
  });

  const panes = listPanes(layout.root);
  const paneCount = panes.length;
  const activePane = focusedPane(layout);
  const currentTab = activeTab(activePane);
  const activePath =
    currentTab === undefined || currentTab.kind === "terminal" ? null : currentTab.path;
  const activeFilePath = currentTab?.kind === "file" ? currentTab.path : null;
  const activeFrom = currentTab?.kind === "file" ? currentTab.from : undefined;
  const shownTab = frontDocument(layout);
  const shownTabKey =
    shownTab === undefined
      ? ""
      : `${shownTab.kind === "diff" ? shownTab.style : ""}:${tabKey(shownTab)}`;

  const activeSlot =
    currentTab?.kind === "file" ? documentSlotKey(activePane.id, currentTab.path) : undefined;

  const tabShown = useEffectEvent(() => onTabShown?.(shownTab));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the window's address, outside React, on the tab in front
  useEffect(() => tabShown(), [shownTabKey]);

  useMountEffect(() => feed.start());

  const [reviews] = useState(() => createReviewFeed(connection, folder));
  const reviewing = useSyncExternalStore(reviews.subscribe, reviews.get);
  const [symbolSearch] = useState(() => new WorkspaceSymbolSearch(connection, folder));
  const workspaceSymbols = useSyncExternalStore(symbolSearch.subscribe, symbolSearch.get);
  const recentFiles = useRecentFiles(folder, activeFilePath ?? undefined);

  useMountEffect(() => reviews.start());

  const activeDocument = (): DocumentHandle | undefined =>
    currentTab?.kind === "file"
      ? openedDocs.current.get(documentSlotKey(activePane.id, currentTab.path))
      : undefined;

  const paletteReturn = useRef<Element | null>(null);

  const changePalette = (next: string | undefined): void => {
    if (paletteQuery === undefined) paletteReturn.current = focusedElement();
    setPaletteQuery(next);
    symbolSearch.update(next, activeFrom ?? activeFilePath ?? undefined, workspace.files);
  };

  const openPalette = (
    next: string | ((current: string | undefined) => string | undefined),
  ): void => {
    setPaletteLineCount(activeDocument()?.lineCount());
    changePalette(typeof next === "function" ? next(paletteQuery) : next);
  };

  const focusBack = (held: Element | null): HTMLElement | boolean => {
    if (held instanceof HTMLElement && held.isConnected && held !== document.body) return held;
    const front = activeDocument();

    front?.focus();

    return front === undefined;
  };

  const language = useLanguagePicker(activeFilePath, focusBack);

  const togglePalette = (prefix: string): void => {
    openPalette((current) =>
      prefix === ""
        ? current === ""
          ? undefined
          : ""
        : current?.startsWith(prefix)
          ? undefined
          : prefix,
    );
  };

  const openFind = (replace: boolean): void => {
    if (activeFilePath === null) return;
    setFindReplace(replace && activeFrom === undefined);
    setFindOpen(true);
  };

  const showSection = (next: SidebarSection): void => {
    setSidebarOpen(true);
    setSection(next);
  };

  const triggerExplorerCreate = (kind: "file" | "folder"): void => {
    showSection("files");
    setExplorerCreate((current) => ({ kind, seq: (current?.seq ?? 0) + 1 }));
  };

  const places = usePlaces(activeFilePath, activeSlot, activeFrom);

  const goToLine = (line: number, column?: number): void => {
    places.leave();
    activeDocument()?.scrollToLine(line, column);
  };

  const fitsBeside = (paneId: string, edge: Edge): boolean =>
    stage.current?.fits?.(paneId, edge) !== false;

  const split = (paneId: string, direction: SplitDirection): void => {
    const pane = panes.find((candidate) => candidate.id === paneId);
    const seed =
      pane !== undefined && activeTab(pane)?.kind === "terminal" ? terminals.fresh() : undefined;

    if (paneCount >= MAX_PANES) {
      toast.add({ id: "no-split", title: `Up to ${String(MAX_PANES)} panes` });

      return;
    }
    if (!fitsBeside(paneId, direction === "right" ? "end" : "bottom")) {
      toast.add({ id: "no-split", title: "No room for another pane" });

      return;
    }
    setLayout((current) => splitPane(current, paneId, direction, nextNodeId, seed));
  };

  const showTab = (step: 1 | -1 | "last"): void => {
    flushSync(() => setLayout((current) => stepTab(current, step)));
    focusPane(activePane.id);
  };

  const switchToNyte = (): void => {
    const { open, shows } = chatDock.dock;

    host?.openNyte?.(open && shows.kind === "chat" ? shows.chat : undefined);
  };

  const runs = useWindowRuns({
    connection,
    folder,
    path: activeFilePath,
    cursorSlot: activeSlot,
    document: activeDocument,
    chat: chatDock,
    feed,
    onStop: (path, line) => revealLine(path, line),
  });
  const { docked, setDocked } = runs;

  const menuActions: Record<string, () => void> = {
    settings: () => openSettings(),
    "open-folder": () => {
      if (host !== undefined) void host.openFolder();
    },
    "new-window": () => host?.windows?.newWindow(),
    "close-window": () => host?.windows?.closeWindow(),
    "open-nyte": () => switchToNyte(),
    "restart-onboarding": () => void getShellBridge().restartOnboarding(),
    "new-file": () => triggerExplorerCreate("file"),
    "new-folder": () => triggerExplorerCreate("folder"),
    "collapse-folders": () => {
      showSection("files");
      setExplorerCollapse((count) => count + 1);
    },
    "quick-open": () => togglePalette(""),
    "command-menu": () => togglePalette(">"),
    "go-to-symbol": () => togglePalette("@"),
    "go-to-line": () => togglePalette(":"),
    "go-to-workspace-symbol": () => togglePalette("#"),
    "change-language-mode": () =>
      language.show(paletteQuery === undefined ? focusedElement() : paletteReturn.current),
    find: () => openFind(false),
    "find-replace": () => openFind(true),
    "view-diff": () => {
      if (activeFilePath === null) return;
      setLayout((current) => {
        const pane = focusedPane(current);
        const tab = activeTab(pane);

        return tab?.kind !== "file"
          ? current
          : openTab(
              current,
              { kind: "diff", path: tab.path, style: settings.diffStyle.get() },
              pane.id,
            );
      });
    },
    "open-editable": () =>
      setLayout((current) => {
        const pane = focusedPane(current);
        const tab = activeTab(pane);

        return tab?.kind !== "diff"
          ? current
          : openTab(current, { kind: "file", path: tab.path }, pane.id);
      }),
    save: () => {
      void activeDocument()?.ask.save();
    },
    "save-all": () => void saveAll({ connection, folder, opened: openedDocs.current }),
    "close-tab": () => {
      const key = activePane.content.activeKey;

      if (key !== null) relayout((current) => dismissTab(current, activePane.id, key));
    },
    "next-tab": () => showTab(1),
    "previous-tab": () => showTab(-1),
    "last-tab": () => showTab("last"),
    "go-back": () => returnTo(places.back()),
    "go-forward": () => returnTo(places.forward()),
    "toggle-sidebar": () => setSidebarOpen((open) => !open),
    "view-files": () => showSection("files"),
    "view-search": () => {
      const text = selectedQueryText(activeDocument()?.editor());

      flushSync(() => showSection("search"));
      searchPanel.current?.find(text);
    },
    "view-changes": () => showSection("changes"),
    "view-outline": () => {
      showSection("files");
      editorSettings.outline.set(true);
    },
    "toggle-problems": () => setDocked((panel) => (panel === "problems" ? null : "problems")),
    ...runs.actions,
    "toggle-terminal": terminals.toggle,
    "toggle-chat": chatDock.toggle,
    "new-terminal": terminals.create,
    "split-right": () => split(layout.focus[0], "right"),
    "split-down": () => split(layout.focus[0], "down"),
    "toggle-zoom": () => setLayout((current) => toggleZoomPane(current, current.focus[0])),
    "close-pane": () => relayout((current) => closePane(current, current.focus[0])),
    "review-next": () => stepReviewFrom(1),
    "review-previous": () => stepReviewFrom(-1),
    "review-keep": () => activeDocument()?.review()?.keep(),
    "review-undo": () => activeDocument()?.review()?.undo(),
    "review-comment": () => activeDocument()?.review()?.comment(),
    "review-keep-all": () => {
      void reviews.keepAll().catch((cause: unknown) =>
        toast.add({
          type: "error",
          title: "Couldn’t keep the edits",
          description: errorMessage(cause),
        }),
      );
    },
  };

  const runMenuCommand = (command: string): void => {
    if (Object.hasOwn(menuActions, command)) menuActions[command]?.();
    else runDocumentCommand(activeDocument(), command);
  };

  const handleMenuCommand = useEffectEvent(runMenuCommand);

  useMountEffect(() => {
    const unsubscribeHost = host?.onCommand(handleMenuCommand);

    const stopKeys = listenForWindowKeys({
      mac,
      hasHost: host !== undefined,
      hasWindows: host?.windows !== undefined,
      reviewing: () => (activeDocument()?.review()?.hunks()?.length ?? 0) > 0,
      run: handleMenuCommand,
    });

    return () => {
      unsubscribeHost?.();
      stopKeys();
    };
  });

  const tabDrag = useWindowTabDrag({
    folder,
    layout,
    windows: host?.windows,
    openedDocs,
    nextNodeId,
    fitsBeside,
    updateLayout: setLayout,
  });

  const activeSymbols = activeFilePath === null ? undefined : symbolsByPath.get(activeFilePath);
  const symbolsUnavailable = useOutlineUnavailable(activeFilePath ?? undefined);
  const openFilePaths = new Set(
    panes.flatMap((pane) =>
      pane.content.tabs.filter((tab) => tab.kind === "file").map((tab) => tab.path),
    ),
  );
  const allDiagnostics = [...diagnosticsByPath.entries()]
    .filter(([path]) => openFilePaths.has(path))
    .flatMap(([, items]) => items);
  const problems = countProblems(allDiagnostics, openFilePaths, runProblems);
  const changedPaths = new Set(workspace.changes.map((file) => file.path));

  const openTargetTab = (
    tab: Tab,
    options: { readonly inSplit?: boolean; readonly paneId?: string },
  ): void => {
    const beside = options.paneId ?? documentPane(layout).id;
    const splits = options.inSplit === true && paneCount < MAX_PANES && fitsBeside(beside, "end");

    setLayout((current) =>
      splits
        ? splitPane(current, beside, "right", nextNodeId, tab)
        : openTab(current, tab, options.paneId),
    );
  };

  const openFile = (
    path: string,
    options: Omit<Partial<Place>, "path"> & {
      readonly length?: number;
      readonly inSplit?: boolean;
      readonly paneId?: string;
      readonly preview?: boolean;
      readonly focus?: boolean;
      readonly returning?: boolean;
    } = {},
  ): void => {
    const { line, column, length } = options;

    if (options.focus !== false && options.returning !== true) places.leave();
    const tab = fileTab(path, options, currentTab);
    const targetPane =
      options.inSplit === true
        ? undefined
        : ((options.paneId === undefined ? undefined : findPane(layout, options.paneId)) ??
          documentPane(layout));
    const key = tabKey(tab);

    if (targetPane?.content.tabs.some((item) => tabKey(item) === key)) {
      flushSync(() => openTargetTab(tab, options));
      const doc = openedDocs.current.get(documentSlotKey(targetPane.id, path));

      if (line !== undefined) doc?.scrollToLine(line, column, length);
      else if (options.focus !== false) doc?.focus();

      return;
    }

    const place = line === undefined ? undefined : { line, column, length };

    void primeDocument(connection, folder, path, {
      focus: options.focus !== false,
      place,
    }).then(() => {
      flushSync(() => openTargetTab(tab, options));
      takePrimed(folder, path)?.opening.stop.abort();
    });
  };

  const returnTo = (place: Place | undefined): void => {
    if (place === undefined) return;
    openFile(place.path, { ...place, returning: true });
  };

  const revealLine = (path: string, line: number): void =>
    showLine({ layout, setLayout, opened: openedDocs, open: openFile }, path, line);

  const followMove = (from: string, to: string): void => {
    runs.provided.debug.breakpoints.renamed(from, to);
    places.moved(from, to);
    moveFileLanguages(absolutePath(from, folder), absolutePath(to, folder));
    setLayout((current) => updateRenamedTabs(current, from, to));
  };
  const handleMoved = useEffectEvent(followMove);

  useMountEffect(() => movedFiles.subscribe(handleMoved));

  const handleOpenFile = useEffectEvent((path: string, line?: number) => openFile(path, { line }));

  const openReviewAt = (path: string, at: ReviewJump): void => {
    openFile(path);
    reviews.requestJump(path, at);
  };

  const stepReviewFrom = (direction: 1 | -1): void => {
    const review = activeDocument()?.review();
    const step = stepReview({
      files: reviewing.files.map((file) => file.path),
      path: activePath,
      hunks: review?.hunks(),
      line: review?.caretLine(),
      direction,
    });

    if (step?.kind === "hunk") review?.jumpTo(step.index);
    else if (step?.kind === "file") openReviewAt(step.path, step.at);
  };

  useMountEffect(() => host?.onOpenFile?.(handleOpenFile));

  const openDiff = (
    path: string,
    options: {
      readonly scope?: Extract<Tab, { readonly kind: "diff" }>["scope"];
      readonly inSplit?: boolean;
      readonly paneId?: string;
      readonly preview?: boolean;
    } = {},
  ): void => {
    openTargetTab(
      {
        kind: "diff",
        path,
        style: settings.diffStyle.get(),
        scope: options.scope,
        ...(options.preview === true ? { preview: true } : {}),
      },
      options,
    );
  };

  const handleDocumentClosed = (paneId: string, path: string): void => {
    const slot = documentSlotKey(paneId, path);

    openedDocs.current.delete(slot);
    cursorStore.set(slot, null);

    const suffix = `\0${path}`;
    const stillOpenElsewhere = [...openedDocs.current.keys()].some((entry) =>
      entry.endsWith(suffix),
    );

    if (!stillOpenElsewhere) {
      setDiagnosticsByPath((before) => pruneMapKey(before, path));
      setSymbolsByPath((before) => pruneMapKey(before, path));
    }
  };

  const specs = buildCommandSpecs({
    hasHost: host !== undefined,
    hasWindows: host?.windows !== undefined,
    currentTab,
    changedPaths,
    paneCount,
    zoomed: layout.zoom !== null,
    sidebarOpen,
    chatOpen: chatDock.dock.open,
    terminalOpen: terminals.open,
    problemsOpen: docked === "problems",
    reviewing: reviewing.files.length,
    ...runs.commands,
  });

  useMenuState(codeMenuState(specs));

  const commands = specs.map((spec) => ({
    key: spec.key,
    label: spec.label,
    group: spec.group,
    icon: spec.icon,
    ...(spec.keys === undefined ? {} : { keys: spec.keys }),
    run: () => runMenuCommand(spec.command),
  }));

  const changesLabel =
    workspace.changes.length > 0 ? `Changes (${String(workspace.changes.length)})` : "Changes";

  return (
    <CodeProviders problems={runProblems} {...runs.provided}>
      <WindowShell xstyle={[styles.shell, !sidebarOpen && titlebarStyles.leadClear]}>
        <FileTypeIconSprite />
        <div {...props(styles.body)}>
          <Sidebar
            open={sidebarOpen}
            head={[
              host?.openNyte !== undefined && (
                <WindowSwitch key="switch" here="code" mac={mac} onSwitch={switchToNyte} />
              ),
              <ToggleGroup
                key="views"
                aria-label="Sidebar views"
                value={[section]}
                onValueChange={(value) => {
                  const next = SIDEBAR_VIEWS.find((view) => view.value === value[0]);

                  if (next !== undefined) showSection(next.value);
                }}
              >
                {SIDEBAR_VIEWS.map((view) => (
                  <Toggle
                    key={view.value}
                    value={view.value}
                    size="xs"
                    iconOnly
                    icon={view.icon}
                    aria-label={view.value === "changes" ? changesLabel : view.label}
                  />
                ))}
              </ToggleGroup>,
            ]}
          >
            <div {...props(styles.fill)}>
              <FolderRow
                name={baseName(folder)}
                canOpen={host !== undefined}
                creates={section === "files"}
                onCommand={runMenuCommand}
              />

              <div hidden={section !== "files"} {...props(styles.fill)}>
                <Explorer
                  feed={feed}
                  folder={folder}
                  connection={connection}
                  activePath={activeFrom === undefined ? (activePath ?? undefined) : undefined}
                  shown={sidebarOpen && section === "files"}
                  createSignal={explorerCreate}
                  collapseSignal={explorerCollapse}
                  onOpen={(path, options) => openFile(path, options)}
                  onRenamed={followMove}
                  onDeleted={(deletedPath) =>
                    setLayout((current) => closeDeletedTabs(current, deletedPath))
                  }
                />
                <OutlineSection
                  open={outlineOpen}
                  onToggle={() => editorSettings.outline.set(!outlineOpen)}
                  path={activeFilePath ?? undefined}
                  symbols={activeSymbols}
                  cursorSlot={activeSlot}
                  onSelectLine={goToLine}
                />
              </div>
              <div hidden={section !== "search"} {...props(styles.fill)}>
                <SearchPanel
                  ref={searchPanel}
                  connection={connection}
                  folder={folder}
                  feed={feed}
                  shown={sidebarOpen && section === "search"}
                  onOpen={(path, match, options) => openFile(path, { ...match, ...options })}
                />
              </div>
              {section === "changes" && (
                <ChangesPanel
                  connection={connection}
                  feed={feed}
                  folder={folder}
                  active={currentTab}
                  onOpenDiff={(path, options) => openDiff(path, options)}
                  onOpenFile={(path, options) => openFile(path, options)}
                />
              )}
            </div>
          </Sidebar>

          <main {...props(styles.main, !sidebarOpen && styles.mainFull)}>
            <EditProvider createEditor={createEditor}>
              <ReviewProvider feed={reviews} openAt={openReviewAt}>
                <PaneStage
                  ref={stage}
                  connection={connection}
                  folder={folder}
                  settings={settings}
                  feed={feed}
                  layout={layout}
                  files={workspace.files}
                  changedPaths={changedPaths}
                  findOpen={findOpen}
                  findReplace={findReplace}
                  dropTarget={tabDrag.dropTarget}
                  symbols={symbolsByPath}
                  terminalOpen={terminals.open}
                  chatOpen={chatDock.dock.open}
                  chatMark={
                    !chatDock.dock.open &&
                    chatDock.dock.shows.kind === "chat" && (
                      <DockedChatMark connection={connection} chat={chatDock.dock.shows.chat} />
                    )
                  }
                  terminalHost={terminals.host}
                  dragging={
                    tabDrag.activeDrag === null
                      ? null
                      : { paneId: tabDrag.activeDrag.sourcePaneId, key: tabDrag.activeDrag.key }
                  }
                  callbacks={{
                    onLayoutAction: (action) =>
                      setLayout((current) => applyLayoutAction(current, action, nextNodeId)),
                    onActivateTab: (paneId, key) => {
                      flushSync(() => setLayout((current) => activateTab(current, paneId, key)));
                      const pane = findPane(layout, paneId);
                      const tab = pane?.content.tabs.find((item) => tabKey(item) === key);

                      if (tab?.kind === "file") {
                        openedDocs.current.get(documentSlotKey(paneId, tab.path))?.focus();
                      }
                    },
                    onPinTab: (paneId, key) => setLayout((current) => pinTab(current, paneId, key)),
                    onCloseTabs: (paneId, keys) =>
                      relayout((current) => dismissTabs(current, paneId, keys)),
                    onTabPointerDown: tabDrag.beginTabDrag,
                    onOpenFile: (paneId, path) => openFile(path, { paneId }),
                    onOpenDiff: (paneId, path) => openDiff(path, { paneId }),
                    onNavigate: (paneId, target: DefinitionTarget, inSplit) =>
                      openFile(target.path, {
                        line: target.line,
                        column: target.column,
                        inSplit,
                        paneId,
                      }),
                    onSetDiffStyle: (paneId, key, style: DiffStyle) => {
                      settings.diffStyle.set(style);
                      setLayout((current) => setTabDiffStyle(current, paneId, key, style));
                    },
                    onSplit: (paneId, edge) => split(paneId, edge === "bottom" ? "down" : "right"),
                    onClosePane: (paneId) => relayout((current) => closePane(current, paneId)),
                    onQuickOpen: () => changePalette(""),
                    ...(workspace.empty ? { onNewFile: () => triggerExplorerCreate("file") } : {}),
                    onToggleTerminal: terminals.toggle,
                    onToggleChat: chatDock.toggle,
                    onCloseFind: () => setFindOpen(false),
                    onToggleFindReplace: () => setFindReplace((shown) => !shown),
                    onDiagnosticsChange: (_paneId, path, diagnostics: DocumentDiagnostics) => {
                      setDiagnosticsByPath((before) =>
                        before.get(path) === diagnostics.items
                          ? before
                          : new Map(before).set(path, diagnostics.items),
                      );
                    },
                    onSymbolsChange: (_paneId, path, symbols) => {
                      setSymbolsByPath((before) => new Map(before).set(path, symbols));
                    },
                    onDocumentOpened: (paneId, path, document) => {
                      openedDocs.current.set(documentSlotKey(paneId, path), document);
                    },
                    onDocumentClosed: handleDocumentClosed,
                  }}
                />
              </ReviewProvider>
            </EditProvider>
            {docked === "problems" && (
              <div {...props(cardSurface, styles.problemsDock)}>
                <ProblemsPanel
                  connection={connection}
                  folder={folder}
                  paths={[...diagnosticsByPath.keys()].filter((path) => openFilePaths.has(path))}
                  diagnostics={allDiagnostics}
                  runs={runProblems}
                  onSelect={(path, line, column) => openFile(path, { line, column })}
                  onClose={() => setDocked(null)}
                />
              </div>
            )}
            {docked !== null && docked !== "problems" && runs.commands[docked] !== undefined && (
              <RunsDock
                shows={docked}
                activePath={activeFilePath}
                onSelect={(path, line) => openFile(path, { line })}
                onShowLine={revealLine}
                onClose={() => setDocked(null)}
              />
            )}
            {terminals.sessions}
          </main>
          <ChatDock
            connection={connection}
            folder={folder}
            open={chatDock.dock.open}
            shows={chatDock.dock.shows}
            recent={chatDock.dock.recent}
            drafts={chatDock.dock.drafts}
            width={chatDock.dock.width}
            onOpenFile={(path, options) => openFile(path, options)}
            onShowSection={(section) => showSection(section)}
            inputRef={chatDock.inputRef}
            onShow={chatDock.show}
            onWidthChange={chatDock.resize}
            onClose={chatDock.close}
            {...(host?.openNyte === undefined ? {} : { openNyte: host.openNyte })}
          />
        </div>
        <ConnectionNotice connection={connection} />
        <StatusBar
          connection={connection}
          folder={folder}
          repository={workspace.repository}
          activePath={activeFrom ?? activeFilePath}
          filePath={activeFilePath}
          {...language.props}
          cursorSlot={activeSlot}
          problems={problems}
          problemsOpen={docked === "problems"}
          terminalOpen={terminals.open}
          testsOpen={docked === "tests"}
          onToggleTests={runs.actions["toggle-tests"]}
          debugOpen={docked === "debug"}
          onToggleDebug={runs.actions["toggle-debug"]}
          reviewFiles={reviewing.files.length}
          onReview={() => runMenuCommand("review-next")}
          onToggleProblems={() => runMenuCommand("toggle-problems")}
          onToggleTerminal={() => runMenuCommand("toggle-terminal")}
          onGoToLine={() => openPalette(":")}
          onOpenFile={(path) => openFile(workspaceFile(path, [folder])?.relative ?? path)}
        />

        <CommandMenu
          query={paletteQuery}
          files={workspace.files}
          filesLoading={workspace.loading}
          filesFailure={workspace.failure ?? undefined}
          filesTruncated={workspace.truncated}
          recent={recentFiles}
          commands={commands}
          symbols={activeSymbols}
          symbolsUnavailable={symbolsUnavailable}
          workspaceSymbols={workspaceSymbols}
          activeFileLineCount={paletteLineCount}
          activePath={activeFilePath ?? undefined}
          onQueryChange={(next) => {
            setPaletteLineCount(activeDocument()?.lineCount());
            changePalette(next);
          }}
          onClose={() => {
            setPaletteLineCount(undefined);
            changePalette(undefined);
          }}
          returnFocus={() => focusBack(paletteReturn.current)}
          onOpenFile={(path, inSplit) => openFile(path, { inSplit })}
          onGoToLine={goToLine}
          onOpenSymbol={(symbol, inSplit) => openFile(symbol.path, { ...symbol, inSplit })}
        />

        {tabDrag.activeDrag !== null && !tabDrag.activeDrag.outsideViewport && (
          <DragGhost
            tab={tabDrag.activeDrag.tab}
            label={tabDrag.activeDrag.label}
            pointer={tabDrag.pointer}
          />
        )}
        <ToastStack />
        <WindowHead
          sidebarOpen={sidebarOpen}
          mac={mac}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
        />
      </WindowShell>
    </CodeProviders>
  );
}

const styles = create({
  shell: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
    color: role.contentPrimary,
    fontFamily: type.fontSans,
    overflow: "clip",
  },
  body: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  fill: {
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  main: {
    display: "flex",
    flexDirection: "column",
    gap: shell.cardInset,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 360,
    minWidth: 0,
    minHeight: 0,
    paddingBlockStart: shell.cardInset,
    paddingInlineEnd: shell.cardInset,
    transitionProperty: "padding-inline-start",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  mainFull: {
    paddingInlineStart: shell.cardInset,
  },
  problemsDock: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    height: 220,
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
  },
});
