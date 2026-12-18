import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { EditProvider } from "@nyte-ai/ui/diffs/react";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast, ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { titlebarStyles } from "../shell/titlebar.stylex.ts";
import { SidebarHead, WindowHead } from "../shell/titlebar.tsx";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import {
  buildCommandSpecs,
  closeDeletedTabs,
  connectionStateText,
  shortcutCommand,
} from "./app-commands.ts";
import { ChangesPanel } from "./changes-panel.tsx";
import { ChatDock, useChatDock } from "./chat-dock.tsx";
import { CommandMenu } from "./command-menu.tsx";
import { cursorStore, documentSlotKey } from "./cursors.ts";
import { createEditor, dropPrimed, primeDocument } from "./document.tsx";
import type { DocumentDiagnostics, DocumentHandle } from "./document.tsx";
import { Explorer } from "./explorer.tsx";
import type { ExplorerCreateSignal } from "./explorer.tsx";
import { baseName } from "./format.ts";
import type { DefinitionTarget, DiagnosticItem } from "./lsp.ts";
import { OutlineSection } from "./outline.tsx";
import { PaneStage } from "./pane-stage.tsx";
import { ProblemsPanel } from "./problems-panel.tsx";
import { SearchPanel } from "./search-panel.tsx";
import { settingsCatalog } from "./settings/catalog.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { SettingsScopeContext } from "./settings/server-views.tsx";
import { SettingsContent, SettingsNavigation } from "./settings/settings-panel.tsx";
import type { SettingsPlace } from "./settings/settings-panel.tsx";
import {
  activateTab,
  activeTab,
  applyLayoutAction,
  closePane,
  createLayout,
  dismissTab,
  findPane,
  focusedPane,
  listPanes,
  openTab,
  pinTab,
  setTabDiffStyle,
  splitPane,
  tabKey,
  toggleZoomPane,
  updateRenamedTabs,
} from "./split-layout.ts";
import type { DiffStyle, DocumentTab, SplitDirection, Tab } from "./split-layout.ts";
import { useTerminals } from "./terminals.tsx";
import { StatusBar } from "./status-bar.tsx";
import type { DocumentSymbol } from "./symbols.ts";
import { pruneMapKey, useWindowTabDrag } from "./tab-drag.ts";
import type {
  AcceptTabEvent,
  CommitDropResult,
  DragHoverEvent,
  WindowDragBridge,
} from "./tab-drag.ts";
import { createWorkspaceFeed } from "./workspace-feed.ts";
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
  /** Shows the chat window, on `chat` when given. */
  readonly openNyte?: (chat?: IdChat) => void;
  /** A chat the Nyte app asked this window to dock. */
  readonly onShowChat?: (listener: (chat: IdChat) => void) => () => void;
  readonly windows?: WindowDragBridge;
}

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 248;
const SIDEBAR_STEP = 16;

function clampSidebar(width: number): number {
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(width)));
}

function nextNodeId(): string {
  return `node-${crypto.randomUUID()}`;
}

export function App({
  connection,
  folder,
  home,
  settings,
  host,
  initialTab,
  initialSidebarOpen,
  initialChat,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly home: string;
  readonly settings: DeviceSettings;
  readonly host?: HostBridge;
  readonly initialTab?: DocumentTab;
  readonly initialSidebarOpen?: boolean;
  /** The chat to dock, as the Nyte app opened this window from it. */
  readonly initialChat?: IdChat;
}): ReactElement {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const [feed] = useState(() => createWorkspaceFeed(connection, folder));
  const workspace = useSyncExternalStore(feed.subscribe, feed.get);

  const [layout, setLayout] = useState(() => {
    const base = createLayout(nextNodeId);

    return initialTab === undefined ? base : openTab(base, initialTab);
  });
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT);
  const [sidebarDrag, setSidebarDrag] = useState<number | undefined>();
  const shownSidebarWidth = sidebarDrag ?? sidebarWidth;
  const mac = getShellBridge().platform === "darwin";
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen ?? true);
  const chatDock = useChatDock({
    docks: settings.chatDocks,
    folder,
    initialChat,
    onShowChat: host?.onShowChat,
  });
  const [section, setSection] = useState<SidebarSection>("files");
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState<string | undefined>(undefined);
  const [paletteLineCount, setPaletteLineCount] = useState<number | undefined>(undefined);
  const [explorerCreate, setExplorerCreate] = useState<ExplorerCreateSignal | undefined>(undefined);
  const [findOpen, setFindOpen] = useState(false);
  const [findReplace, setFindReplace] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [diagnosticsByPath, setDiagnosticsByPath] = useState<
    ReadonlyMap<string, readonly DiagnosticItem[]>
  >(new Map());
  const [symbolsByPath, setSymbolsByPath] = useState<
    ReadonlyMap<string, readonly DocumentSymbol[]>
  >(new Map());

  const [catalog] = useState(() => settingsCatalog(settings));
  const [place, setPlace] = useState<SettingsPlace | null>(null);
  const lastPlace = useRef<SettingsPlace>({ category: "editor", query: "" });
  const openedDocs = useRef(new Map<string, DocumentHandle>());
  const terminals = useTerminals({
    connection,
    folder,
    layout,
    hidden: place !== null,
    updateLayout: setLayout,
    newId: nextNodeId,
    onShow: () => setPlace(null),
  });

  const panes = listPanes(layout.root);
  const paneCount = panes.length;
  const activePane = focusedPane(layout);
  const currentTab = activeTab(activePane);
  const activePath =
    currentTab === undefined || currentTab.kind === "terminal" ? null : currentTab.path;
  const activeFilePath = currentTab?.kind === "file" ? currentTab.path : null;

  useMountEffect(() => feed.start());

  const [reviews] = useState(() => createReviewFeed(connection, folder));
  const reviewing = useSyncExternalStore(reviews.subscribe, reviews.get);

  useMountEffect(() => reviews.start());

  const activeDocument = (): DocumentHandle | undefined =>
    currentTab?.kind === "file"
      ? openedDocs.current.get(documentSlotKey(activePane.id, currentTab.path))
      : undefined;

  const showSettings = (next: SettingsPlace | null): void => {
    if (next !== null) {
      lastPlace.current = next;
      setSidebarOpen(true);
    }
    setPlace(next);
  };

  const openPalette = (
    next: string | ((current: string | undefined) => string | undefined),
  ): void => {
    setPlace(null);
    setPaletteLineCount(activeDocument()?.lineCount());
    setPaletteQuery(next);
  };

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
    setPlace(null);
    setFindReplace(replace);
    setFindOpen(true);
  };

  const showSection = (next: SidebarSection): void => {
    setPlace(null);
    setSidebarOpen(true);
    setSection(next);
  };

  const triggerExplorerCreate = (kind: "file" | "folder"): void => {
    showSection("files");
    setExplorerCreate((current) => ({ kind, seq: (current?.seq ?? 0) + 1 }));
  };

  const goToLine = (line: number, column?: number): void => {
    activeDocument()?.scrollToLine(line, column);
  };

  const split = (paneId: string, direction: SplitDirection): void => {
    const pane = panes.find((candidate) => candidate.id === paneId);
    const seed =
      pane !== undefined && activeTab(pane)?.kind === "terminal" ? terminals.fresh() : undefined;

    setLayout((current) => splitPane(current, paneId, direction, nextNodeId, seed));
  };

  const menuActions: Record<string, () => void> = {
    settings: () => {
      setPlace((open) => (open === null ? lastPlace.current : null));
      setSidebarOpen(true);
    },
    "open-folder": () => {
      if (host !== undefined) void host.openFolder();
    },
    "new-window": () => host?.windows?.newWindow(),
    "open-nyte": () => host?.openNyte?.(),
    "new-file": () => triggerExplorerCreate("file"),
    "new-folder": () => triggerExplorerCreate("folder"),
    "quick-open": () => togglePalette(""),
    "command-menu": () => togglePalette(">"),
    "go-to-symbol": () => togglePalette("@"),
    "go-to-line": () => togglePalette(":"),
    find: () => openFind(false),
    "find-replace": () => openFind(true),
    "go-to-definition": () => activeDocument()?.goToDefinition(),
    "find-references": () => activeDocument()?.findReferences(),
    "format-document": () => {
      void activeDocument()?.format();
    },
    "rename-symbol": () => activeDocument()?.rename(),
    "quick-fix": () => activeDocument()?.codeActions(),
    "trigger-completion": () => activeDocument()?.triggerCompletion(),
    "view-diff": () => {
      if (activeFilePath === null) return;
      setPlace(null);
      setLayout((current) => {
        const pane = focusedPane(current);
        const tab = activeTab(pane);

        return tab?.kind !== "file"
          ? current
          : openTab(current, { kind: "diff", path: tab.path, style: "unified" }, pane.id);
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
      void activeDocument()?.save(false);
    },
    "close-tab": () =>
      setLayout((current) => {
        const pane = focusedPane(current);

        const key = pane.content.activeKey;

        return key === null ? current : dismissTab(current, pane.id, key);
      }),
    "toggle-sidebar": () => setSidebarOpen((open) => !open),
    "view-files": () => showSection("files"),
    "view-search": () => showSection("search"),
    "view-changes": () => showSection("changes"),
    "view-outline": () => {
      showSection("files");
      setOutlineOpen(true);
    },
    "toggle-problems": () => {
      setPlace(null);
      setProblemsOpen((open) => !open);
    },
    "toggle-terminal": terminals.toggle,
    "toggle-chat": chatDock.toggle,
    "new-terminal": terminals.create,
    "split-right": () => {
      setPlace(null);
      split(layout.focus[0], "right");
    },
    "split-down": () => {
      setPlace(null);
      split(layout.focus[0], "down");
    },
    "toggle-zoom": () => setLayout((current) => toggleZoomPane(current, current.focus[0])),
    "close-pane": () => setLayout((current) => closePane(current, current.focus[0])),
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
  };

  const handleMenuCommand = useEffectEvent(runMenuCommand);

  useMountEffect(() => {
    const unsubscribeHost = host?.onCommand(handleMenuCommand);

    const onKeyDown = (event: KeyboardEvent): void => {
      const command = shortcutCommand(event, host !== undefined, host?.windows !== undefined);

      if (command === null) return;

      if (
        command.startsWith("review-") &&
        (event.defaultPrevented ||
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          (event.target instanceof HTMLElement && event.target.isContentEditable))
      ) {
        return;
      }

      if (command === "close-tab-if-open") {
        setLayout((current) => {
          const pane = focusedPane(current);

          const key = pane.content.activeKey;

          if (key === null) return current;
          event.preventDefault();

          return dismissTab(current, pane.id, key);
        });

        return;
      }

      event.preventDefault();
      handleMenuCommand(command);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      unsubscribeHost?.();
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  const tabDrag = useWindowTabDrag({
    folder,
    layout,
    windows: host?.windows,
    openedDocs,
    nextNodeId,
    updateLayout: setLayout,
    onCommit: () => setPlace(null),
  });

  const activeSlot =
    currentTab?.kind === "file" ? documentSlotKey(activePane.id, currentTab.path) : undefined;
  const activeSymbols =
    (activeFilePath === null ? undefined : symbolsByPath.get(activeFilePath)) ?? [];
  const openFilePaths = new Set(
    panes.flatMap((pane) =>
      pane.content.tabs.filter((tab) => tab.kind === "file").map((tab) => tab.path),
    ),
  );
  const allDiagnostics = [...diagnosticsByPath.entries()]
    .filter(([path]) => openFilePaths.has(path))
    .flatMap(([, items]) => items);
  const totalErrors = allDiagnostics.filter((item) => item.severity === "error").length;
  const totalWarnings = allDiagnostics.filter((item) => item.severity === "warning").length;
  const changedPaths = new Set(workspace.changes.map((file) => file.path));

  const openTargetTab = (
    tab: Tab,
    options: { readonly inSplit?: boolean; readonly paneId?: string },
  ): void => {
    setPlace(null);
    setLayout((current) =>
      options.inSplit === true
        ? splitPane(current, options.paneId ?? current.focus[0], "right", nextNodeId, tab)
        : openTab(current, tab, options.paneId),
    );
  };

  const openFile = (
    path: string,
    options: {
      readonly line?: number;
      readonly inSplit?: boolean;
      readonly paneId?: string;
      readonly preview?: boolean;
    } = {},
  ): void => {
    const tab: Tab = {
      kind: "file",
      path,
      ...(options.line === undefined ? {} : { line: options.line }),
      ...(options.preview === true ? { preview: true } : {}),
    };
    const targetPane =
      options.inSplit === true
        ? undefined
        : ((options.paneId === undefined ? undefined : findPane(layout, options.paneId)) ??
          focusedPane(layout));
    const key = tabKey(tab);

    if (targetPane?.content.tabs.some((item) => tabKey(item) === key)) {
      flushSync(() => openTargetTab(tab, options));
      const doc = openedDocs.current.get(documentSlotKey(targetPane.id, path));

      if (options.line !== undefined) doc?.scrollToLine(options.line);
      else doc?.focus();

      return;
    }

    void primeDocument(connection, folder, path).then(() => {
      flushSync(() => openTargetTab(tab, options));
      dropPrimed(folder, path);
    });
  };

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

  const openDiff = (
    path: string,
    options: {
      readonly inSplit?: boolean;
      readonly paneId?: string;
      readonly preview?: boolean;
    } = {},
  ): void => {
    openTargetTab(
      {
        kind: "diff",
        path,
        style: "unified",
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

  const commands = buildCommandSpecs({
    hasHost: host !== undefined,
    hasWindows: host?.windows !== undefined,
    currentTab,
    changedPaths,
    paneCount,
    zoomed: layout.zoom !== null,
    sidebarOpen,
    chatOpen: chatDock.dock.open,
    reviewing: reviewing.files.length,
  }).map((spec) => ({
    key: spec.key,
    label: spec.label,
    group: spec.group,
    icon: spec.icon,
    ...(spec.keys === undefined ? {} : { keys: spec.keys }),
    run: () => runMenuCommand(spec.command),
  }));

  const folderName = baseName(folder);
  const changesLabel =
    workspace.changes.length > 0 ? `Changes (${String(workspace.changes.length)})` : "Changes";

  return (
    <ToastProvider>
      <div {...props(styles.shell, !sidebarOpen && titlebarStyles.leadClear)}>
        <FileTypeIconSprite />
        <SettingsScopeContext value={{ connection, folder, home, active: activePath }}>
          <div {...props(styles.body)}>
            {sidebarOpen && (
              <aside
                aria-label={place === null ? "Explorer" : "Settings"}
                {...props(styles.sidebar, styles.sidebarSized(shownSidebarWidth))}
              >
                <SidebarHead open width={shownSidebarWidth}>
                  {host?.openNyte !== undefined && (
                    <Button
                      iconOnly
                      icon="moon"
                      aria-label="Nyte"
                      onClick={() => host.openNyte?.()}
                    />
                  )}
                  <ToggleGroup
                    aria-label="Sidebar views"
                    value={place === null ? [section] : []}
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
                  </ToggleGroup>
                </SidebarHead>

                <div hidden={place !== null} {...props(styles.fill)}>
                  <div {...props(styles.workspaceRow)}>
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button size="sm" variant="ghost" xstyle={styles.workspaceMenu}>
                            <span {...props(styles.folderName, truncate)}>{folderName}</span>
                            <Icon name="chevron-down" size="xs" />
                          </Button>
                        }
                      />
                      <MenuContent align="start">
                        {host !== undefined && (
                          <MenuItem
                            icon="folder-open"
                            meta="⌘O"
                            onClick={() => {
                              void host.openFolder();
                            }}
                          >
                            Open Folder…
                          </MenuItem>
                        )}
                        <MenuItem icon="command" meta="⌘K" onClick={() => openPalette(">")}>
                          Command Menu
                        </MenuItem>
                        <MenuItem
                          icon="settings"
                          meta="⌘,"
                          onClick={() => showSettings(lastPlace.current)}
                        >
                          Settings…
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                    {section === "files" && (
                      <div {...props(styles.workspaceActions)}>
                        <Button
                          size="sm"
                          variant="ghost"
                          iconOnly
                          icon="file-add"
                          aria-label="New File"
                          onClick={() => triggerExplorerCreate("file")}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          iconOnly
                          icon="folder-add"
                          aria-label="New Folder"
                          onClick={() => triggerExplorerCreate("folder")}
                        />
                      </div>
                    )}
                  </div>

                  {(state.kind === "away" || state.kind === "refused") && (
                    <div role="alert" {...props(styles.connectionBanner, hairline.ringAfter)}>
                      <span {...props(styles.connectionMessage)}>{connectionStateText(state)}</span>
                      <Button size="sm" variant="outline" onClick={() => connection.wake()}>
                        Retry
                      </Button>
                    </div>
                  )}

                  <div hidden={section !== "files"} {...props(styles.fill)}>
                    <Explorer
                      feed={feed}
                      folder={folder}
                      connection={connection}
                      createSignal={explorerCreate}
                      onOpen={(path, options) => openFile(path, options)}
                      onRenamed={(from, to) =>
                        setLayout((current) => updateRenamedTabs(current, from, to))
                      }
                      onDeleted={(deletedPath) =>
                        setLayout((current) => closeDeletedTabs(current, deletedPath))
                      }
                    />
                    <OutlineSection
                      open={outlineOpen}
                      onToggle={() => setOutlineOpen((open) => !open)}
                      path={activeFilePath ?? undefined}
                      symbols={activeSymbols}
                      cursorSlot={activeSlot}
                      onSelectLine={goToLine}
                    />
                  </div>
                  {section === "search" && (
                    <SearchPanel
                      connection={connection}
                      folder={folder}
                      onOpen={(path, line, options) => openFile(path, { line, ...options })}
                    />
                  )}
                  {section === "changes" && (
                    <ChangesPanel
                      connection={connection}
                      feed={feed}
                      folder={folder}
                      activePath={activePath}
                      onOpenDiff={(path, options) => openDiff(path, options)}
                    />
                  )}
                </div>

                {place !== null && (
                  <SettingsNavigation
                    catalog={catalog}
                    settings={settings}
                    place={place}
                    onPlace={showSettings}
                    onClose={() => showSettings(null)}
                  />
                )}

                <ResizeHandle
                  orientation="vertical"
                  label="Resize sidebar"
                  rule="none"
                  value={{ now: shownSidebarWidth, min: SIDEBAR_MIN, max: SIDEBAR_MAX }}
                  xstyle={styles.sidebarSash}
                  onDrag={(delta) => setSidebarDrag(clampSidebar(sidebarWidth + delta))}
                  onDragEnd={(commit, delta) => {
                    setSidebarDrag(undefined);

                    if (commit) setSidebarWidth(clampSidebar(sidebarWidth + delta));
                  }}
                  onStep={(step) =>
                    setSidebarWidth(
                      step.kind === "start"
                        ? SIDEBAR_MIN
                        : step.kind === "end"
                          ? SIDEBAR_MAX
                          : clampSidebar(
                              sidebarWidth + step.direction * SIDEBAR_STEP * (step.large ? 4 : 1),
                            ),
                    )
                  }
                  onReset={() => setSidebarWidth(SIDEBAR_DEFAULT)}
                />
              </aside>
            )}

            <main {...props(styles.main, !sidebarOpen && styles.mainFull)}>
              <EditProvider createEditor={createEditor}>
                <ReviewProvider feed={reviews} openAt={openReviewAt}>
                  <PaneStage
                    connection={connection}
                    folder={folder}
                    settings={settings}
                    layout={layout}
                    files={workspace.files}
                    changedPaths={changedPaths}
                    findOpen={findOpen}
                    findReplace={findReplace}
                    dropTarget={tabDrag.dropTarget}
                    symbols={symbolsByPath}
                    terminalOpen={terminals.open}
                    chatOpen={chatDock.dock.open}
                    terminalHost={terminals.host}
                    dragging={
                      tabDrag.activeDrag === null
                        ? null
                        : { paneId: tabDrag.activeDrag.sourcePaneId, key: tabDrag.activeDrag.key }
                    }
                    hidden={place !== null}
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
                      onPinTab: (paneId, key) =>
                        setLayout((current) => pinTab(current, paneId, key)),
                      onCloseTab: (paneId, key) =>
                        setLayout((current) => dismissTab(current, paneId, key)),
                      onTabPointerDown: tabDrag.beginTabDrag,
                      onOpenFile: (paneId, path) => openFile(path, { paneId }),
                      onOpenDiff: (paneId, path) => openDiff(path, { paneId }),
                      onNavigate: (paneId, target: DefinitionTarget, inSplit) =>
                        openFile(target.path, { line: target.line, inSplit, paneId }),
                      onSetDiffStyle: (paneId, key, style: DiffStyle) =>
                        setLayout((current) => setTabDiffStyle(current, paneId, key, style)),
                      onSplit: (paneId, edge) =>
                        split(paneId, edge === "bottom" ? "down" : "right"),
                      onClosePane: (paneId) => setLayout((current) => closePane(current, paneId)),
                      onQuickOpen: () => {
                        setPlace(null);
                        setPaletteQuery("");
                      },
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
              {place === null && problemsOpen && (
                <div {...props(styles.problemsDock)}>
                  <ProblemsPanel
                    diagnostics={allDiagnostics}
                    onSelect={(path, line) => openFile(path, { line })}
                    onClose={() => setProblemsOpen(false)}
                  />
                </div>
              )}
              {terminals.sessions}
              {place !== null && (
                <div {...props(styles.settingsCard, !sidebarOpen && styles.settingsCardBelowHead)}>
                  <SettingsContent catalog={catalog} settings={settings} place={place} />
                </div>
              )}
              <span role="status" {...props(styles.srStatus)}>
                {connectionStateText(state)}
              </span>
            </main>
            <ChatDock
              connection={connection}
              folder={folder}
              open={chatDock.dock.open}
              shows={chatDock.dock.shows}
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
          <StatusBar
            connection={connection}
            folder={folder}
            repository={workspace.repository}
            activePath={activeFilePath}
            cursorSlot={activeSlot}
            errors={totalErrors}
            warnings={totalWarnings}
            problemsOpen={problemsOpen}
            terminalOpen={terminals.open}
            reviewFiles={reviewing.files.length}
            onReview={() => runMenuCommand("review-next")}
            onToggleProblems={() => runMenuCommand("toggle-problems")}
            onToggleTerminal={() => runMenuCommand("toggle-terminal")}
            onGoToLine={() => openPalette(":")}
            onOpenLanguageSettings={() => showSettings({ category: "editor", query: "" })}
          />
        </SettingsScopeContext>

        <CommandMenu
          query={paletteQuery}
          files={workspace.files}
          commands={commands}
          symbols={activeSymbols}
          activeFileLineCount={paletteLineCount}
          activePath={activeFilePath ?? undefined}
          onQueryChange={(next) => {
            setPaletteLineCount(activeDocument()?.lineCount());
            setPaletteQuery(next);
          }}
          onClose={() => {
            setPaletteLineCount(undefined);
            setPaletteQuery(undefined);
          }}
          onOpenFile={(path, inSplit) => openFile(path, { inSplit })}
          onGoToLine={goToLine}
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
      </div>
    </ToastProvider>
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
  sidebar: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    minHeight: 0,
  },
  sidebarSized: (width: number) => ({ width }),
  workspaceRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1_5,
    paddingBlock: space.s1,
    paddingInlineStart: space.s1,
    paddingInlineEnd: space.s2,
    flexShrink: 0,
  },
  workspaceMenu: {
    minWidth: 0,
  },
  workspaceActions: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flexShrink: 0,
  },
  folderName: {
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    fontWeight: type.weightSemibold,
    minWidth: 0,
  },

  connectionBanner: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    marginInline: space.s2,
    marginBlockEnd: space.s1_5,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    flexShrink: 0,
  },
  connectionMessage: {
    minWidth: 0,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
  fill: {
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  sidebarSash: {
    insetBlock: 0,
    insetInlineEnd: `calc(${sidebar.handleWidth} / -2)`,
    width: sidebar.handleWidth,
  },
  main: {
    display: "flex",
    flexDirection: "column",
    gap: shell.cardInset,
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    paddingBlockStart: shell.cardInset,
    paddingInlineEnd: shell.cardInset,
  },
  mainFull: {
    paddingInlineStart: shell.cardInset,
  },
  problemsDock: {
    display: "flex",
    flexDirection: "column",
    height: 220,
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    borderRadius: shell.cardRadius,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
    overflow: "clip",
  },
  settingsCard: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    borderRadius: shell.cardRadius,
    backgroundColor: role.surfaceMaterial,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
    overflow: "clip",
  },
  settingsCardBelowHead: { marginBlockStart: shell.headerHeight },
  srStatus: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
  },
});
